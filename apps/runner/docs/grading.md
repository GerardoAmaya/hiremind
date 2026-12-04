# Runner · GRADE (F5)

Cómo califica el runner la entrega de un candidato (`purpose: 'GRADE'`). Contrato en
`packages/shared/src/grading.ts` (cabecera, sección "Runner (GRADE)"), `grading-signals.ts`
(`staticSignalsSchema`) y `challenge.ts` (`runnerRequestSchema`: `baseSha`, `referenceAppUrl`;
`runnerResultSchema`: `staticSignals`). La API decide el puntaje; el runner solo mide.

## Piezas

| Ruta | Qué es |
| --- | --- |
| `src/run.ts` | Orquestación. `checkPlan` valida los campos de GRADE. |
| `src/strategy.ts` → `grade` | `static-signals` (API, FULLSTACK) o `candidate-tests` (QA). |
| `src/workspace.ts` | Fetch del repo con historial (`COMMIT_FETCH_DEPTH` = 300) y de `baseSha`; `.git` se borra antes de montar nada. |
| `src/commits.ts` | Historial `baseSha..sha` leído con git en el host. |
| `src/secrets.ts` | Escaneo de secretos con reglas fijas (host, solo lectura). |
| `src/grade.ts` | tsc, ESLint y tests del candidato en contenedores. |
| `src/signals.ts` | Lectura de las salidas de las herramientas y validación final con el contrato. |
| `docker/signals/` | Imagen `hiremind-runner-signals`: ESLint 10 + typescript-eslint con config por defecto fija (`eslint.config.mjs`), `lint.mjs` y tsc 6 de respaldo. Se publica con el resto de `docker/` (`scripts/publish-runner-repo.mjs`). |

## Petición

```jsonc
{
  "purpose": "GRADE",
  "template": "API" | "FULLSTACK" | "QA",
  "workspace": { "kind": "repo", "fullName": "<org>/<repo>", "sha": "<SHA entregado>" },
  "baseSha": "<commit de la App con CHALLENGE.md>",   // opcional; acota el historial
  "hiddenTestsUrl": "...",                           // QA: llega pero se ignora
  "callbackUrl": "...",
  // solo QA (obligatorios):
  "referenceAppUrl": "<R2 firmada: encodeBundle(referenceApp)>",
  "variants": [{ "key": "BUG-1", "replacements": [...] }]  // una por falla
}
```

`checkPlan` rechaza (`error/internal`, sin tocar Docker): `baseSha` fuera de GRADE,
`referenceAppUrl` fuera de GRADE de QA, GRADE de QA sin repo o sin `referenceAppUrl`, variantes
fuera de VALIDATE_QA / GRADE de QA y claves repetidas. `referenceAppUrl` pasa el mismo control de
https que las demás URLs.

## Flujo API / FULLSTACK (`static-signals`)

1. **Workspace**: fetch superficial del SHA con profundidad 300 (token por `GIT_CONFIG_*`, sin
   hooks, symlinks ni fsmonitor). Si `baseSha` no vino en esa historia, se trae aparte con
   profundidad 1 (si falla, `commits` queda en `error`). Se lee el historial y se borra `.git`.
2. **Commits** (host, git con argumentos fijos): `rev-list --count baseSha..sha` para `total`; los
   últimos 100 (del más viejo al más nuevo) con fechas (`%aI`/`%cI`, respaldo epoch UTC),
   `--numstat` (archivos, líneas añadidas y borradas; binarios = archivo sin líneas) y, por commit
   y en llamadas separadas, el asunto (`%s`) y el cuerpo (`%b`, solo su largo). El mensaje es texto
   no confiable: nunca se interpola en comandos ni se parte con separadores propios; el asunto
   pierde caracteres de control y bidi, se le aplican las reglas de secretos y el redactor, y se
   recorta a 200. La razón de Conventional Commits y el largo de los mensajes los calcula la API
   con `subject` y `bodyLength` (el contrato es `.strict()`).
