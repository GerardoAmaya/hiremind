# HireMind AI · Plan técnico

Dec 3, 2026 · @Gerardo Amaya

## Visión y alcance

HireMind AI es un SaaS multi-empresa que simula una entrevista técnica moderna completa: un reclutador crea la vacante, envía un link y la IA conduce las rondas con avatares 3D por voz, califica el reto de código y entrega un informe con veredicto y evidencia. Es un proyecto de portafolio pensado para verse y funcionar como producto real.

Flujo del candidato, con dos entrevistadores (cada uno con su avatar, voz y personalidad):

1. **Onboarding:** el candidato entra con magic link, acepta la grabación y prueba micrófono y conexión. La IA ya tiene su CV y la vacante.
2. **Ronda conductual** con la reclutadora de RRHH (unos 15 min por voz). Evalúa con método STAR, claridad, muletillas y tiempo de habla.
   - **Preguntas técnicas cortas:** la vacante define `technicalQuestions` (0 a 3, por defecto 2). Tras las preguntas conductuales, y dentro del mismo tiempo, la entrevistadora hace esa cantidad de preguntas conceptuales y de criterio, una a la vez, ancladas al CV y a la vacante y adaptadas a la categoría (QA: qué automatizar; Producto: priorizar con una restricción; Contabilidad: diferencia de conciliación; Auditoría: elegir la muestra; RRHH: scorecard justo). Nunca código por voz, como máximo una repregunta neutral, sin decir si la respuesta es correcta ni dar pistas. El evaluador devuelve una señal técnica aparte (STRONG, ADEQUATE, WEAK o NOT_ASSESSED) con citas textuales verificadas; no entra en el puntaje conductual. Con 0 la ronda es solo conductual.
3. **Reto técnico de 1 hora:** 3 HUs con dificultad escalonada y un repo privado. El candidato trabaja en su propio IDE y entrega con push.
4. **Revisión automática:** tests de aceptación ocultos en un sandbox y code review de la IA sobre el diff.
5. **Defensa** con el jefe técnico: 3 preguntas sobre el código del candidato, con el código resaltado en pantalla.
6. **Informe:** puntaje ponderado, veredicto (contratar, en duda o no contratar) y evidencia citada.

Modo empresa: organizaciones con roles OWNER y RECRUITER, vacantes configurables (rondas, pesos, idioma, avatares, plantilla del reto), comparación de candidatos y ajuste manual de notas con historial. Bilingüe español e inglés, avatar incluido.

## Decisiones clave

Todo corre con capas gratuitas; la capa de IA es intercambiable para poder pasar a Claude u otro proveedor sin tocar el resto.

| Tema | Decisión |
| --- | --- |
| Nombre | HireMind AI, repo `hiremind` |
| Alcance | Modo empresa (SaaS multi-organización) + modo candidato |
| Idiomas | Bilingüe español e inglés desde el inicio, avatar incluido |
| Stack | Next.js, NestJS, PostgreSQL, Prisma, Redis (BullMQ), TypeScript |
| Costos | Capas gratuitas; la API de Claude (token propio, de pago por uso) solo para tareas de texto de alto valor, con tope de gasto |
| Auth | Hecha a mano en NestJS: Argon2, JWT de acceso + refresh con rotación |
| Aislamiento | `organizationId` en cada tabla + filtro en Prisma + RLS en PostgreSQL |
| Voz | Gemini Live (voz a voz) como principal; cascada Groq Whisper + LLM + voz del navegador como respaldo |
| Avatares | Semi-realistas con Avaturn (GLB con blendshapes ARKit y visemas), sobre TalkingHead / Three.js |
| Grabación | Sí, en el servidor, Opus a Cloudflare R2, con consentimiento y retención configurable |
| Sandbox | GitHub Actions (una máquina desechable por ejecución) |
| Repos del reto | Organización de HireMind por defecto; opcional la organización de la empresa |
| Tipo de reto | El reclutador elige plantilla: API (NestJS) o fullstack (Next + Nest) |
| Review en el PR | Opcional por empresa |
| Pesos por defecto | Conductual 20%, tests 30%, code review 25%, defensa 25% |
| Feedback al candidato | Lo decide la empresa; por defecto, informe resumido sin veredicto |
| Dirección visual | Mission Control: oscuro por defecto, claro opcional |
| Convención de código | Código en inglés, comentarios en español |

## Arquitectura general

Monorepo con pnpm y Turborepo: tres apps, un runner y paquetes compartidos, todo desplegado en capas gratuitas.

