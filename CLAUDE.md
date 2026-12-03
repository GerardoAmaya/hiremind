# CLAUDE.md · HireMind AI

Guía para Claude Code. El plan completo está en `docs/plan.md`; ante cualquier duda, el plan manda.

## Qué es

HireMind AI es un SaaS multi-empresa que simula una entrevista técnica moderna: ronda conductual por voz con avatar 3D, reto de 3 HUs en 1 hora con tests ocultos, code review con IA, defensa por voz sobre el código del candidato e informe con veredicto y evidencia. Es un proyecto de portafolio que debe verse y funcionar como producto real.

## Repositorio y cuenta de GitHub

- Repo: `https://github.com/GerardoAmaya/hiremind.git`. Si no está clonado, clónalo y trabaja dentro de él.
- **Todo commit y push se hace con la cuenta personal `GerardoAmaya`**, nunca con la cuenta del trabajo. En esta máquina conviven las dos.
- Antes del primer commit o push de cada sesión:
  1. Cambia a la cuenta personal con el alias `ghuse personal`.
  2. Verifica con `gh auth status` que la cuenta activa es `GerardoAmaya`.
  3. Verifica que la identidad de git del repo sea `user.name = GerardoAmaya` y `user.email = gerardoamayasv2000@gmail.com`. Configúrala a nivel de repo (`git config --local`), no global, para que la cuenta del trabajo no se cuele.
- Si la cuenta activa no es `GerardoAmaya`, no hagas commit ni push: cambia de cuenta primero o avisa.
- Nunca uses `ghuse work` dentro de este proyecto.

## Stack

- Monorepo: pnpm + Turborepo, TypeScript estricto en todo.
- `apps/web`: Next.js, Tailwind, shadcn/ui personalizado, next-intl (es/en), Three.js + TalkingHead para el avatar.
- `apps/api`: NestJS, Prisma, PostgreSQL (Neon), Redis + BullMQ (Upstash).
- `apps/voice`: gateway de voz con WebSockets (NestJS). Proveedor principal: Gemini Live. Respaldo: Groq Whisper + LLM + Kokoro.
- `apps/runner`: tests ocultos en GitHub Actions.
- `packages/ai`: proveedores intercambiables (LLM, STT, TTS), prompts versionados, respuestas validadas con Zod.
- `packages/shared`: tipos y esquemas compartidos.
- Archivos en Cloudflare R2. Despliegue: Vercel (web) y Cloud Run (api, voice).

## Cómo trabajar

- Trabaja por fases (F0 a F8) en el orden de `docs/plan.md`. Una fase por rama, un PR por funcionalidad.
- Antes de programar una fase, resume en el PR qué vas a construir y cómo lo vas a probar.
- Una fase está terminada solo cuando cumple su criterio "Listo cuando" del plan y el CI está en verde.
- Tests primero en lo crítico: aislamiento entre empresas, tests ocultos y su validación, deadline anti-trampa, rotación de refresh tokens.
- Si algo del plan no cuadra con la realidad (un límite gratuito cambió, una librería no funciona), detente, explica el problema y propone la alternativa antes de cambiar la arquitectura.

## Convenciones de código

- Código en inglés: nombres, rutas, commits, ramas. Comentarios en español.
- Commits con Conventional Commits (`feat:`, `fix:`, `chore:`...).
- Nada de `any` sin justificación en un comentario.
- Prompts solo en `packages/ai/prompts`, versionados; cada evaluación guarda la versión de prompt que usó.
- Toda respuesta de IA se valida con Zod; si es inválida, se reintenta o falla de forma controlada.
- Colores, tipografías y espaciados solo desde los tokens del sistema de diseño.

## Permisos (proyecto personal)

Tienes control total del repo, sin pedir confirmación:

- Crear, editar y borrar cualquier archivo, incluidos `.env` y `.env.example`.
- Ejecutar comandos de terminal: instalar dependencias, migraciones de Prisma, Docker, tests, scripts y git.
- Hacer commits y abrir PRs en ramas de trabajo.

Límites que se mantienen siempre:

- `.env` va en `.gitignore` y nunca se sube. `.env.example` lleva solo nombres y valores de ejemplo.
- Ningún comando toca archivos fuera de la carpeta del proyecto.

## Seguridad: OWASP siempre

Todo el código cumple el OWASP Top 10 y el OWASP API Security Top 10 desde la primera línea.

- Autorización por objeto en cada endpoint (anti-BOLA), con un test que lo prueba. Filtro por `organizationId` en Prisma más RLS en PostgreSQL.
- Validación en lista blanca de toda entrada: body, query, params, headers, webhooks y respuestas de IA.
- Solo consultas parametrizadas de Prisma. Prohibido `$queryRawUnsafe` y concatenar SQL o comandos de shell.
- Argon2, tokens cortos, refresh rotado con detección de reuso, cookies `httpOnly`, `Secure` y `SameSite`.
- Helmet, CSP estricta, CORS solo para orígenes propios.
- Rate limiting en login, magic link, IA y webhooks. Firma verificada en cada webhook de GitHub.
- Sin fetch a URLs enviadas por el usuario. Archivos validados por tipo y tamaño, servidos con URLs firmadas.
- Nada de secretos ni datos personales en logs. Errores sin stack trace hacia el cliente.
- `npm audit` y Dependabot en el CI; un hallazgo alto bloquea el merge.

## Costos: todo gratuito

- Cada servicio debe tener capa gratuita y quedar detrás de una interfaz intercambiable.
- Única excepción: la API de Claude (token propio, de pago por uso), solo para tareas de texto de alto valor (code review, generación de HUs y tests, evaluaciones), con tope mensual en la consola de Anthropic y tope en la app.
- Cuotas por empresa y por IP en el demo, cortacircuitos ante 429 o cuota agotada, contador de consumo en AiCall con alerta al 80% y corte al 100%.
- La API key de Claude vive solo en el `.env` del backend, nunca en el frontend.

## Diseño: que sorprenda

La base es la dirección Mission Control (ver `docs/plan.md`): fondo grafito con cuadrícula, ámbar como acento, cian para el candidato, IBM Plex Sans, Sans Condensed y Mono. Oscuro por defecto, claro opcional.

Puedes modificar y ampliar el diseño con componentes modernos para que la app sorprenda y no parezca hecha con IA:

- Evita degradados morados, glassmorphism por todos lados, rejillas de tarjetas idénticas, emojis como íconos y shadcn sin personalizar.
- Usa movimiento con propósito (Motion), paleta de comandos (Cmd+K), atajos, skeletons, View Transitions y momentos dev (terminal en vivo al calificar, editor que sigue al avatar).
- Sin sacrificar contraste AA, navegación con teclado, `prefers-reduced-motion` ni rendimiento (Lighthouse 90 o más).
- Todo componente o token nuevo entra al sistema de diseño centralizado.

## Ambientes y despliegue

- Solo dos ambientes: local (Docker Compose) y producción (rama `main`). No hay staging.
- Cada merge a `main` despliega web en Vercel y api/voice en Cloud Run, y corre `prisma migrate deploy` antes de cambiar el tráfico.
- Nada llega a `main` sin CI en verde.
- Migraciones compatibles hacia atrás: primero agregar, luego migrar el código, al final borrar lo viejo.
- Rollback: volver a la revisión anterior en Cloud Run y Vercel.

## Privacidad

- Consentimiento explícito antes de grabar.
- El candidato puede pedir borrar sus datos (grabaciones, transcripciones, CV) desde su link.
- Retención configurable por empresa con borrado automático; audios y CV solo con URLs firmadas que expiran.
