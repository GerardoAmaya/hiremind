#!/usr/bin/env bash
# Configuración única de GCP para HireMind (Cloud Run + Artifact Registry + WIF).
# Idempotente: se puede correr varias veces. Usa SIEMPRE la cuenta personal de forma explícita,
# sin cambiar la configuración global de gcloud.
#
# Uso:
#   GCP_ACCOUNT=tu-cuenta@gmail.com BILLING_ACCOUNT=XXXXXX-XXXXXX-XXXXXX ./scripts/gcp-setup.sh
# Opcionales: PROJECT_ID (hiremind-gamaya), REGION (us-central1), BUDGET_USD (5)
set -euo pipefail

: "${GCP_ACCOUNT:?Define GCP_ACCOUNT (cuenta personal de Google)}"
: "${BILLING_ACCOUNT:?Define BILLING_ACCOUNT}"
PROJECT_ID="${PROJECT_ID:-hiremind-gamaya}"
REGION="${REGION:-us-central1}"
BUDGET_USD="${BUDGET_USD:-5}"
GITHUB_REPO="GerardoAmaya/hiremind"
AR_REPO="hiremind"
RUNTIME_SA="hiremind-runtime"
DEPLOY_SA="hiremind-deployer"
WIF_POOL="github"
WIF_PROVIDER="hiremind-repo"

g() { gcloud --account="$GCP_ACCOUNT" --project="$PROJECT_ID" --quiet "$@"; }

echo "==> Proyecto $PROJECT_ID"
if ! gcloud --account="$GCP_ACCOUNT" projects describe "$PROJECT_ID" >/dev/null 2>&1; then
  gcloud --account="$GCP_ACCOUNT" projects create "$PROJECT_ID" --name="HireMind AI"
fi
PROJECT_NUMBER=$(gcloud --account="$GCP_ACCOUNT" projects describe "$PROJECT_ID" --format='value(projectNumber)')

# Toda llamada posterior cobra cuota a ESTE proyecto, no al "quota project" de la config global
# (que en esta máquina apunta a un proyecto de otra cuenta).
export CLOUDSDK_BILLING_QUOTA_PROJECT="$PROJECT_ID"
g services enable cloudbilling.googleapis.com serviceusage.googleapis.com cloudresourcemanager.googleapis.com

echo "==> Facturación"
# Solo vincula si aún no lo está: re-vincular consume la cuota de proyectos de la cuenta de pago.
if [ "$(g billing projects describe "$PROJECT_ID" --format='value(billingEnabled)')" != "True" ]; then
  gcloud --account="$GCP_ACCOUNT" billing projects link "$PROJECT_ID" --billing-account="$BILLING_ACCOUNT" >/dev/null
fi

echo "==> APIs"
g services enable run.googleapis.com artifactregistry.googleapis.com secretmanager.googleapis.com \
  iamcredentials.googleapis.com iam.googleapis.com sts.googleapis.com billingbudgets.googleapis.com \
  cloudtasks.googleapis.com

echo "==> Alerta de presupuesto (${BUDGET_USD} USD)"
if ! gcloud --account="$GCP_ACCOUNT" billing budgets list --billing-account="$BILLING_ACCOUNT" \
  --format='value(displayName)' | grep -qx "hiremind-cap"; then
  gcloud --account="$GCP_ACCOUNT" billing budgets create --billing-account="$BILLING_ACCOUNT" \
    --display-name="hiremind-cap" --budget-amount="${BUDGET_USD}USD" \
    --filter-projects="projects/$PROJECT_ID" \
    --threshold-rule=percent=0.5 --threshold-rule=percent=0.8 --threshold-rule=percent=1.0
fi

echo "==> Artifact Registry"
g artifacts repositories describe "$AR_REPO" --location="$REGION" >/dev/null 2>&1 ||
  g artifacts repositories create "$AR_REPO" --repository-format=docker --location="$REGION"
# Borra imágenes viejas para no salir de la capa gratuita (0.5 GB).
g artifacts repositories set-cleanup-policies "$AR_REPO" --location="$REGION" --no-dry-run \
  --policy=/dev/stdin <<'JSON'
[{"name":"keep-last-3","action":{"type":"Keep"},"mostRecentVersions":{"keepCount":3}},
 {"name":"delete-rest","action":{"type":"Delete"},"condition":{"tagState":"ANY"}}]
JSON

echo "==> Cuentas de servicio"
for sa in "$RUNTIME_SA" "$DEPLOY_SA"; do
  g iam service-accounts describe "$sa@$PROJECT_ID.iam.gserviceaccount.com" >/dev/null 2>&1 ||
    g iam service-accounts create "$sa"
done
RUNTIME_EMAIL="$RUNTIME_SA@$PROJECT_ID.iam.gserviceaccount.com"
DEPLOY_EMAIL="$DEPLOY_SA@$PROJECT_ID.iam.gserviceaccount.com"

# Mínimo privilegio: el deployer publica imágenes y despliega; el runtime solo lee secretos.
for role in roles/run.admin roles/artifactregistry.writer; do
  g projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$DEPLOY_EMAIL" \
    --role="$role" --condition=None >/dev/null
done
g iam service-accounts add-iam-policy-binding "$RUNTIME_EMAIL" \
  --member="serviceAccount:$DEPLOY_EMAIL" --role=roles/iam.serviceAccountUser >/dev/null

