# Runner · plantilla QA (F4.5)

Cómo se valida un reto `template: 'QA'` (contrato en `packages/shared/src/roles.ts`, sección QA, y
`packages/shared/src/challenge.ts`: `VALIDATE_QA`, `bugReplacementSchema`, `runnerVariantSchema`).
El candidato recibe una app con fallas sembradas y escribe tests de caja negra que las encuentren;
el runner comprueba que el reto generado por la IA sea válido antes de publicarlo.

## Piezas

| Ruta | Qué es |
| --- | --- |
| `templates/qa/` | Repo inicial del candidato: la misma app Fastify + TS + tsx que `templates/api` (`buildApp()`, `GET /health`, `PORT` en `0.0.0.0`), más un arnés vitest listo (`vitest.config.ts`, `tests/support/api.ts`, `tests/health.test.ts`) y `BUGS.md`. Proyecto npm independiente, fuera del workspace pnpm (`pnpm-workspace.yaml` solo toma `apps/*`), con `package-lock.json` (mismas versiones que `templates/api`). Se publica como `hiremind-challenges/template-qa` (`scripts/publish-templates.mjs`). |
| `src/strategy.ts` → `QA_STRATEGY` | Imagen y reporte de tests de API (vitest), `purposes: ['VALIDATE_QA', 'GRADE']`, `grade: 'candidate-tests'`, topes de variantes. |
| `src/variants.ts` | Aplicación de reemplazos exactos, copia del workspace por variante y mapeo del resultado. |
| `fixtures/sample-qa/` | Reto de muestra "Checkout coupon service": `challenge.json`, `reference/src/**`, `bugs.json` (5 fallas), `reference-tests/*.test.ts` (18 tests). `loadSampleQaChallenge()` lo valida con `generatedQaChallengeSchema` y comprueba cada `find`. |

En el repo del candidato la API escribe `CHALLENGE.md` (HUs + contrato) y la app con TODAS las
fallas aplicadas (la referencia + los reemplazos de `ALL_BUGS`). Nunca ve la referencia, la lista de
fallas ni los tests de referencia.

## VALIDATE_QA: flujo

Petición (`runnerRequestSchema`, validada con `.strict()`):

```jsonc
{
  "runId": "<uuid>",
  "challengeId": "<uuid>",            // AAD del cifrado de los tests
  "purpose": "VALIDATE_QA",
  "template": "QA",
  "workspace": { "kind": "bundle", "url": "<R2 firmada>" },  // encodeBundle(referenceApp)
  "hiddenTestsUrl": "<R2 firmada>",   // encryptHiddenTests(referenceTests, key, challengeId)
  "callbackUrl": "https://<api>/internal/v1/runner/runs/<runId>/result",
  "variants": [                       // máx. 10; claves únicas
    { "key": "BUG-1", "replacements": [{ "path": "src/pricing.ts", "find": "...", "replace": "..." }] },
    { "key": "ALL_BUGS", "replacements": [/* todos los reemplazos de todas las fallas */] }
  ]
}
```

Resultado (`runnerResultSchema`, firmado con `RUNNER_SHARED_SECRET` como siempre):

```jsonc
{
  "runId": "<uuid>",
  "outcome": "completed",            // o "error" si falló la referencia (install, arranque, tiempo)
  "tests": [/* tests de referencia contra la app correcta */],
  "durationMs": 24000,
  "logTail": "...",
  "variants": [                      // solo VALIDATE_QA y solo si la referencia corrió
    { "key": "BUG-1", "outcome": "completed", "tests": [/* mismos tests contra la variante */] },
    { "key": "BUG-9", "outcome": "error", "errorCode": "internal", "tests": [] }
  ]
}
```

Pasos (`src/run.ts`):

1. `checkPlan`: la plantilla debe aceptar el propósito (`QA` solo `VALIDATE_QA`; `PRODUCT` no tiene
   estrategia), `variants` solo con `VALIDATE_QA`, workspace `bundle` y claves únicas. Si no,
   `error/internal` sin tocar Docker.