```mermaid
flowchart LR
  subgraph Browser
    W[apps/web · Next.js<br/>panel, sala, avatar 3D]
  end
  subgraph Cloud Run
    A[apps/api · NestJS]
    V[apps/voice · WS gateway]
    Q[Workers BullMQ<br/>evaluar, generar retos, review]
  end
  subgraph Datos
    PG[(PostgreSQL · Neon)]
    R[(Redis · Upstash)]
    R2[(Cloudflare R2)]
  end
  subgraph Externos
    GL[Gemini Live]
    GQ[Groq / Kokoro]
    CL[Claude API]
    GH[GitHub App + Actions<br/>apps/runner]
  end
  W -->|HTTPS| A
  W <-->|WebSocket| V
  V --> GL
  V -.respaldo.-> GQ
  A --> PG
  A --> R
  R --> Q
  Q --> CL
  Q --> GH
  GH -->|webhooks| A
  A --> R2
  V --> R2
```

La voz va por su propio servicio porque mantiene conexiones largas y escala distinto; todo lo lento (evaluar, generar retos, revisar código) corre en colas para no bloquear la API.

- `apps/web`: Next.js. Panel de empresa, sala del candidato y avatar 3D. Vercel.
- `apps/api`: NestJS. Organizaciones, vacantes, entrevistas, informes y webhooks de GitHub. Cloud Run.
- `apps/voice`: gateway de voz con WebSockets (NestJS). Cloud Run, que soporta WebSockets.
- `apps/runner`: lanza los tests ocultos en GitHub Actions y recoge los resultados.
- `packages/ai`: proveedores intercambiables (LLM, voz a texto, texto a voz), prompts versionados y respuestas validadas con Zod.
- `packages/shared`: tipos y esquemas compartidos entre front y back.
- Datos: PostgreSQL (Neon), Redis y BullMQ (Upstash), archivos en Cloudflare R2 (CV, grabaciones, tests cifrados). Monitoreo con Sentry.

## Voz en tiempo real y avatar

Meta: menos de 1 segundo entre que el candidato termina de hablar y el avatar responde. La voz vive detrás de una interfaz `VoiceSession` con dos implementaciones (patrón Strategy).

**Implementación principal: Gemini Live.** Voz a voz nativa en una sola conexión, con detección de turnos, interrupciones (si el candidato habla, el avatar se calla), transcripción y uso de herramientas. Los modelos de audio nativo están en preview y disponibles en la capa gratuita de la Gemini Developer API; hay que revisar sus límites al implementar.

**Respaldo: cascada.** Detección de voz en el navegador, Groq Whisper (capa gratuita sin tarjeta), un LLM en streaming y Kokoro (TTS open source con español e inglés). Es la ruta para usar Claude más adelante.

> Decisión F7: la voz del respaldo es la del navegador (`speechSynthesis`, español e inglés en todos los sistemas, costo cero). Kokoro no cabe en la capa gratuita: en el navegador son unos 90 MB, su API solo trae voces en inglés y arrastra eSpeak-NG (GPL-3); en el servidor pide un servicio de 2 GB con arranques en frío de 10 a 30 s. Queda detrás de `TtsProvider` para cambiarlo después. El LLM del respaldo es un modelo de Groq de la capa gratuita (`GROQ_CHAT_MODEL`).

**Gateway `apps/voice`.** El navegador nunca habla directo con el proveedor:

- Protege la API key y el prompt del entrevistador (el candidato no puede manipularlo).
- Guarda la transcripción por segmentos (quién habla, texto, inicio y fin en ms, idioma).
- Graba ambos lados de la conversación en el servidor, comprime a Opus y sube a R2 con URLs firmadas.
- Registra latencias p50 y p95 por sesión.

**Entrevistador y evaluador separados.** El avatar solo conversa; al cerrar la ronda, un job asíncrono evalúa la transcripción completa con la rúbrica. Así no se suma latencia y se evita calificar en vivo.

**Avatar.**

- Modelos de Avaturn exportados en GLB con blendshapes ARKit y visemas, renderizados con TalkingHead sobre Three.js. Las caras base son retratos generados con IA (personas que no existen).
- Lip sync guiado por el audio (análisis de frecuencias a visemas), así que funciona igual en español e inglés. Opcional: módulo de lip sync en español para TalkingHead como contribución open source.
- Estados: reposo (parpadeo, respiración), escuchando (asiente), pensando (desvía la mirada), hablando.
- Dos personajes: Lucía (RRHH) y Jason (jefe técnico), con voz y personalidad distintas.
- Modelos comprimidos con carga diferida y versión 2D si no hay WebGL.

## Motor de retos

La IA genera las HUs y los tests; el repo sale de plantillas curadas. Ningún reto llega al candidato sin que sus tests se hayan validado contra una solución de referencia.

**Generación (un reto por vacante, aprobado por el reclutador).**

- Entrada: vacante, nivel, stack y plantilla elegida.
- Salida validada con Zod: contexto de negocio, 3 HUs con criterios Gherkin y el contrato público (rutas, códigos HTTP, forma de las respuestas).
- Dificultad escalonada: HU-1 sencilla, HU-2 media, HU-3 abierta, para separar niveles.
- Todos los candidatos de la misma vacante resuelven el mismo reto, así se comparan de forma justa.