echo "==> Secreto GEMINI_API_KEY"
if ! g secrets describe GEMINI_API_KEY >/dev/null 2>&1; then
  g secrets create GEMINI_API_KEY --replication-policy=automatic
  # Se lee del .env local sin imprimirlo.
  grep '^GEMINI_API_KEY=' .env | cut -d= -f2- | tr -d '"\r\n ' |
    g secrets versions add GEMINI_API_KEY --data-file=-
fi
g secrets add-iam-policy-binding GEMINI_API_KEY --member="serviceAccount:$RUNTIME_EMAIL" \
  --role=roles/secretmanager.secretAccessor >/dev/null

echo "==> Cloud Tasks (jobs asíncronos: evaluaciones)"
# Cloud Run escala a cero y quita CPU tras responder: los jobs llegan como peticiones HTTP
# firmadas con OIDC por la cuenta hiremind-tasks; la API solo acepta ese email.
TASKS_SA="hiremind-tasks"
TASKS_EMAIL="$TASKS_SA@$PROJECT_ID.iam.gserviceaccount.com"
g iam service-accounts describe "$TASKS_EMAIL" >/dev/null 2>&1 ||
  g iam service-accounts create "$TASKS_SA" --display-name="HireMind Cloud Tasks invoker"
g tasks queues describe hiremind-jobs --location="$REGION" >/dev/null 2>&1 ||
  g tasks queues create hiremind-jobs --location="$REGION" --max-attempts=5 \
    --min-backoff=10s --max-backoff=300s --max-dispatches-per-second=2 --max-concurrent-dispatches=5
g projects add-iam-policy-binding "$PROJECT_ID" --member="serviceAccount:$RUNTIME_EMAIL" \
  --role=roles/cloudtasks.enqueuer --condition=None >/dev/null
# El runtime necesita actuar como hiremind-tasks para crear tareas con su token OIDC.
g iam service-accounts add-iam-policy-binding "$TASKS_EMAIL" \
  --member="serviceAccount:$RUNTIME_EMAIL" --role=roles/iam.serviceAccountUser >/dev/null

echo "==> Cloud Scheduler (barrido de sesiones de voz colgadas, cada 10 min)"
# Mismo modelo que Cloud Tasks: POST a la ruta interna con token OIDC de hiremind-tasks y la URL
# pública de la API como audiencia (debe coincidir con API_PUBLIC_URL, sin barra final).
# Capa gratuita: 3 jobs por cuenta de facturación.
API_PUBLIC_URL="${API_PUBLIC_URL:-https://hiremind-api-$PROJECT_NUMBER.$REGION.run.app}"
API_PUBLIC_URL="${API_PUBLIC_URL%/}"
g services enable cloudscheduler.googleapis.com
SWEEP_JOB="hiremind-sweep-voice-sessions"
SWEEP_FLAGS=(--location="$REGION" --schedule="*/10 * * * *" --time-zone="Etc/UTC"
  --uri="$API_PUBLIC_URL/internal/v1/jobs/sweep-voice-sessions" --http-method=POST
  --message-body='{}' --oidc-service-account-email="$TASKS_EMAIL"
  --oidc-token-audience="$API_PUBLIC_URL" --attempt-deadline=300s)
if g scheduler jobs describe "$SWEEP_JOB" --location="$REGION" >/dev/null 2>&1; then
  g scheduler jobs update http "$SWEEP_JOB" "${SWEEP_FLAGS[@]}" \
    --update-headers="Content-Type=application/json" >/dev/null
else
  g scheduler jobs create http "$SWEEP_JOB" "${SWEEP_FLAGS[@]}" \
    --headers="Content-Type=application/json" >/dev/null
fi

echo "==> Secreto INTERNAL_API_SECRET (gateway de voz -> API)"
if ! g secrets describe INTERNAL_API_SECRET >/dev/null 2>&1; then
  openssl rand -base64 48 | tr -d '\n' |
    g secrets create INTERNAL_API_SECRET --replication-policy=automatic --data-file=-
fi
g secrets add-iam-policy-binding INTERNAL_API_SECRET --member="serviceAccount:$RUNTIME_EMAIL" \
  --role=roles/secretmanager.secretAccessor >/dev/null

echo "==> Workload Identity Federation (solo $GITHUB_REPO en main)"
g iam workload-identity-pools describe "$WIF_POOL" --location=global >/dev/null 2>&1 ||
  g iam workload-identity-pools create "$WIF_POOL" --location=global --display-name="GitHub Actions"
g iam workload-identity-pools providers describe "$WIF_PROVIDER" --location=global \
  --workload-identity-pool="$WIF_POOL" >/dev/null 2>&1 ||
  g iam workload-identity-pools providers create-oidc "$WIF_PROVIDER" --location=global \
    --workload-identity-pool="$WIF_POOL" --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository=='$GITHUB_REPO' && assertion.ref=='refs/heads/main'"
POOL_ID="projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$WIF_POOL"
g iam service-accounts add-iam-policy-binding "$DEPLOY_EMAIL" --role=roles/iam.workloadIdentityUser \
  --member="principalSet://iam.googleapis.com/$POOL_ID/attribute.repository/$GITHUB_REPO" >/dev/null

cat <<EOF

Listo. Variables para GitHub (Settings > Secrets and variables > Actions > Variables):
  GCP_PROJECT_ID=$PROJECT_ID
  GCP_REGION=$REGION
  GCP_WIF_PROVIDER=$POOL_ID/providers/$WIF_PROVIDER
  GCP_DEPLOY_SA=$DEPLOY_EMAIL
  GCP_RUNTIME_SA=$RUNTIME_EMAIL
URL esperada del gateway de voz: https://hiremind-voice-$PROJECT_NUMBER.$REGION.run.app
EOF