3. **Secretos** (host, solo lectura, antes de `npm ci`): reglas en `SECRET_RULES` (llave privada
   PEM/OpenSSH/PGP, AWS access key id y secret, tokens de GitHub clásicos y finos, y asignación
   genérica a `*key`, `*secret`, `*password`, `*passwd`, `*token` con valor de 12+ caracteres,
   entropía de Shannon >= 3.5 y sin pinta de ejemplo). Salta `node_modules`, `.git`, `dist`,
   `build`, `coverage`, lockfiles, binarios, symlinks y archivos de más de 512 KB. El resultado lleva
   **solo** `path`, `line` y `rule`. Los valores encontrados se agregan al redactor de la corrida:
   desde ahí cualquier mensaje de tsc, ESLint, tests o del log que los repita sale `[REDACTED]`
   (probado en `grade.docker.test.ts`: el literal aparece en un mensaje de tsc y no sale).
4. Tests ocultos, imágenes (`app`, la de tests y `signals`).
5. **Install**: `npm ci` (con red, sin scripts) y, a la vez, `npm audit --json
   --package-lock-only` en otro contenedor con red pero el workspace en solo lectura. Sin red o
   con el registro caído, `npmAudit` queda `error` (el contrato no admite null).
6. Build (FULLSTACK, sin red), app + tests ocultos como en VALIDATE_REFERENCE. Si esto falla
   (`start_failed`, `timeout`...), el error se guarda, se calculan igual las señales del paso 7 y
   luego se relanza: el resultado es `error` pero trae `staticSignals`.
7. **Señales en contenedores** (sin red, workspace `:ro`, `--user 1000:1000`, `--cap-drop ALL`,
   1 CPU, 1 GB, pids 256), `[tsc -> ESLint]` en paralelo con los tests del candidato:
   - **tsc**: `--noEmit -p <tsconfig> --pretty false` por cada `tsconfig.json` / `tsconfig.*.json`
     de la raíz (máx. 3, sin `tsconfig.build.json`); sin tsconfig, `skipped`. Usa el tsc del
     propio repo (`node_modules/typescript`, p. ej. TypeScript 7 en FULLSTACK) en la imagen de la
     app; si no lo instaló, el tsc 6 fijo de `docker/signals`. Diagnósticos repetidos entre
     proyectos cuentan una vez.
   - **ESLint** (`docker/signals/lint.mjs`): si el repo trae `eslint.config.{js,mjs,cjs}` y su
     propio `eslint`, se usa ese (`config: 'repo'`); si no, o si falla al cargarlo, la config fija
     de la imagen (`default`: recomendadas de ESLint y typescript-eslint, sin información de tipos).
     Las plantillas no traen config, así que hoy siempre es `default`.
   - **Tests del candidato**: solo si `scripts.test` usa vitest o jest (si no, `skipped`):
     `npm test -- --reporter=json --outputFile=/out/...` (vitest) o `--json --outputFile`
     (jest). Cobertura de líneas solo si el proveedor está instalado (`@vitest/coverage-v8` o
     `-istanbul`; jest la trae): `json-summary` -> `total.lines.pct`; si no, `null`. Tope 2 min.
   Ningún paso empieza con menos de 10 s antes del plazo común (`inicio + RUNNER_MAX_SECONDS - 30 s`);
   el que no alcanza queda `error`. Ninguna herramienta tumba la corrida.
8. `finalizeSignals` valida cada sección con `staticSignalsSchema` (una inválida se descarta y se
   anota en el log) y el resultado se firma como siempre.

## Flujo QA (`candidate-tests`)

1. Repo del candidato -> `<tmp>/candidate` (con historial, como arriba): commits y secretos. Su
   app es irrelevante y nunca se instala ni se ejecuta.
2. App = `templates/qa` + `referenceAppUrl` (nunca el repo). Variantes de una falla como en
   VALIDATE_QA (si viene `ALL_BUGS`, también corre; el contrato no lo pide).