**Tests ocultos que se validan solos.**

- Caja negra contra el contrato: peticiones HTTP a la API, o E2E con Playwright si el reto es fullstack. El candidato tiene libertad de diseño.
- Antes de publicar, el sistema genera una solución de referencia y comprueba en el sandbox que los tests pasan con ella y fallan con la plantilla vacía. Si no, regenera.
- Se guardan cifrados en R2; nunca existen en el repo del candidato.

**Flujo con la GitHub App.**

1. Crea un repo privado desde la plantilla e invita al candidato.
2. El tiempo arranca cuando el candidato presiona "Iniciar" en la plataforma.
3. Cada push llega por webhook; la hora válida es la de recepción del push, no la fecha del commit (que se puede falsificar).
4. Al vencer el tiempo, la App le quita la escritura al candidato.

**Sandbox (GitHub Actions).**

- Toma el último commit válido; instala dependencias con red desde el lockfile y ejecuta los tests sin red.
- Límites de CPU, memoria y tiempo, usuario no root, sistema de archivos de solo lectura.
- Los tests ocultos se copian solo al ejecutar. Cada resultado se mapea a su HU y criterio: completa, parcial o fallida.
- Los minutos gratuitos de Actions en repos privados son limitados: verificarlos al implementar.

**Repo base propio de la empresa (opcional).** Además de las plantillas de HireMind, una empresa puede usar su propio repo como base del reto.

- La empresa instala la GitHub App en su organización y le da acceso solo a ese repo.
- El repo incluye `hiremind.yml` con `runtime` (node22, python3.12, java21…), `install`, `start`, `port` y `health`. Runtimes iniciales: Node, Python y Java; el resto bajo demanda.
- La IA genera HUs y tests ocultos leyendo el repo; la validación es la misma: la referencia sobre su repo pasa todo y su repo tal cual falla.
- La empresa elige dónde viven los repos de los candidatos: en la organización de HireMind o en la suya (su código no sale de su GitHub).
- Topes de tamaño del repo y de tiempo de instalación; corre en el mismo sandbox aislado.
- El reto guarda su origen de plantilla (`templateSource`: `builtin` u `org_repo`) desde F4, para sumar esto sin migraciones de ruptura.

**Tipos de reto (motor extensible).** El motor no asume que todo reto es código. Cada reto tiene un `kind` y un calificador intercambiable detrás de una interfaz común (`prepare`, `deliver`, `grade`), así sumar un puesto nuevo es una plantilla más, no otra arquitectura.

| Tipo | Qué entrega el candidato | Cómo se califica | Puestos |
| --- | --- | --- | --- |
| `CODE` | Repo con la solución | Tests ocultos (este capítulo) | Backend, frontend, fullstack |
| `CASE` | Hallazgos o respuestas sobre un caso con errores sembrados | Clave de respuestas oculta, cifrada como los tests, más análisis con IA y evidencia | QA, auditoría, contaduría, analista de datos |
| `DELIVERABLE` | Documento de criterio (HUs, priorización, plan) | Rúbrica con IA que cita el texto del candidato (regla anti-alucinación) | Product owner, recursos humanos |

- La ronda conductual y la defensa por voz sobre lo entregado aplican a todos los tipos.
- Las categorías de puesto son plantillas (`RoleTemplate`): el reclutador elige "QA Senior", la IA genera el caso, la clave oculta y la rúbrica, y el reclutador revisa antes de publicar. Igual que con el código, nada se publica sin validar: la clave debe ser coherente con los errores sembrados.
- Auditoría (`CASE`), basado en el trabajo real de risk consulting e auditoría interna: narrativa de un proceso (P2P, O2C, R2R, inventarios o ITGC), su matriz de riesgos y controles (RCM) y un Excel de transacciones con desviaciones sembradas (factura sin orden de compra, pago duplicado, aprobación fuera de política, segregación de funciones rota). El candidato prueba diseño y efectividad operativa (TOD/TOE) sobre una muestra y redacta hallazgos con condición, criterio, causa, efecto y recomendación, calificando el riesgo. Las desviaciones se califican con clave oculta; la redacción con rúbrica de IA citando el texto. En la defensa por voz, el avatar actúa como dueño del control o CFO.
- Contaduría (`CASE`): conciliaciones, asientos de ajuste y notas bajo NIIF sobre datos con errores sembrados; misma mecánica de clave oculta más rúbrica. Auditoría y contaduría son categorías separadas (registrar y cerrar no es lo mismo que evaluar controles y evidencia), pero comparten el motor `CASE` y aparecen juntas en la familia "Finanzas y control" del selector.
- Recursos humanos (`DELIVERABLE` más role-play por voz): un caso de personas (solicitud de un gerente, perfiles en conflicto, datos de rotación y clima) donde el candidato entrega perfil del puesto, scorecard de entrevista con criterios observables y un plan de acción justificado. La defensa por voz es un role-play: el avatar hace de gerente o colaborador en una conversación difícil (feedback, negociación de oferta, caso disciplinario). Rúbrica con IA que cita el texto, más señales de sesgo y cumplimiento laboral.
- Mecánica de los `CASE` de finanzas (la prueba técnica es en Excel):
  1. El candidato descarga un `.xlsx` generado para su caso, con datos realistas y errores sembrados.
  2. Lo trabaja en su propio Excel (tablas dinámicas, BUSCARX, filtros).
  3. Entrega respuestas estructuradas en la plataforma (tabla de hallazgos o de asientos con ID de transacción, cuenta y monto), calificadas de forma determinista contra la clave oculta, con tolerancia en montos.
  4. Sube su Excel de trabajo como evidencia. El servidor lo lee sin ejecutar macros y extrae señales de método: fórmulas frente a valores pegados, trazabilidad, tablas dinámicas.
  5. La parte redactada (nota NIIF, hallazgos 5C) se califica con rúbrica de IA que cita el texto.
  6. La defensa por voz es con el avatar como CFO o dueño del control.
