#!/usr/bin/env bash
# Verifica el reto de ejemplo FULLSTACK de punta a punta con Docker:
#   1. plantilla + referencia: todos los tests ocultos deben pasar;
#   2. plantilla vacía: todo test [HU-n][AC-m] debe fallar.
# Reproduce lo que hará el runner: instalar con red, compilar y arrancar sin red, y correr
# Playwright en una red --internal con los tests montados en solo lectura.
# Uso: apps/runner/fixtures/sample-fullstack/verify.sh   (requiere Docker)
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
RUNNER_DIR="$(cd "${HERE}/../.." && pwd)"
TEMPLATE_DIR="${RUNNER_DIR}/templates/fullstack"
PW_DIR="${RUNNER_DIR}/docker/playwright"

# node:22-slim (22.23.5, bookworm) fijado por digest multi-arquitectura.
NODE_IMAGE="${NODE_IMAGE:-node:22-slim@sha256:be979e5523c76fa4d5ca4ebd3099078f220aa47ec39c48ad5b5df9314debd6eb}"
PW_IMAGE="${PW_IMAGE:-hiremind-runner-playwright:1.65.2}"
# Carpeta de trabajo dentro del proyecto (ignorada por git).
WORK="${HERE}/.work"
RUN_TAG="hmfs-$$"
NET="${RUN_TAG}-net"
APP="${RUN_TAG}-app"
HOST_USER="$(id -u):$(id -g)"

cleanup() {
  docker rm -f "${APP}" >/dev/null 2>&1 || true
  docker network rm "${NET}" >/dev/null 2>&1 || true
}
trap cleanup EXIT

now() { date +%s; }
step() { printf '\n== %s\n' "$1"; }
# run_case se llama con `||`, así que `set -e` no aplica dentro: cada fallo sale explícito.
fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }

# Contenedor de Node sin privilegios sobre el workspace (red según el primer argumento).
node_run() {
  local network="$1" workspace="$2"
  shift 2
  docker run --rm \
    --network "${network}" \
    --user "${HOST_USER}" \
    --cap-drop ALL --security-opt no-new-privileges \
    --memory 1g --cpus 2 --pids-limit 512 \
    -e HOME=/tmp -e npm_config_cache=/tmp/.npm -e npm_config_update_notifier=false \
    -v "${workspace}:/workspace" -w /workspace \
    "${NODE_IMAGE}" "$@"
}

run_case() {
  local name="$1" overlay="$2" mode="$3"
  local ws="${WORK}/${name}" results="${WORK}/${name}-results"
  local t0 t1 t2 t3 t4 t5 status=0

  step "${name}: prepare workspace"
  rm -rf "${ws}" "${results}"
  mkdir -p "${ws}" "${results}"
  COPYFILE_DISABLE=1 tar -C "${TEMPLATE_DIR}" --exclude node_modules --exclude dist -cf - . | tar -C "${ws}" -xf -
  if [ -n "${overlay}" ]; then
    cp -R "${overlay}/." "${ws}/"
  fi

  t0="$(now)"
  step "${name}: npm ci (with network, no lifecycle scripts)"
  node_run bridge "${ws}" npm ci --no-audit --no-fund --ignore-scripts || fail "install_failed"
  t1="$(now)"

  step "${name}: npm run build (no network)"
  node_run none "${ws}" npm run build || fail "build failed (start_failed)"
  t2="$(now)"

  step "${name}: start app on internal network"
  docker network create --internal "${NET}" >/dev/null || fail "network create failed"
  docker run -d --name "${APP}" \
    --network "${NET}" --network-alias challenge-app \
    --user "${HOST_USER}" \
    --read-only --tmpfs /tmp:rw,size=64m \
    --cap-drop ALL --security-opt no-new-privileges \
    --memory 512m --cpus 1 --pids-limit 256 \
    -e PORT=3000 -e HOME=/tmp -e npm_config_cache=/tmp/.npm -e npm_config_update_notifier=false \
    -v "${ws}:/workspace:ro" -w /workspace \
    "${NODE_IMAGE}" npm start >/dev/null || fail "app container did not start"

  local ready=0
  for _ in $(seq 1 60); do
    if docker exec "${APP}" node -e \
      "fetch('http://127.0.0.1:3000/health').then(r=>process.exit(r.ok?0:1),()=>process.exit(1))" \
      >/dev/null 2>&1; then
      ready=1
      break
    fi
    sleep 0.5
  done
  if [ "${ready}" -ne 1 ]; then
    echo "app did not become healthy" >&2
    docker logs "${APP}" >&2 || true
    return 1
  fi
  t3="$(now)"

  step "${name}: hidden tests (Playwright, internal network, read-only tests)"
  docker run --rm \
    --network "${NET}" \
    --user "${HOST_USER}" \
    --read-only --tmpfs /tmp:rw,size=256m --shm-size 256m \
    --cap-drop ALL --security-opt no-new-privileges \
    --memory 1g --cpus 1 --pids-limit 512 \
    -e CHALLENGE_BASE_URL=http://challenge-app:3000 \
    -v "${HERE}/hidden-tests:/runner/tests:ro" \
    -v "${results}:/results" \
    "${PW_IMAGE}" || true
  t4="$(now)"

  step "${name}: summary"
  docker run --rm --network none --user "${HOST_USER}" \
    -v "${HERE}/summarize.mjs:/check/summarize.mjs:ro" \
    -v "${results}:/results:ro" \
    "${NODE_IMAGE}" node /check/summarize.mjs /results/report.json "${mode}" || status=$?
  t5="$(now)"

  cleanup
  printf 'timings %s: install=%ss build=%ss start=%ss tests=%ss total=%ss\n' \
    "${name}" "$((t1 - t0))" "$((t2 - t1))" "$((t3 - t2))" "$((t4 - t3))" "$((t5 - t0))"
  return "${status}"
}

step "build Playwright image"
b0="$(now)"
docker build -q -t "${PW_IMAGE}" "${PW_DIR}" >/dev/null
echo "image ready in $(( $(now) - b0 ))s"

overall=0
run_case reference "${HERE}/reference" reference || overall=1
run_case template "" template || overall=1

if [ "${overall}" -eq 0 ]; then
  printf '\nOK: reference passes every hidden test and the bare template fails every HU test\n'
else
  printf '\nFAILED: see output above\n' >&2
fi
exit "${overall}"