2. Workspace = `templates/qa` + paquete (app de referencia), como en API.
3. Variantes, antes de instalar: por cada una, copia del workspace en `<tmp>/variants/<i>` (sin
   `node_modules`, con `copyTemplate`) y reemplazos aplicados. Reglas:
   - Cada `find` aparece **exactamente una vez** en el archivo original (antes de los demás).
   - Dos reemplazos del mismo archivo no se solapan (rangos de `find` sin caracteres en común).
   - La ruta pasa por `resolveInside` (sin `..`, absolutas ni caracteres raros), no puede ser un
     symlink ni un directorio, y su directorio real debe quedar dentro del workspace.
   - Todo se valida antes de escribir: la variante se aplica entera o no se aplica.
   Si algo falla, esa variante queda `error/internal` (motivo en el log, p. ej.
   `find_not_found: src/pricing.ts`; nunca el contenido) y no se ejecuta. Las demás siguen.
4. Tests de referencia descifrados a un directorio propio (acepta `reference-tests/x.test.ts`).
5. `npm ci` **una sola vez** (con red, sin scripts), en el workspace de la referencia.
6. Red `--internal`, app de referencia + tests ocultos (imagen `hiremind-runner-tests`, mismos
   flags que API: solo lectura, `--cap-drop ALL`, `no-new-privileges`, 1 CPU, 1 GB, pids 256).
   Su fallo (start_failed, timeout, tests_unreadable) es el error de toda la corrida.
7. Se borra el contenedor de la referencia (el alias `challenge-app` debe resolver a una sola app)
   y, en serie, por cada variante: contenedor nuevo con la copia en `/app:ro` y el `node_modules`
   de la instalación única montado encima en `/app/node_modules:ro` (la copia trae un
   `node_modules/` vacío como punto de montaje), health check, mismos tests ocultos, reporte en
   `out/v<i>`. El fallo de una variante solo marca esa variante; sus contenedores se borran al
   terminarla. Su salida (vitest, logs de la app) solo va al log si algo falló.
8. Resumen en el log: `BUG-1: 1/18 tests failed`, `BUG-9: error (internal): find_not_found: ...`.
9. `finally`: borra todos los contenedores (también los de variantes), la red y los temporales.
   Redacción y callback firmado sin cambios.

Qué decide la API con el resultado (no el runner): la referencia pasa todo; cada `BUG-n` tiene al
menos un test que falla (`detectedByReference`); `ALL_BUGS` queda `completed` (la app con todas
las fallas arranca y responde `/health`).

### Tiempos

Topes (`QA_STRATEGY` y `run.ts`), dentro de `RUNNER_MAX_SECONDS` (600 s):

| Tramo | Tope |
| --- | --- |
| `npm ci` | 4 min (común) |
| Health de la referencia | 60 s (común) |
| Tests de la referencia | 2 min (API usa 4) |
| Health por variante | 20 s |
| Tests por variante | 60 s, y nunca más allá del plazo común |
| Reserva final (limpieza + callback) | 30 s: ninguna variante empieza dentro de ella |
| Presupuesto mínimo para intentar una variante | 15 s; si no queda, la variante es `error/timeout` sin arrancar |

El plazo común es `inicio + RUNNER_MAX_SECONDS - 30 s`. Con el tope global intacto, una variante
lenta no se lleva la corrida: se corta, queda `timeout` y las siguientes se marcan `timeout` si ya
no hay presupuesto. `testTimeout` de la imagen es 15 s por test: una falla que cuelga muchas
peticiones puede agotar los 60 s y quedar `timeout` (la API no debería contarla como detectada).

Medido (`test:docker`, 2026-12-03, macOS arm64, Docker 29.5.3, imágenes ya construidas):

| Caso | install | referencia (arranque + tests) | por variante | total |
| --- | --- | --- | --- | --- |
| sample-qa: referencia + 5 fallas + ALL_BUGS + 1 variante inválida | 13 s | 2 s | 1.5-2 s | 25 s |

Resultado: referencia 18/18 pasan; BUG-1 1 fallo, BUG-2 6, BUG-3 1, BUG-4 1, BUG-5 1; ALL_BUGS
arranca (8/18 fallan); la variante con un `find` inexistente queda `error/internal`.
Peor caso realista con 8 fallas + ALL_BUGS: unos 30-40 s. El techo teórico (10 variantes que se
cuelgan) queda acotado por el plazo común.