- Ejemplo de contaduría: conciliación bancaria de unas 300 líneas con 6 diferencias sembradas, asientos de ajuste (cuenta y monto), tabla de depreciación o provisiones y una nota NIIF.
- Ejemplo de auditoría: proceso P2P con RCM y unas 500 facturas; muestra justificada, prueba de controles, desviaciones sembradas y hallazgos calificados por riesgo.
- Power BI queda fuera: no se puede calificar en el servidor y Desktop solo corre en Windows. Si se abren plazas de analista de datos o BI, el entregable será modelo y medidas DAX como texto más capturas, calificados con rúbrica.
- Cada reto de ejemplo (fixture) trae una solución de candidato lista para subir, para probar el flujo completo de punta a punta sin gastar IA.
- Archivos de entrega: solo `.xlsx` (nunca `.xlsm`), PDF y DOCX, validados por tipo, tamaño y estructura del zip (anti zip bomb), leídos en el servidor sin ejecutar macros, guardados en R2 con URLs firmadas.

## Code review, defensa y veredicto

Cada puntaje y cada comentario de la IA cita su evidencia (archivo y línea, minuto del audio o test); sin evidencia no hay puntaje.

**Code review automático.**

1. Alcance: solo el diff entre la plantilla y el último commit válido. Se ignoran lockfiles y archivos generados.
2. Señales determinísticas primero: errores de TypeScript y ESLint, tests propios del candidato y cobertura, escaneo de secretos, `npm audit` e historial de commits (tamaño, mensajes, ritmo).
3. Revisión con IA por rúbrica: cumplimiento de HUs, arquitectura (controller, service, repository), validaciones y errores, seguridad (BOLA, inyección), legibilidad, tests y orden en git.
4. Regla anti-alucinación: el sistema verifica que la línea citada exista en el diff; si no, descarta el comentario.
5. Se muestra como un PR (visor de diff con comentarios en línea, severidad y sugerencia). Publicarlo en el PR de GitHub es opcional por empresa.

**Defensa con el jefe técnico.**

- Antes de la llamada, la IA arma un banco de unas 6 preguntas desde el review y elige 3: una de decisión, una de escenario y una de lo que falta. Cada una lleva su fragmento de código, los puntos clave esperados y repreguntas.
- Durante la llamada, pantalla dividida: avatar y editor (Monaco, solo lectura). El avatar usa una herramienta `show_code(file, lines)` para resaltar líneas en vivo.
- Reglas: máximo 2 repreguntas por pregunta, unos 12 minutos. Si el reto permitía IA, pregunta cómo la usó.
- Evaluación posterior con otro modelo: cobertura de puntos esperados, comprensión, comunicación técnica y coherencia con el código. Un "no sé" honesto puntúa mejor que inventar.

**Veredicto.**

- Puntaje ponderado con los pesos de la vacante (por defecto 20 / 30 / 25 / 25).
- Veredicto con justificación que enlaza la evidencia.
- El reclutador puede ajustar notas; cada ajuste queda registrado (quién, de cuánto a cuánto y por qué).

## Modelo de datos

Prisma sobre PostgreSQL. Toda tabla de una empresa lleva `organizationId`, con filtro automático en una extensión de Prisma y políticas RLS como segunda capa: aunque un endpoint tenga un bug, la base no devuelve datos de otra empresa.

