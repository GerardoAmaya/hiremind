# HireMind AI

> **English summary.** HireMind AI is a multi-tenant SaaS that runs a modern technical interview end to end: a voice behavioral round with a 3D avatar (Gemini Live), a 1-hour challenge of 3 user stories graded by hidden tests that validate themselves against a reference solution, an AI code review that must cite real diff lines, a voice defense about the candidate's own code, and a report with a weighted verdict and evidence. Beyond code, the same engine grades QA, product, HR, accounting and audit roles. Built as a portfolio project that behaves like a real product: NestJS + Prisma + PostgreSQL RLS, Next.js 16 with a strict nonce CSP, Cloud Run, Vercel, Cloud Tasks, a GitHub App and GitHub Actions as sandbox. It runs on free tiers, and paid Claude calls sit behind a monthly cap. Security is tested against OWASP Top 10 and OWASP API Top 10 on every PR.
>
> **Live demo:** <https://hiremind-gamaya.vercel.app> · press **"Probar el demo"**, no sign-up needed.

Entrevistas técnicas conducidas por IA, de punta a punta: el reclutador crea la vacante y envía un link; la IA conduce las rondas por voz con avatares 3D, califica el reto con tests ocultos, revisa el código, lo defiende con el candidato y entrega un informe con veredicto y evidencia citada.

**Demo:** <https://hiremind-gamaya.vercel.app> → **Probar el demo**. Abre una empresa de demostración con datos de ejemplo, un recorrido guiado y una entrevista completa calificada, sin registro ni costo.

---

## Contenido