Tamaño de la petición: `REQUEST_MAX_BYTES` es 16 KiB (la petición viaja como input de
`workflow_dispatch`). La de la muestra mide ~2.8 KB (5 fallas + ALL_BUGS duplica los reemplazos).
La API debe mantener los reemplazos cortos (una o dos líneas por `find`); con 8 fallas de 4
reemplazos de varias líneas se puede pasar del tope y la petición sería rechazada (exit 2).

## Reglas para el prompt de generación (QA)

El prompt de `generate-challenge` (`packages/ai/prompts`) debe exigir esto cuando
`Job.template === 'QA'`; `fixtures/sample-qa/` las cumple y sirve de ejemplo few-shot.
`fixture.test.ts` comprueba las mecánicas en la muestra.

App de referencia (`referenceApp`)
- Solo archivos bajo `src/`; se superponen a `templates/qa`. Mantener `src/server.ts` y
  `src/routes/health.ts` de la plantilla (o reescribirlos con el mismo contrato de arranque).
- Fastify, sin dependencias nuevas (no hay `npm install` del lado del reto), datos en memoria.
- Código claro, con una función o línea concreta por regla de negocio: las fallas se siembran
  reemplazando texto exacto y eso solo es posible si cada regla vive en un lugar reconocible.

Fallas (`bugs`, entre `QA_MIN_BUGS` y `QA_MAX_BUGS`)
- Cada una es mínima y realista: límite con off-by-one (`>=` → `>`), código de estado equivocado,
  validación ausente, comparación sensible a mayúsculas, redondeo (`round` → `floor`), campo mal
  calculado. Nada que rompa el arranque ni que cuelgue peticiones.
- `replacements`: 1 a 4 por falla; cada `find` aparece **exactamente una vez** en su archivo de la
  referencia (incluir contexto suficiente: la línea completa), con espacios y saltos de línea
  exactos; `replace` cambia lo mínimo.
- Ninguna falla toca el mismo texto que otra (rangos sin solapamiento): `ALL_BUGS` las aplica
  todas juntas y la app resultante debe arrancar.
- `storyKey`/`criterionKey` apuntan a un criterio que existe y que la falla incumple.
- Las fallas se manifiestan por HTTP según el contrato publicado (el candidato solo ve
  `CHALLENGE.md` y la app).

Tests de referencia (`referenceTests`, vitest)
- Archivos `*.test.ts` (máximo 6), en la raíz o bajo `reference-tests/`. Solo `vitest` y `fetch`;
  nada de `fs`, `child_process`, otros paquetes ni código de la app.
- Base URL solo desde `process.env.CHALLENGE_BASE_URL` (sin respaldo); nunca escribir host, puerto
  ni `http(s)://`. No hay internet (red `--internal`).
- Nombres `[HU-n][AC-m] descripción` (`HIDDEN_TEST_NAME_PATTERN`) en `it()`/`test()`, al menos un
  test por criterio de cada HU.
- Un servidor para toda la corrida y archivos en serie: cada test crea sus propios datos con
  valores únicos (`Date.now()` + aleatorio) y no asume listas vacías ni conteos absolutos.
- Deben pasar todos contra la referencia y, **por cada falla aplicada sola, al menos uno debe
  fallar**, idealmente uno del criterio de la falla. Para eso, comprobar valores exactos (el
  importe con el redondeo, el estado HTTP, el límite justo) y no solo "es un número".
- Rápidos: sin esperas por tiempo fijo. Con una falla, el test debe fallar por aserción, no por
  timeout.

## F5 · GRADE de QA

Implementado: ver `docs/grading.md` (flujo QA). Corren los tests DEL CANDIDATO (`tests/` de su
repo, copiados con comprobaciones de rutas, con el vitest fijo de la imagen de tests y no el de su
lockfile) contra la app de referencia (`referenceAppUrl`; los que fallan ahí son falsos positivos)
y contra cada variante de una sola falla (detectada si un test que pasó en la referencia falla en
la variante). Se reutilizan `prepareVariant`, `runVariants` y `startAndTest`; solo cambia lo que se
monta en el contenedor de tests y el nombre de cada test (`tests/<ruta> > <describe> > <test>`).

## Verificación local

```
pnpm --filter @hiremind/runner test          # reemplazos, plan, fixture (sin Docker)
pnpm --filter @hiremind/runner test:docker   # incluye el caso QA de punta a punta
```

Probar la plantilla a mano: `cd apps/runner/templates/qa && npm ci && npm start` y, en otra
terminal, `npm test`.