| Grupo | Entidad | Campos clave |
| --- | --- | --- |
| Identidad | Organization | nombre, slug, días de retención, feedback al candidato, publicar en PR, instalación de GitHub App |
| Identidad | User | email, hash Argon2 (opcional si entra con Google), nombre, idioma, admin de plataforma |
| Identidad | OAuthIdentity | proveedor (GOOGLE), subject estable del proveedor, usuario |
| Identidad | Membership | usuario, organización, rol (OWNER, RECRUITER) |
| Identidad | RefreshToken | hash del token, familia (detección de reuso), expiración, revocado |
| Identidad | Invitation, AuditLog | invitaciones; quién hizo qué con antes y después |
| Vacantes | Job | título, descripción, categoría de puesto, nivel, stack, idioma, pesos, duración, IA permitida, plantilla |
| Vacantes | RoleTemplate | categoría (ENGINEERING, QA, PRODUCT, AUDIT, ACCOUNTING, HR), tipo de reto por defecto, rúbrica base (global) |
| Vacantes | Persona | GLB, voz, personalidad, idioma; global o propia de la empresa |
| Entrevista | Candidate | datos, CV en R2, perfil extraído por IA |
| Entrevista | Interview | vacante, candidato, hash del magic link, expiración, consentimiento, estado |
| Entrevista | Round | tipo (BEHAVIORAL, CHALLENGE, DEFENSE), estado, tiempos, puntaje, peso |
| Voz | VoiceSession | proveedor, latencia p50 y p95 |
| Voz | TranscriptSegment | quién habla, texto, inicio y fin en ms, idioma |
| Voz | Recording | clave en R2, duración, fecha de borrado |
| Reto | ChallengeTemplate | stack, repo base, versión (global) |
| Reto | Challenge, UserStory | uno por vacante, `kind` (CODE, CASE, DELIVERABLE); HUs con orden, criterios y dificultad |
| Reto | AnswerKey | clave cifrada en R2 para retos CASE, fecha de validación |
| Reto | HiddenTestSuite | suite cifrada en R2, solución de referencia, fecha de validación |
| Reto | CandidateRepo | repo, inicio, deadline, escritura revocada |
| Reto | PushEvent | SHA y hora de recepción (fuente anti-trampa) |
| Calificación | Submission, TestRun, TestResult | resultado ligado a HU y criterio |
| Calificación | StaticAnalysis | errores, lint, cobertura, secretos, auditoría, estadísticas de commits |
| Calificación | ReviewComment | archivo, línea, severidad, categoría, sugerencia, publicado en PR |
| Evaluación | DefenseQuestion | tipo, referencia al código, puntos esperados, preguntada |
| Evaluación | Evaluation | puntajes de rúbrica, evidencia, modelo, versión del prompt |
| Evaluación | KeyMoment | inicio, fin, etiqueta, positivo o negativo |
| Evaluación | Report, ScoreOverride | total, veredicto, justificación, resumen; ajustes con autor y motivo |
| Observabilidad | AiCall | propósito, proveedor, modelo, tokens, latencia |

Estados de Interview (máquina de estados): INVITED, CONSENTED, BEHAVIORAL, CHALLENGE, GRADING, DEFENSE, EVALUATING, COMPLETED, más EXPIRED y CANCELLED. Un job de retención borra grabaciones y transcripciones según la política de cada empresa.

## UI/UX y dirección visual

