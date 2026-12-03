# HireMind AI

Entrevistas técnicas conducidas por IA: ronda conductual por voz con avatar 3D, reto de código con tests ocultos, code review con IA, defensa por voz e informe con evidencia.

Plan técnico completo: [`docs/plan.md`](docs/plan.md).

## Estructura

| Ruta              | Qué es                                                   |
| ----------------- | -------------------------------------------------------- |
| `apps/web`        | Next.js: panel de empresa, sala del candidato, avatar 3D |
| `apps/api`        | NestJS: API principal                                    |
| `apps/voice`      | NestJS: gateway de voz por WebSocket (Gemini Live)       |
| `packages/ai`     | Proveedores de IA intercambiables y prompts versionados  |
| `packages/shared` | Esquemas Zod compartidos (env, protocolo de voz)         |
| `packages/ui`     | Sistema de diseño Mission Control (tokens + componentes) |
| `packages/config` | Configuración compartida de ESLint y TypeScript          |

## Desarrollo local

Requisitos: Node 22+, pnpm 11, Docker.

```bash
pnpm install
cp .env.example .env          # pon tu GEMINI_API_KEY (https://aistudio.google.com/apikey)
ln -s ../../.env apps/web/.env.local
pnpm db:up                    # PostgreSQL en :5434 y Redis en :6380
pnpm --filter @hiremind/api db:setup   # migraciones + login del rol hiremind_app (sujeto a RLS)
pnpm dev                      # web :3000 · api :4000 · voice :4001
```

Ronda de voz: entra al link de un candidato (`/i/...`) y abre la ronda conductual (`/i/behavioral`). Para el avatar 3D, exporta un modelo de Avaturn (GLB con blendshapes ARKit y visemas) a `apps/web/public/avatars/lucia.glb` y define `NEXT_PUBLIC_AVATAR_URL=/avatars/lucia.glb`; sin modelo se usa el modo 2D.

## Calidad

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

El CI corre lo mismo más `pnpm audit --audit-level high` en cada PR.