- [Recorrido por el producto](#recorrido-por-el-producto)
- [Arquitectura](#arquitectura)
- [Motor de retos y anti-trampa](#motor-de-retos-y-anti-trampa)
- [Modelo de seguridad](#modelo-de-seguridad)
- [Modelo de costos](#modelo-de-costos)
- [Desarrollo local](#desarrollo-local)
- [Pruebas](#pruebas)
- [Despliegue](#despliegue)
- [Estructura del proyecto](#estructura-del-proyecto)

## Recorrido por el producto

| Etapa                | Qué pasa                                                                                                                                                                                                                                        | Dónde vive                                                        |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **Vacante**          | Asistente de 4 pasos: datos, rondas y pesos, reto, avatares. Borrador con IA desde un párrafo. Categorías: ingeniería, QA, producto, RRHH, contabilidad y auditoría.                                                                            | `apps/web/src/features/jobs`, `apps/api/src/jobs`                 |
| **Reto validado**    | La IA genera 3 HUs con criterios Gherkin, el contrato público, los tests ocultos y una solución de referencia. Solo se publica si los tests **pasan** con la referencia y **fallan** con la plantilla vacía.                                    | `apps/api/src/challenge`, `packages/ai/prompts/challenge-gen*.ts` |
| **Invitación**       | Magic link por correo (solo se guarda el hash), consentimiento explícito antes de grabar y página "Qué datos guardamos".                                                                                                                        | `apps/api/src/candidate-portal`, `apps/web/src/app/(candidate)`   |
| **Ronda conductual** | Voz a voz con Lucía (RRHH) sobre Gemini Live, avatar 3D con lip sync (TalkingHead + Three.js) y modo 2D sin WebGL. Grabación en el servidor (Ogg Opus) y transcripción por segmentos. Respaldo: Groq Whisper + LLM de Groq + voz del navegador. | `apps/voice`, `apps/web/src/features/voice-room`                  |
| **Reto de 1 hora**   | Repo privado creado por la GitHub App, el reloj arranca al presionar "Iniciar" y cada push llega en vivo. Para otros puestos: caso con Excel (`CASE`) o entregable redactado (`DELIVERABLE`).                                                   | `apps/api/src/challenge`, `apps/runner`                           |
| **Calificación**     | Tests ocultos en GitHub Actions, señales deterministas (TypeScript, lint, secretos, `npm audit`, ritmo de commits) y code review con IA. **Se descarta todo comentario que cite una línea que no existe en el diff.**                           | `apps/api/src/grading`, `apps/runner`                             |
| **Defensa**          | Jason (jefe técnico) hace 3 preguntas elegidas de un banco armado desde el review. El editor resalta en vivo las líneas que el avatar señala (`show_code`).                                                                                     | `apps/api/src/defense`, `apps/web/src/features/defense-room`      |
| **Informe**          | Puntaje ponderado (por defecto 20/30/25/25), veredicto con evidencia enlazada, ajustes manuales con historial, exportación a PDF y resumen opcional para el candidato.                                                                          | `apps/api/src/report`, `apps/web/src/features/report`             |
| **Plataforma**       | Panel `/admin` oculto (404 para quien no es admin): empresas, cuotas, consumo de IA, suspensión con motivo y auditoría.                                                                                                                         | `apps/api/src/platform`, `apps/web/src/features/admin`            |

Detalles de producto: bilingüe español/inglés (next-intl, avatar incluido), tema oscuro **Mission Control** por defecto y claro opcional, paleta de comandos, recorridos guiados con teclado, skeletons y movimiento que respeta `prefers-reduced-motion`.

## Arquitectura

```mermaid
flowchart LR
  subgraph Navegador
    W["apps/web · Next.js 16<br/>panel, sala del candidato, avatar 3D"]
  end
  subgraph Vercel
    WS["Next.js server<br/>CSP con nonce · rewrites /api → API"]
  end
  subgraph CR["Google Cloud Run (escala a cero)"]
    A["apps/api · NestJS<br/>auth, vacantes, retos, informes"]
    V["apps/voice · gateway WebSocket"]
  end
  subgraph GCP["Google Cloud"]
    CT["Cloud Tasks<br/>trabajos con reintento y OIDC"]
    CS["Cloud Scheduler<br/>barridos y retención"]
  end
  subgraph Datos
    PG[("Neon PostgreSQL<br/>RLS por organizationId")]
    R2[("Cloudflare R2<br/>CV, audio, tests cifrados")]
    UP[("Upstash Redis<br/>opcional")]
  end
  subgraph Externos
    GL["Gemini Live<br/>voz a voz"]
    GT["Gemini texto<br/>tareas simples"]
    CL["Claude API<br/>review, retos, evaluaciones"]
    GH["GitHub App<br/>repos de candidatos"]
    RN["Repo runner<br/>GitHub Actions"]
    SE["Sentry"]
  end

  W -->|HTTPS| WS
  WS -->|"x-hm-edge + IP del cliente"| A
  W <-->|WebSocket + ticket| V
  V --> GL
  V -->|"HMAC /internal"| A
  V --> R2
  A --> PG
  A --> R2
  A -.-> UP
  A -->|encola| CT
  CT -->|"POST /internal/v1/jobs (OIDC)"| A
  CS -->|OIDC| A
  A --> CL
  A --> GT
  A -->|"crea repo, revoca escritura"| GH
  GH -->|"webhook firmado (push)"| A
  A -->|workflow_dispatch| RN
  RN -->|"resultado firmado HMAC"| A
  A -.-> SE
  V -.-> SE
  W -.-> SE
```

Por qué está partido así:

- **La voz tiene su propio servicio.** Mantiene WebSockets de hasta 21 minutos y escala distinto que la API. El navegador nunca habla con el proveedor de voz: el gateway protege la API key y el prompt del entrevistador, graba ambos lados y guarda la transcripción.
- **Todo lo lento va en trabajos.** Evaluar, generar retos y calificar corre por **Cloud Tasks**, que entrega por HTTP a `/internal/v1/jobs/*` con token OIDC de Google. En local, la misma interfaz (`JobQueue`) corre los trabajos en el proceso. Redis quedó opcional: el plan original usaba BullMQ, pero Cloud Tasks cubre reintentos y programación (cierre del reto al vencer el plazo) sin otro servicio que mantener.
- **Barridos programados** con Cloud Scheduler: sesiones de voz colgadas, empresas del demo vencidas y retención de datos por empresa.
- **Proveedores intercambiables.** `packages/ai` define interfaces de LLM, STT y voz en tiempo real, con fakes para pruebas. Cada respuesta se valida con Zod y cada evaluación guarda la versión del prompt que usó.

## Motor de retos y anti-trampa

```mermaid
sequenceDiagram
  autonumber
  actor R as Reclutador
  actor C as Candidato
  participant API as apps/api
  participant AI as Claude
  participant R2 as R2 (cifrado)
  participant RN as Runner (Actions)
  participant GH as GitHub App
  participant CT as Cloud Tasks

  R->>API: Generar reto de la vacante
  API->>AI: HUs + contrato + tests ocultos + solución de referencia
  AI-->>API: JSON validado con Zod
  API->>R2: Tests cifrados (AES-256-GCM) y referencia
  par Validación
    API->>RN: Corrida contra la referencia
    RN-->>API: Todo pasa (firma HMAC)
  and
    API->>RN: Corrida contra la plantilla vacía
    RN-->>API: Todo test de HU falla
  end
  Note over API: Si no cuadra, regenera con el error (máx. 3)
  R->>API: Publicar (solo desde READY_FOR_REVIEW)

  C->>API: Iniciar reto
  API->>GH: Repo privado desde la plantilla + invitación con push
  API->>CT: close-challenge programado en deadlineAt
  loop Cada push
    C->>GH: git push
    GH->>API: Webhook firmado (X-Hub-Signature-256)
    Note over API: Vale la hora de RECEPCIÓN, no la del commit.<br/>Después de deadlineAt se guarda como late
  end
  CT->>API: close-challenge (o entrega anticipada)
  API->>GH: Permiso del candidato baja a read
  API->>RN: Calificar el último SHA a tiempo
  RN->>R2: Descarga tests (URL firmada) y los descifra solo al ejecutar
  RN-->>API: Resultado por [HU-n][AC-m] (firma HMAC, sin replay)
  API->>AI: Code review del diff; se descartan citas inexistentes
```

Garantías clave, todas con prueba automatizada:

- **Los tests ocultos nunca existen en el repo del candidato.** Viven cifrados en R2 y el runner los copia solo al ejecutar.
- **La fecha del commit no cuenta**, porque se puede falsificar. La fuente de verdad es `PushEvent.receivedAt`, tomada antes de cualquier consulta.
- **El cierre es idempotente.** La tarea programada y la entrega anticipada convergen en el mismo estado, y un push tardío nunca reabre la entrega.
- **El runner y el gateway de voz firman cada llamada** con HMAC sobre el cuerpo crudo y una ventana de ±300 s, y el webhook de GitHub exige la firma de la App.

## Modelo de seguridad

Todo el código sigue el OWASP Top 10 (2021) y el OWASP API Security Top 10 (2023). La batería de `e2e/security` comprueba cada categoría contra el stack real en cada PR y deja un informe en `e2e/reports/security-report.{md,html}`.

| Capa                           | Control                                                                                                                                                                                                                                                                                                                                                                            |
| ------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Aislamiento entre empresas** | `organizationId` en cada tabla, filtro automático en una extensión de Prisma y **RLS de PostgreSQL** como segunda capa (rol `hiremind_app` sin `BYPASSRLS`). Las rutas de empresa responden 403/404 a otra empresa (anti-BOLA, con pruebas).                                                                                                                                       |
| **Autenticación**              | Argon2. JWT de acceso de 15 min y refresh rotado con **detección de reuso**: reusar un refresh revoca toda la familia. Cookies `httpOnly`, `SameSite=Lax` y `Secure` en producción; el refresh solo viaja a `/api/v1/auth`. Bloqueo por cuenta tras 10 fallos, también con IPs rotativas. Login con Google (OIDC) opcional.                                                        |
| **Autorización**               | Roles OWNER/RECRUITER por función. El panel de plataforma responde 404 a quien no es admin, y el permiso de admin solo se concede por CLI (`pnpm --filter @hiremind/api admin:grant <email>`).                                                                                                                                                                                     |
| **Validación**                 | `z.strictObject` en todo body, query y param: un campo desconocido es 400, así que no hay asignación masiva. Prisma parametrizado (sin `$queryRawUnsafe`). Cuerpo JSON de 32 KB como máximo. CV validado por magic bytes (no por extensión) y por tamaño (5 MB). Las respuestas de la IA también pasan por Zod y el texto del candidato se marca como no confiable en los prompts. |
| **Navegador**                  | CSP estricta con nonce por respuesta (sin `unsafe-inline` ni `unsafe-eval`), `frame-ancestors 'none'`, HSTS con preload, nosniff y Permissions-Policy. El área del candidato va con `no-referrer`, `noindex` y `no-store`.                                                                                                                                                         |
| **API**                        | Helmet con CSP `default-src 'none'`. CORS solo para orígenes propios y nunca `*`. Toda escritura exige un `Origin` propio (defensa CSRF). Los errores salen sin stack trace.                                                                                                                                                                                                       |
| **Abuso**                      | Rate limits en login, registro, refresh, magic link, demo, voz y webhooks, con 429 y `Retry-After`. Cuotas de IA por empresa. La IP del cliente solo se acepta desde el borde de Vercel, con un secreto compartido.                                                                                                                                                                |
| **SSRF**                       | El servidor nunca hace fetch a URLs del usuario: solo a orígenes fijos (Google, Turnstile, GitHub).                                                                                                                                                                                                                                                                                |
| **Integridad**                 | Webhooks de GitHub con HMAC. Runner y voz con HMAC y ventana anti-replay. Cloud Tasks y Scheduler con OIDC. Despliegue por Workload Identity Federation, sin llaves de larga vida.                                                                                                                                                                                                 |
| **Datos personales**           | Consentimiento antes de grabar, "borrar mis datos" desde el link del candidato y retención configurable por empresa. CV y audio solo con URLs firmadas que expiran. Nada de secretos ni datos personales en logs, y Sentry filtra antes de enviar.                                                                                                                                 |
| **Cadena de suministro**       | `pnpm audit --audit-level high` bloquea el merge, más Dependabot.                                                                                                                                                                                                                                                                                                                  |

## Modelo de costos

La app funciona en capas gratuitas. La única excepción de pago por uso es la API de Claude, que lleva doble tope.

| Servicio                    | Uso                                                             | Protección                                                                                                                                 |
| --------------------------- | --------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| Gemini Live / Gemini texto  | Voz de las rondas; CV y borrador de vacante                     | Minutos de voz por empresa y día (`ORG_VOICE_MINUTES_PER_DAY`)                                                                             |
| Claude API                  | Generación de retos, code review, rúbricas, defensa y veredicto | Tope mensual en la consola de Anthropic y en la app (`AI_MONTHLY_BUDGET_USD`, alerta al 80% y corte al 100%). Si falla, Gemini de respaldo |
| Groq                        | Respaldo de voz (Whisper + LLM)                                 | Reintento con espera; luego mensaje claro                                                                                                  |
| GitHub Actions              | Sandbox de tests                                                | Una corrida por entrega, 10 min como máximo                                                                                                |
| Neon, R2, Vercel, Cloud Run | Datos, archivos, despliegue                                     | Cloud Run con mínimo 0 instancias; retención automática; audio en Opus                                                                     |

Reglas dentro de la app:

- **Contador por llamada.** Cada llamada queda en `AiCall` con tokens y costo estimado.
- **Cortacircuitos.** Ante un 429 o cuota agotada la app pasa al respaldo y nunca falla en silencio.
- **Cuotas.** Cuotas por empresa y por IP en el demo público, con Turnstile opcional.
- **Generación única.** El reto se genera una vez por vacante.
- **Demo sin gasto.** El demo usa una entrevista de ejemplo y modos fixture.

## Desarrollo local

Requisitos: Node 22+, pnpm 11 y Docker.

```bash
pnpm install
cp .env.example .env                  # GEMINI_API_KEY para la voz (https://aistudio.google.com/apikey)
ln -s ../../.env apps/web/.env.local
pnpm db:up                            # PostgreSQL :5434, Redis :6380, S3 (SeaweedFS) :9100, Mailpit :8026
pnpm --filter @hiremind/api db:setup  # migraciones + roles hiremind_app / hiremind_platform (RLS)
pnpm dev                              # web :3000 · api :4000 · voice :4001
```

- **Sin gastar IA.** Las variables `CHALLENGE_GEN_SOURCE`, `GRADING_AI_SOURCE`, `DEFENSE_AI_SOURCE`, `REPORT_AI_SOURCE` y `TECHNICAL_AI_SOURCE` en `fixture` usan retos y calificaciones de ejemplo. `RUNNER_MODE=local` corre el sandbox en Docker en tu máquina.
- **Correos.** Todos llegan a Mailpit (<http://localhost:8026>) y nunca salen a internet.
- **Avatar 3D.** Exporta un modelo de Avaturn (GLB con blendshapes ARKit y visemas) a `apps/web/public/avatars/` y define `NEXT_PUBLIC_AVATAR_URL`. Sin modelo se usa el modo 2D.
- **Soluciones de ejemplo.** `demo-solutions/` trae entregas listas para probar cada tipo de reto de punta a punta.

## Pruebas

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build   # lo mismo que corre el CI
pnpm e2e                                                 # Playwright: journeys + batería de seguridad
```

- **Unitarias e integración (Vitest).** En cada paquete. Las de `apps/api` levantan la app Nest contra un PostgreSQL real (`hiremind_test`) con RLS, S3 (SeaweedFS) y SMTP (Mailpit). Cubren primero lo crítico: aislamiento entre empresas, tests ocultos, deadline anti-trampa y rotación de refresh tokens.
- **E2E (Playwright, Chromium).** `pnpm e2e` compila web, api y voice con las URLs E2E (puertos 3460/4460/4461) y levanta el stack compilado sobre una base propia `hiremind_e2e_test` que se borra al terminar. La IA va en modo fixture, el runner y el gateway de voz son simulados con firmas reales y el correo se lee de Mailpit. Requiere `pnpm db:up`.
  - **Landing:** sin errores de consola ni violaciones de CSP, CTA alcanzable con teclado, demo y recorrido guiado con flechas y Escape.
  - **Reclutador:** registro, vacante CODE/API, reto validado, publicación, invitación por correo, magic link y consentimiento.
  - **Puesto no técnico (Product Owner):** ronda conductual, entregable con autoguardado, envío y calificación.
  - **`/admin`:** 404 para miembros; un admin concedido por CLI suspende una empresa y su miembro ve la página de suspensión.
  - **Idiomas:** cambio es/en en landing, login y consola.
  - **Accesibilidad:** axe (WCAG 2.1 AA, serios y críticos) en landing, consola del demo, informe y panel de admin.
- **Batería de seguridad.** Corre con `pnpm e2e:security` o como parte de `pnpm e2e`. Son 31 controles mapeados a OWASP: BOLA, autenticación rota (sin token, token alterado, `alg:none`, vencido, reuso de refresh), asignación masiva, inyección, límites de tamaño y tipo, SSRF, rate limits, cabeceras, CORS/CSRF, firmas de webhooks y rutas internas, auditoría y `pnpm audit`. Genera `e2e/reports/security-report.md` y `.html` con la cobertura por categoría.

En el CI, el job **E2E · Security battery** de `.github/workflows/ci.yml` corre todo lo anterior. Usa service containers (PostgreSQL, Mailpit), SeaweedFS en Docker y ningún secreto, tarda menos de 10 minutos y sube el informe de seguridad como artefacto.

## Despliegue

Hay dos ambientes: local (Docker Compose) y producción (rama `main`), sin staging. El CI y la forma de migrar protegen producción.

- **Web → Vercel**, con la integración de Git.
- **API y voz → Cloud Run** desde `.github/workflows/deploy.yml`, con Workload Identity Federation y secretos en Secret Manager. La imagen se construye en Docker. `prisma migrate deploy` corre **antes** de mover el tráfico. Al final, un smoke test contra `/health`.
- **Migraciones compatibles hacia atrás:** primero se agrega, después se migra el código y al final se borra lo viejo.
- **Rollback:** volver a la revisión anterior en Cloud Run y en Vercel.
- **Infraestructura reproducible:** `scripts/gcp-setup.sh` crea la cola de Cloud Tasks, los jobs de Cloud Scheduler y las cuentas de servicio. `scripts/github-app-setup.mjs` configura la GitHub App, y `apps/runner/scripts/publish-runner-repo.mjs` publica el repo del runner.

## Estructura del proyecto

| Ruta                         | Qué es                                                                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------- |
| `apps/web`                   | Next.js 16: landing, consola de la empresa, área del candidato, salas de voz, informe y panel de admin   |
| `apps/api`                   | NestJS + Prisma 7: API REST, trabajos, webhooks, calificación e informes                                 |
| `apps/voice`                 | NestJS + `ws`: gateway de voz (Gemini Live, respaldo en cascada), grabación y transcripción              |
| `apps/runner`                | CLI del sandbox: corre tests ocultos y señales estáticas en GitHub Actions y firma el resultado          |
| `packages/ai`                | Proveedores de LLM y voz intercambiables, prompts versionados (`prompts/`), presupuesto y cortacircuitos |
| `packages/shared`            | Contratos Zod compartidos (API, protocolo de voz, entorno) y utilidades de Node                          |
| `packages/ui`                | Sistema de diseño Mission Control: tokens y componentes                                                  |
| `packages/config`            | Configuración compartida de ESLint y TypeScript                                                          |
| `e2e`                        | Playwright: journeys, accesibilidad y batería de seguridad OWASP con su reporter                         |
| `demo-solutions`, `examples` | Entregas de ejemplo por tipo de reto y repos de empresa de muestra                                       |
| `docs/plan.md`               | Plan técnico completo por fases (F0 a F8)                                                                |
| `docs/video-demo.md`         | Guion del video demo (2 a 3 minutos)                                                                     |