Dirección **Mission Control**: HireMind se siente como un centro de control para dev, no como un SaaS genérico de RRHH. Mockups de referencia en el canvas [HireMind AI · Mockups](https://claude.ai/artifact/7gsV6RvdcqMcZUsnnP41MS), página Rediseño v2.

| Token | Oscuro (por defecto) | Claro |
| --- | --- | --- |
| Fondo | `#0B0C0E` con cuadrícula `#15181D` cada 32 px | `#F3F4F6` con cuadrícula `#E4E6EB` |
| Paneles | `#121418`, bordes `#2A2F38` | `#FFFFFF`, bordes `#D5D8DE` |
| Texto | `#ECEDEE`, secundario `#B7BCC6`, tenue `#8A919E` | `#14161A`, `#3E4450`, `#5B6270` |
| Primario (ámbar) | `#FFB224` | rellenos `#FFB224`, texto `#9A6200` |
| Candidato (cian) | `#5CE1E6` | `#0A7C82` |
| Aprobado / fallido | `#3DDC97` / `#FF6B6B` | `#13804F` / `#C43030` |

- Tipografía IBM Plex: Sans Condensed para nombres grandes, Sans para el cuerpo y Mono para etiquetas, números y código.
- Detalles con carácter: esquinas tipo visor (HUD) en avatar y puntaje, barras segmentadas, etiquetas en mayúsculas monoespaciadas.
- El editor de código y la terminal son oscuros en ambos modos, con resaltado de sintaxis.
- Verde y rojo siempre acompañados de texto (PASS, FAIL, ✓, ✗); nunca el color solo.

Pantallas:

- **Empresa:** landing con modo demo, auth, dashboard, asistente de vacante en 4 pasos (datos, rondas y pesos, reto con validación de tests en vivo, avatares con voz de muestra), kanban de candidatos con comparador, invitar candidato, informe, configuración.
- **Candidato:** bienvenida con consentimiento y prueba de micrófono, sala conductual, reto (HUs, temporizador, pushes recibidos en vivo), calificando (progreso real), sala de defensa, cierre con informe resumido si la empresa lo permite.
- **Informe:** nombre y resumen de una línea, módulo de puntaje, franja de 4 rondas y una pestaña activa a la vez (reto, conductual con audio y transcripción sincronizada, defensa, competencias).
- Subtítulos siempre activos, navegación con teclado, i18n con next-intl. La ronda conductual funciona en celular; reto y defensa piden computadora.

## Cuotas y costos

La app funciona sin pagar nada: cada proveedor tiene un límite propio en la app y un plan B cuando se agota. La API de Claude es la única de pago por uso, así que va con doble tope.

| Proveedor | Uso | Protección |
| --- | --- | --- |
| Gemini Live (gratis, preview) | Voz de las rondas conductual y defensa | Minutos de voz por día y por empresa; al llegar al límite, aviso claro y la entrevista se reprograma |
| Groq (gratis) | Respaldo de voz a texto y LLM | Ante un 429, reintento con espera y luego aviso |
| Claude API (token propio) | Code review, generación de HUs y tests, evaluaciones | Tope mensual en la consola de Anthropic + tope en la app; modelos pequeños para tareas simples; prompt caching |
| GitHub Actions (minutos gratis) | Sandbox de tests | Una ejecución por entrega, timeout corto, caché de dependencias |
| Neon, Upstash, R2 (gratis) | Datos, colas y archivos | Retención automática, audio en Opus, limpieza de datos viejos |
| Vercel, Cloud Run (gratis) | Despliegue | Cloud Run con mínimo 0 instancias (escala a cero) |

Reglas dentro de la app:

- **Cuotas por empresa** (entrevistas por día) y **por IP** en el demo público.
- **Cortacircuitos:** si un proveedor responde 429 o se agota su cuota, la app pasa al respaldo o muestra un mensaje claro; nunca falla en silencio.
- **Contador de consumo:** cada llamada queda en AiCall (tokens y costo estimado); al 80% de un tope llega una alerta y al 100% se corta.
- **Caché:** el reto se genera una vez por vacante y las evaluaciones no se repiten.
- **Demo sin gasto:** el recorrido de la landing usa una entrevista de ejemplo pregrabada; solo una ronda corta es en vivo, con límite por visitante.
- La API key de Claude vive solo en el `.env` del backend, nunca en el frontend.

## Ambientes y despliegue

Dos ambientes, local y producción (rama `main`), con despliegue automático desde GitHub Actions; se monta en F0. Sin staging, el CI y la forma de migrar son los que protegen producción.

- **Local:** Docker Compose con PostgreSQL y Redis, `.env` propio.
- **Producción:** cada merge a `main` despliega web en Vercel, api y voice en Cloud Run, y corre `prisma migrate deploy` antes de cambiar el tráfico.
- **Nada llega a `main` sin CI en verde** (lint, typecheck, tests, auditoría de dependencias).
- **Migraciones compatibles hacia atrás:** primero se agrega (columna nueva, opcional), después se migra el código y al final se borra lo viejo, para que un despliegue a medias no rompa la app.
- **Rollback rápido:** volver a la revisión anterior en Cloud Run y en Vercel.
- Variables de entorno en Vercel y en Secret Manager de GCP; ninguna en el repo.

## Privacidad del candidato

Se graba la voz y se guarda el CV, así que la privacidad se diseña desde F3 y se cierra en F7.

- **Consentimiento explícito** antes de grabar, con un texto claro de qué se guarda, para qué y por cuánto tiempo.
- **"Borrar mis datos":** desde su link, el candidato pide borrar grabaciones, transcripciones y CV; queda registrado en AuditLog.
- **Retención por empresa** con borrado automático; audios y CV solo con URLs firmadas que expiran.
- **Mínimo necesario:** no se guarda nada que el informe no use; nada de datos personales en logs.
- Página pública "Qué datos guardamos", enlazada desde la bienvenida del candidato.

## Fases de implementación

Nueve fases en orden; cada una termina en algo demostrable y con tests. Lo más riesgoso (la voz) se prueba en F0, antes de construir encima.

1. **F0 · Fundaciones y prueba de voz.** Monorepo pnpm + Turborepo, TypeScript estricto, ESLint, Prettier, Docker Compose (PostgreSQL, Redis), CI en GitHub Actions (lint, typecheck, tests), variables de entorno validadas con Zod, tokens de Mission Control en Tailwind y shadcn, `CLAUDE.md`. Prueba de concepto: Gemini Live con un avatar de Avaturn hablando.
   - Listo cuando: el CI pasa y la latencia medida de la prueba de voz está en torno a 1 s o menos. Si no, se ajusta la arquitectura de voz aquí.
2. **F1 · Identidad y multi-empresa.** Esquema base en Prisma, auth a mano (Argon2, JWT, rotación de refresh con detección de reuso), RBAC, filtro por organización y RLS, login, registro e invitaciones.
   - Listo cuando: los tests de aislamiento prueban que la empresa A nunca lee ni escribe datos de la B.
3. **F2 · Vacantes y candidatos.** Asistente de vacante, personas, candidatos con CV en R2 y perfil extraído por IA, `packages/ai` con proveedores intercambiables y registro AiCall, máquina de estados de Interview, magic link y correos.
   - Listo cuando: un reclutador crea una vacante e invita a un candidato que entra por magic link.
   - **F2.5 · Entrada con Google.** OpenID Connect con Google (código + PKCE, `state` y `nonce` en cookie firmada de 10 min, id_token verificado contra las JWKS de Google, solo correos verificados). Vincula por `sub`; si el correo ya existe y está verificado, vincula la cuenta; si es nuevo, pide nombre de la empresa antes de crearla. Aceptar invitaciones también con Google. La contraseña sigue disponible.
     - Listo cuando: un reclutador entra con Google en producción y los tests cubren state/nonce inválidos, correo sin verificar y vinculación.
4. **F3 · Ronda conductual.** Gateway de voz, consentimiento, prueba de micrófono, avatar con lip sync y subtítulos, transcripción, grabación en servidor, métricas de latencia y evaluador STAR asíncrono con Cloud Tasks (BullMQ no encaja con Cloud Run escalando a cero ni con la cuota de Upstash).
   - Listo cuando: una ronda completa queda grabada, transcrita y evaluada.
5. **F4 · Motor de retos.** Plantillas API y fullstack, generación de HUs y contrato, tests ocultos validados con la solución de referencia en GitHub Actions, GitHub App (repo privado, invitación, temporizador, webhook de push, quitar escritura).
   - El motor se diseña con `kind` y calificador intercambiable desde el inicio, aunque F4 solo implementa `CODE`.
   - Listo cuando: un reto generado pasa la validación y un candidato puede trabajarlo y entregar.
   - **F4.5 · Puestos más allá del código.** `RoleTemplate` y categoría de puesto en la vacante. Primero QA (app con fallas sembradas; sus tests se califican por cuántas fallas detectan, reutilizando el runner) y product owner (`DELIVERABLE`: HUs con criterios y priorización justificada, defendidas por voz ante un stakeholder). Después auditoría y contaduría (`CASE`: Excel con irregularidades sembradas y clave oculta) y recursos humanos (caso escrito más role-play por voz).
     - Listo cuando: una vacante de QA y una de product owner completan el flujo de punta a punta con su reto y su calificación.
   - **F4.6 · Repo base propio.** Conectar el repo de la empresa con la GitHub App, `hiremind.yml`, imágenes del runner para Node, Python y Java, generación de HUs y tests sobre ese repo y elección de dónde viven los repos de los candidatos.
     - Listo cuando: una empresa conecta su repo, publica un reto validado sobre él y un candidato lo resuelve.
6. **F5 · Calificación.** Ejecución de tests sobre la entrega, resultados por criterio, análisis estático, code review con IA y regla anti-alucinación, publicación opcional en el PR.
   - Listo cuando: una entrega produce resultados de tests y comentarios verificados.
7. **F6 · Defensa.** Banco de preguntas, sala con avatar y editor Monaco, herramienta para resaltar líneas en vivo, evaluación posterior.
   - Listo cuando: el avatar pregunta sobre el código real y resalta las líneas mientras habla.
8. **F7 · Informe y cierre.** Puntaje ponderado, veredicto, ajustes manuales con historial, informe resumido al candidato, exportar PDF, job de retención, cascada de voz de respaldo, i18n completo.
   - Listo cuando: el flujo completo, de la invitación al informe, funciona en español e inglés.
9. **F8 · Pulido de portafolio.** Landing con modo demo (empresa precargada con datos de ejemplo), Sentry, panel de super admin de la plataforma en `/admin` (empresas, uso y gasto de IA por empresa, cuotas, suspender empresa, bitácora; rol `isPlatformAdmin` asignado solo por script, rol de base de datos propio con políticas explícitas en vez de saltarse RLS, todo en AuditLog y sin suplantar usuarios) con latencias y costo de IA, tests E2E con Playwright, hardening de seguridad (rate limiting, headers, pasada de pentest), README con diagrama de arquitectura, video demo y despliegue.
   - Listo cuando: cualquier persona prueba el demo en 2 minutos desde la landing.

## Convenciones para Claude Code

Este documento va en `/docs/plan.md` del repo y `CLAUDE.md` resume las reglas que Claude Code debe seguir en cada sesión.

**Repositorio y cuenta.** El repo es `https://github.com/GerardoAmaya/hiremind.git`; Claude Code lo clona si no existe. Todo commit y push va con la cuenta personal `GerardoAmaya`, porque en la máquina también está la cuenta del trabajo: antes del primer commit de cada sesión corre `ghuse personal`, verifica con `gh auth status` y confirma que el `user.name` y `user.email` locales del repo son los personales (GerardoAmaya, gerardoamayasv2000@gmail.com). Si la cuenta no es `GerardoAmaya`, no hace commit ni push.

- **Idioma:** código en inglés (nombres, rutas, commits); comentarios en español.
- **Una fase por rama** y un PR por funcionalidad, con CI en verde antes de fusionar.
- **Tests primero en lo crítico:** aislamiento entre empresas, tests ocultos y su validación, deadline anti-trampa, rotación de refresh tokens.
- **Prompts versionados** en `packages/ai/prompts`, nunca sueltos en el código; cada evaluación guarda la versión de prompt que usó.
- **Respuestas de IA validadas con Zod**; una respuesta inválida se reintenta o falla de forma controlada, nunca se guarda a medias.
- **Secretos solo en variables de entorno** validadas al arrancar; nada de llaves en el repo.
- **Sin dependencias de pago:** cualquier servicio nuevo debe tener capa gratuita y quedar detrás de una interfaz intercambiable. La única excepción es la API de Claude, siempre con tope de gasto.
- **Tokens de diseño centralizados** (Tailwind + shadcn) con los valores de Mission Control; ningún color suelto en componentes.

**Permisos (proyecto personal).** Claude Code tiene control total del repo, sin pedir confirmación:

- Crear, editar y borrar cualquier archivo, incluidos `.env` y `.env.example`.
- Ejecutar comandos de terminal: instalar dependencias, migraciones de Prisma, Docker, tests, scripts y comandos de git.
- Hacer commits y abrir PRs en las ramas de trabajo.

Dos límites que se mantienen: `.env` va en `.gitignore` y nunca se sube (`.env.example` lleva solo nombres y valores de ejemplo), y ningún comando toca archivos fuera de la carpeta del proyecto. `CLAUDE.md` describe estas reglas, pero el permiso real se activa en la configuración de permisos de Claude Code.

**Seguridad: OWASP siempre.** Todo el código cumple el OWASP Top 10 y el OWASP API Security Top 10 desde la primera línea; no se deja "para después".

- **Autorización por objeto (BOLA):** cada endpoint verifica que el recurso pertenece a la organización y al rol del usuario, con un test que lo prueba.
- **Validación de toda entrada** con Zod o class-validator (body, query, params, headers, webhooks, respuestas de IA), en lista blanca.
- **Sin inyección:** solo consultas parametrizadas de Prisma; prohibido `$queryRawUnsafe` y concatenar SQL o comandos de shell.
- **Auth y sesiones:** Argon2, tokens cortos, refresh rotado, cookies `httpOnly`, `Secure` y `SameSite`, bloqueo tras intentos fallidos.
- **Headers y CORS:** Helmet, CSP estricta, CORS solo para los orígenes propios.
- **Rate limiting** en login, magic link, endpoints de IA y webhooks; firma verificada en cada webhook de GitHub.
- **SSRF y archivos:** sin fetch a URLs que mande el usuario; CV validado por tipo y tamaño, servido con URLs firmadas.
- **Datos sensibles:** nada de secretos ni datos personales en logs; errores sin stack trace hacia el cliente.
- **Dependencias:** `npm audit` y Dependabot en el CI; un hallazgo alto bloquea el merge.
- **Cada PR** pasa un checklist OWASP; en F8 se corre una batería de tests de seguridad (puede usarse la skill de tests de seguridad GOES, que cubre OWASP Top 10 y API Top 10).

**Libertad de diseño.** Claude Code puede modificar y ampliar el diseño para implementar componentes modernos, con un objetivo: que la app sorprenda en lo visual y no parezca una app genérica hecha con IA. Mission Control (paleta, tipografía IBM Plex, cuadrícula, ámbar como acento) es la base; todo lo demás se puede mejorar.

- **Evitar el look de IA:** nada de degradados morados, glassmorphism por todos lados, tarjetas idénticas en rejilla, emojis como íconos ni plantillas de shadcn sin personalizar.
- **Movimiento con propósito** (Motion): transiciones entre etapas, barras segmentadas que se llenan, números que cuentan al aparecer, el avatar cambiando de estado con suavidad.
- **Detalles de producto real:** paleta de comandos (Cmd+K), atajos de teclado, skeletons con la forma del contenido, toasts, View Transitions entre pantallas.
- **Momentos dev:** la pantalla de calificación escribe la salida de los tests como una terminal en vivo; el editor de la defensa sigue al avatar línea por línea.
- **Sin sacrificar lo básico:** contraste AA, navegación con teclado, `prefers-reduced-motion` respetado y buen rendimiento (Lighthouse 90 o más).
- Cualquier componente o token nuevo se agrega al sistema de diseño centralizado, nunca como estilo suelto.