3. `tests/` del repo se copia con `collectFilesInside` + `writeFilesInside`: sin symlinks ni
   `node_modules`, nombres en lista blanca (`resolveInside`), máx. 50 archivos, 256 KB por archivo,
   1 MB en total y 6 niveles. Lo descartado solo se cuenta en el log.
4. `npm ci` una sola vez (referencia). Los tests del candidato corren en la imagen fija
   `hiremind-runner-tests` (vitest 5.1.2, no el de su lockfile), montados en `/runner/tests:ro`,
   red `--internal`, contra la referencia y luego contra cada variante (tiempos de VALIDATE_QA).
5. `name` de cada test = `tests/<ruta> > <describe...> > <test>`; repetidos llevan ` (2)`, ` (3)`.
   `storyKey`/`criterionKey` salen del título si sigue `[HU-n][AC-m]`. Cero tests (no hay o no
   cargan) es un resultado válido (`completed`, `tests: []`); los archivos que no cargan se cuentan
   en el log.
6. Resultado: `tests` = sus tests contra la referencia (un `failed` = falso positivo);
   `variants[i].tests` = los mismos contra la falla (detectada si un test que pasó en la
   referencia falla ahí). `staticSignals` = `commits` y `secrets` (QA no puntúa `static`).

`BUGS.md` no viaja en el resultado (el contrato no tiene campo): la API lo lee del repo en el SHA
entregado, como el diff.

## Tiempos

Topes:

| Paso | Tope |
| --- | --- |
| `npm audit` (en paralelo con `npm ci`) | 90 s |
| tsc por proyecto (máx. 3) | 90 s |
| ESLint | 90 s |
| Tests del candidato (en paralelo con tsc + ESLint) | 2 min |
| Presupuesto mínimo para empezar un paso de señales | 10 s antes del plazo común |
| Variantes de QA | como VALIDATE_QA (20 s health, 60 s tests, reserva 30 s) |

Medido (`test:docker`, 2026-12-03, macOS arm64, Docker 29.5.3, imágenes ya construidas; la imagen
`signals` se construye en ~2-20 s según la caché de npm):

| Caso | install | referencia | señales (tsc + ESLint ‖ tests propios) | total |
| --- | --- | --- | --- | --- |
| GRADE API, referencia de sample-api como candidato | 3 s | 1 s | 4 s | 8 s |
| GRADE API, secreto plantado + error de TS | 3 s | 1 s | 4 s | 8 s |
| GRADE FULLSTACK con error de TS (build falla, señales igual) | 3 s | build 1 s | 2 s | 6 s |
| GRADE QA, qa-coupons (referencia + 5 variantes) | 3 s | 1 s | — (1.5 s por variante) | 12 s |
| GRADE QA con un falso positivo | 3 s | 1 s | — | 13 s |

Resultados: API 10/10 tests ocultos, tsc 0 errores, ESLint 0/0, tests propios 1 pasado (sin
cobertura: la plantilla no instala proveedor), secretos 0, npm audit 0, 1 commit. Secreto
plantado: hit `src/settings.ts:1 generic-secret-assignment`, `TS2322` en la línea 2 con el valor
`[REDACTED]`, asunto `chore: add key [REDACTED]`; el valor no aparece en el body firmado ni en el
log. QA: 9 tests (8 de la solución + el de ejemplo), las 5 fallas detectadas (1 test cada una),
0 falsos positivos; con `tests/wrong.test.ts` exactamente 1 falso positivo.

## Verificación local

```
pnpm --filter @hiremind/runner test          # reglas de secretos, parsers, commits con git real
pnpm --filter @hiremind/runner test:docker   # run.docker.test.ts + grade.docker.test.ts
```

`grade.docker.test.ts` sirve el repo del candidato desde un repo git local por `file://` con la
opción `gitRemote` de `RunOptions` (solo tests: habilita el protocolo file y no exige token; la CLI
nunca la usa).
