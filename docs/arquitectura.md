# HireMind AI · Arquitectura

Cómo está armado HireMind por dentro: servicios, motor de retos, seguridad y costos. El resumen está en el [README](../README.md).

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
  API->>AI: Code review del diff, se descartan citas inexistentes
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
