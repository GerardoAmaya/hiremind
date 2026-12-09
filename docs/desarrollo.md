# HireMind AI · Desarrollo, pruebas y despliegue

Cómo correr el proyecto en local, qué prueba el CI y cómo llega a producción. El resumen está en el [README](../README.md).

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
