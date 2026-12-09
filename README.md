# HireMind AI

Entrevistas técnicas conducidas por IA, de punta a punta. El reclutador crea la vacante y envía un link; la IA entrevista por voz con un avatar 3D, califica un reto real con tests ocultos, revisa el código, lo defiende con el candidato y entrega un informe donde cada puntaje cita su evidencia.

**Demo en vivo:** <https://hiremind-gamaya.vercel.app> → **Probar el demo**. Abre una empresa de ejemplo con una entrevista completa ya calificada, sin registro.

> **English.** HireMind AI is a multi-tenant SaaS that runs a technical interview end to end: a voice behavioral round with a 3D avatar (Gemini Live), a one-hour challenge graded by hidden tests that validate themselves against a reference solution, an AI code review that must cite real diff lines, a voice defense about the candidate's own work, and a report with a weighted verdict and linked evidence. The same engine grades QA, product, HR, accounting and audit roles. It is a portfolio project built to behave like a real product, on free tiers, with OWASP checks on every PR.

![La landing con una entrevista de ejemplo en vivo](docs/media/landing.gif)

## Qué hace

|                                                                                                                                                                                                                          |                                                                                                                                                                                                  |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Entrevista por voz con avatar 3D.** Lucía conversa voz a voz con el candidato sobre Gemini Live, con subtítulos y grabación. Hay modo 2D si no hay WebGL.<br><br>![Sala de voz con Lucía](docs/media/sala-espera.webp) | **Informe con veredicto y evidencia.** Puntaje ponderado por ronda y un veredicto que la IA solo puede elegir dentro de la banda de su puntaje.<br><br>![Informe final](docs/media/informe.webp) |
| **Reto calificado con tests ocultos y code review.** Cada dimensión de la rúbrica cita la línea de código que la respalda; un comentario sin línea real se descarta.<br><br>![Code review](docs/media/code-review.webp)  | **Panel del reclutador.** Vacantes, candidatos, entrevistas y avisos en la campanita cuando un candidato avanza.<br><br>![Panel con notificaciones](docs/media/notificaciones.webp)              |
| **Página de empleos por empresa.** Cada empresa publica sus vacantes con su marca, salario opcional y el proceso explicado paso a paso.<br><br>![Página de empleos](docs/media/empleos.webp)                             | **El candidato sabe qué le espera.** Los pasos del proceso, cuánto dura cada uno y qué se graba, antes de aplicar.<br><br>![Pasos del proceso](docs/media/proceso.gif)                           |

## El recorrido de una entrevista

1. **Vacante.** Asistente de 4 pasos con borrador por IA desde un párrafo. Categorías: ingeniería, QA, producto, RRHH, contabilidad y auditoría.
2. **Reto validado.** La IA genera 3 historias de usuario, los tests ocultos y una solución de referencia. Solo se publica si los tests pasan con la referencia y fallan con la plantilla vacía.
3. **Invitación.** Magic link por correo y consentimiento explícito antes de grabar. El candidato también puede aplicar desde la página de empleos, con su propia cuenta y CV.
4. **Ronda conductual.** Voz a voz con el avatar; la evaluación se hace después, sobre la transcripción completa, con citas textuales verificadas.
5. **Reto de 1 hora.** Repo privado creado por una GitHub App, con reloj y pushes en vivo. Para puestos sin código: un caso en Excel o un entregable redactado.
6. **Calificación.** Tests ocultos en GitHub Actions, señales estáticas y code review con IA.
7. **Defensa por voz.** Otro avatar pregunta sobre el trabajo del propio candidato y resalta en pantalla las líneas de las que habla.
8. **Informe.** Veredicto, evidencia enlazada al código, al test o al minuto del audio, ajustes manuales con historial y exportación a PDF.

## Con qué está hecho

| Capa            | Tecnología                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------- |
| Web             | Next.js 16, Tailwind, next-intl (es/en), Three.js + TalkingHead para el avatar                    |
| API             | NestJS, Prisma 7, PostgreSQL (Neon) con seguridad por fila (RLS) por empresa                      |
| Voz             | Gateway WebSocket propio sobre Gemini Live, con un motor de respaldo                              |
| IA de texto     | Claude para evaluaciones y generación de retos; proveedores intercambiables y prompts versionados |
| Sandbox         | GitHub Actions corre los tests ocultos y firma el resultado                                       |
| Infraestructura | Vercel (web), Cloud Run (API y voz), Cloud Tasks, Cloudflare R2                                   |
| Monorepo        | pnpm + Turborepo, TypeScript estricto, contratos Zod compartidos                                  |

Tres decisiones que definen el proyecto:

- **Nada sin evidencia.** Las citas de voz deben aparecer textuales en la transcripción y los comentarios de código deben apuntar a una línea real del diff. Lo que no se puede verificar se descarta.
- **Aislamiento entre empresas.** Cada consulta pasa por RLS en PostgreSQL además del filtro de la aplicación, y cada PR corre una batería de 31 controles mapeados a OWASP.
- **Costo cercano a cero.** Todo corre en capas gratuitas; las llamadas de pago a Claude tienen tope mensual, cuotas por empresa y cortacircuitos.

## Correrlo en local

Requisitos: Node 22+, pnpm 11 y Docker.

```bash
pnpm install
cp .env.example .env                  # GEMINI_API_KEY para la voz
ln -s ../../.env apps/web/.env.local
pnpm db:up                            # PostgreSQL, Redis, S3 y correo de prueba en Docker
pnpm --filter @hiremind/api db:setup  # migraciones y roles con RLS
pnpm dev                              # web :3000 · api :4000 · voice :4001
```

Con las variables `*_SOURCE=fixture` del `.env.example`, los retos y las calificaciones usan datos de ejemplo y no se gasta IA.

```bash
pnpm lint && pnpm typecheck && pnpm test && pnpm build   # lo mismo que corre el CI
pnpm e2e                                                 # Playwright: recorridos y batería de seguridad
```

## Más documentación

- [Arquitectura, motor de retos, seguridad y costos](docs/arquitectura.md)
- [Desarrollo local, pruebas, despliegue y estructura del repo](docs/desarrollo.md)
- [Plan técnico por fases](docs/plan.md)
- [Guion del video demo](docs/video-demo.md)
