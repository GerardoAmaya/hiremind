# Runner · plantilla FULLSTACK

Cómo se construye, arranca y califica un reto `template: 'FULLSTACK'` (ver
`packages/shared/src/challenge.ts`). Los tests ocultos son E2E de caja negra con Playwright:
manejan la UI con un Chromium real y llaman al contrato HTTP, nunca importan código del candidato.

## Piezas

| Ruta | Qué es |
| --- | --- |
| `templates/fullstack/` | Repo inicial del candidato (proyecto npm independiente, fuera del workspace pnpm, con `package-lock.json`). |
| `docker/playwright/` | Imagen de tests ocultos: `Dockerfile`, `playwright.config.ts`, `package.json` + lockfile con `@playwright/test` fijado. |
| `fixtures/sample-fullstack/` | Reto de ejemplo "Team reading list": `challenge.json`, `hidden-tests/`, `reference/`, `verify.sh`, `summarize.mjs`. |

## Stack de la plantilla y por qué

Node 22 + TypeScript, **Fastify** (API) y **React + Vite** (UI) en **un solo proceso**:
Vite compila la UI a archivos estáticos (`dist/web`) y Fastify los sirve junto con `/api/*` y
`/health`.

- El plan menciona "Next + Nest" para fullstack. Para el reto se eligió algo más liviano a
  propósito: un solo proceso y un solo puerto simplifican el sandbox (un contenedor, un health
  check, sin proxy ni SSR), `npm ci` baja ~96 paquetes en segundos, y el build tarda menos de
  10 s, lo que importa con el tope de `RUNNER_MAX_SECONDS` y una hora de reto. El candidato
  puede cambiar lo que quiera mientras respete el contrato de arranque.
- Fastify en vez de Express: tipado nativo, rápido, `bodyLimit` y 404 JSON fáciles.
- Sin CDN ni fuentes externas: la app funciona sin red (los tests corren en red `--internal`).
- Dependencias exactas (sin `^`): `fastify`, `@fastify/static`, `react`, `react-dom`; en dev
  `vite`, `@vitejs/plugin-react`, `typescript`, tipos. El lockfile trae los binarios nativos
  opcionales de todas las plataformas (rolldown, lightningcss, typescript), así `npm ci` funciona
  igual en macOS y en Linux arm64/x64.
- El código y los comentarios de la plantilla están en inglés porque el repo es del candidato
  (internacional); los archivos internos del runner siguen la convención del proyecto.

### Contrato de arranque (lo que el runner asume)

| Paso | Comando | Red | Notas |
| --- | --- | --- | --- |
| Instalar | `npm ci --no-audit --no-fund --ignore-scripts` | sí | Sin scripts de ciclo de vida: un `postinstall` del candidato no corre. |
| Compilar | `npm run build` | no | typecheck + `vite build` + `tsc`; escribe `dist/` y `dist/.build-stamp`. |
| Arrancar | `npm start` | no (red `--internal`) | `scripts/start.mjs` compila solo si falta `dist/` o algo en `src/` es más nuevo que el stamp; luego carga `dist/server/index.js`. Con el build hecho no escribe nada, así que corre con el workspace en solo lectura. |
| Listo | `GET /health` → `200 {"status":"ok"}` | | Escucha en `process.env.PORT ?? 3000`, en `0.0.0.0`. |

Rutas: `/api/*` (404 JSON si no existe), `/health`, y cualquier otro `GET` cae al `index.html`
de la SPA. Cabeceras básicas (`nosniff`, CSP `default-src 'self'`, `frame-ancestors 'none'`).

### Selectores para los tests ocultos (contrato con el generador de tests)

1. Primero roles y nombres accesibles: `getByRole('button', { name })`, `getByLabel(text, { exact: true })`,
   `getByRole('list', { name })`, `getByRole('checkbox', { name })`.
2. Después `data-testid`, solo para lo que no tiene rol ni nombre (contadores, badges). En
   kebab-case (`book-status`, `stats-total`); los elementos repetidos comparten id y se
   distinguen por texto.
3. Todo texto visible, etiqueta o test id que use un test debe aparecer literal en las HUs o el
   contrato (lo que el candidato ve en `CHALLENGE.md`).

Reglas para escribir tests ocultos FULLSTACK (para el prompt de generación):

- Cada `test()` en el nivel superior del archivo (sin `describe`), con título
  `[HU-n][AC-m] descripción` (`HIDDEN_TEST_NAME_PATTERN`).
- El servidor es uno solo para toda la corrida y los tests corren en serie: cada test crea sus
  propios datos con nombres únicos y no asume una lista vacía ni conteos absolutos (comparar
  contra lo que dice la API en ese momento).
- Mezclar flujos de UI (`page`) y comprobaciones de API (`request`, que usa `baseURL`).
- Solo `import { test, expect } from '@playwright/test'`; nada de red externa, archivos ni
  `process.env` aparte de lo que ya pone la config.

## Imagen de tests ocultos

`docker/playwright/Dockerfile`: `mcr.microsoft.com/playwright:v1.65.2-noble` (Chromium incluido)
+ `@playwright/test@1.65.2` instalado con `npm ci` en `/runner`. Las dos versiones deben coincidir.
Usuario `pwuser` (no root). Entrypoint:
`node /runner/node_modules/@playwright/test/cli.js test --config /runner/playwright.config.ts`.

`playwright.config.ts`: tests en `/runner/tests` (`HIDDEN_TESTS_DIR`), `baseURL` desde
`CHALLENGE_BASE_URL` (obligatoria), solo Chromium, 1 worker, 0 reintentos, `timeout` 30 s,
`expect` 5 s, `actionTimeout` 5 s (un elemento ausente falla en segundos), `globalTimeout` 8 min,
traces/screenshots/video apagados, reporter `line` a stdout y `json` a `/results/report.json`
(`PW_JSON_OUTPUT`). Todo lo demás que escribe Playwright va a `/tmp`.

Los tests se montan en `/runner/tests` para que `@playwright/test` se resuelva desde
`/runner/node_modules` al subir directorios.

## Cómo lo invoca el runner (FULLSTACK)

Implementado en el CLI (`src/run.ts`). Lo que cambia por plantilla vive en una estrategia
(`src/strategy.ts`: imagen y usuario de tests, montajes, nombre del reporte, flags extra, paso de
build y parser del reporte); los argumentos de `docker` de cada paso son funciones puras en
`src/steps.ts` (probadas en `steps.test.ts`). El resto (workspace, descifrado, `npm ci`, red
interna, health check, límites, `RUNNER_MAX_SECONDS`, limpieza, redacción y callback firmado) es
común con API. Una plantilla nueva, o los repos propios de empresa de F4.6, es una estrategia más.

Diferencias con los pasos de abajo (que describen la prueba manual de `verify.sh`): el workspace
se monta en `/app` (imagen `docker/app`, la misma que API), los límites son los de
`sandboxFlags()` (`--cpus 1 --memory 1g`; el contenedor de Playwright sube `--pids-limit` a 512),
la app corre como `1000:1000` y Playwright como `pwuser` (`1001:1001`). La imagen de Playwright
se construye bajo demanda con el hash de `docker/playwright` como tag, como las otras. El parser
del reporte es `src/playwright-report.ts` (port tipado y probado de `summarize.mjs`). API también
usa el alias `challenge-app`.

Siempre `execFile`/`spawn` con arreglo de argumentos (nunca un shell). `<id>` es un sufijo propio
del run (p. ej. los primeros 12 caracteres del `runId`, que ya es un UUID validado).

1. Preparar el workspace: bundle o repo+SHA, como en API. Si `purpose` es `VALIDATE_REFERENCE`,
   copiar la plantilla y encima `referenceSolution` (solo rutas bajo `src/`).
2. Escribir los tests descifrados en un directorio propio del run (p. ej. `<tmp>/<id>/tests`),
   nunca dentro del workspace del candidato.
3. Instalar (con red):
   ```
   docker run --rm --network bridge --user <uid>:<gid> --cap-drop ALL --security-opt no-new-privileges
     --memory 1g --cpus 2 --pids-limit 512 -e HOME=/tmp -e npm_config_cache=/tmp/.npm
     -v <ws>:/workspace -w /workspace <NODE_IMAGE> npm ci --no-audit --no-fund --ignore-scripts
   ```
   Fallo → `errorCode: 'install_failed'`.
4. Compilar (sin red): igual con `--network none` y `npm run build`. Fallo → `start_failed`.
5. Red aislada: `docker network create --internal hm-<id>`.
6. Arrancar la app (sin red externa, workspace en solo lectura):
   ```
   docker run -d --name hm-<id>-app --network hm-<id> --network-alias challenge-app --user <uid>:<gid>
     --read-only --tmpfs /tmp:rw,size=64m --cap-drop ALL --security-opt no-new-privileges
     --memory 512m --cpus 1 --pids-limit 256 -e PORT=3000 -e HOME=/tmp -e npm_config_cache=/tmp/.npm
     -v <ws>:/workspace:ro -w /workspace <NODE_IMAGE> npm start
   ```
7. Health check: hasta 30 s, `docker exec hm-<id>-app node -e "<fetch a http://127.0.0.1:3000/health>"`
   (cadena fija). Si no responde → `start_failed` con la cola de `docker logs`.
8. Tests ocultos:
   ```
   docker run --rm --network hm-<id> --user <uid>:<gid> --read-only --tmpfs /tmp:rw,size=256m
     --shm-size 256m --cap-drop ALL --security-opt no-new-privileges --memory 1g --cpus 1 --pids-limit 512
     -e CHALLENGE_BASE_URL=http://challenge-app:3000
     -v <tests>:/runner/tests:ro -v <results>:/results hiremind-runner-playwright:1.65.2
   ```
   El código de salida es distinto de 0 cuando algún test falla: no es error del runner. Lo que
   manda es `/results/report.json`. Si no existe o no parsea → `tests_unreadable`.
9. Mapear el informe a `testCaseResultSchema` como hace `fixtures/sample-fullstack/summarize.mjs`:
   recorrer `suites[].specs[]` (y `suites` anidadas), tomar el último `results[]` de cada test,
   `passed` → passed, `skipped` → skipped, cualquier otro (`failed`, `timedOut`, `interrupted`)
   → failed; `storyKey`/`criterionKey` desde el título con `HIDDEN_TEST_NAME_PATTERN`; mensaje
   sin códigos ANSI y recortado a 500.
10. Limpiar siempre (también en timeout): `docker rm -f hm-<id>-app`, `docker network rm hm-<id>`,
    borrar el workspace y los tests. El reloj de `RUNNER_MAX_SECONDS` cubre los pasos 3 a 9.

Validación (igual que API): `VALIDATE_REFERENCE` exige todos los tests en `passed`;
`VALIDATE_TEMPLATE` exige que todo test con `[HU-n][AC-m]` quede en `failed`.

## Reglas de tests ocultos para el prompt de generación (FULLSTACK)

El prompt de `generate-challenge` (`packages/ai/prompts`) debe exigir esto cuando
`Job.template === 'FULLSTACK'`; el reto de muestra (`fixtures/sample-fullstack/hidden-tests/`)
las cumple y sirve de ejemplo few-shot. `fixture.test.ts` comprueba las mecánicas en la muestra.

Archivos y estructura
- Archivos `*.spec.ts` (Playwright, no vitest), en la raíz o bajo `hidden-tests/`; máximo 6.
- Solo `import { test, expect } from '@playwright/test'` (más tipos como `APIRequestContext`).
  Nada de otros paquetes, `fs`, `child_process`, `process.env` ni código del candidato.
- Cada `test()` en el nivel superior del archivo: sin `test.describe`, `test.only`, `test.skip`,
  `test.fixme`, `test.use` ni hooks globales que dependan de orden.
- Título `[HU-n][AC-m] descripción` (`HIDDEN_TEST_NAME_PATTERN`), con al menos un test por
  criterio de cada HU.

URL y red
- Solo rutas relativas (`page.goto('/')`, `request.post('/api/books')`): la config pone
  `baseURL` desde `CHALLENGE_BASE_URL` (`http://challenge-app:3000`). Nunca escribir un host,
  puerto ni `http(s)://`; no hay internet (red `--internal`).
- Nada de esperas por tiempo fijo (`waitForTimeout`): solo aserciones web-first (`expect(locator)
  .toHaveText/toBeVisible/toHaveCount`), que reintentan hasta 5 s.

Selectores
- Primero roles y nombres accesibles: `getByRole('button', { name })`,
  `getByLabel(text, { exact: true })`, `getByRole('list', { name })`,
  `getByRole('checkbox', { name })`, `getByRole('listitem').filter({ hasText })`.
- `getByTestId` solo para lo que no tiene rol ni nombre (contadores, badges), en kebab-case.
- Nada de CSS, XPath, clases, `nth()` por posición ni texto que no aparezca literal en las HUs o
  el contrato: todo nombre, etiqueta, opción o test id que use un test debe estar escrito tal
  cual en la narrativa o los criterios (es lo único que ve el candidato en `CHALLENGE.md`).

Interacciones
- Casillas: `click()` + `await expect(checkbox).toBeChecked()`, nunca `check()`/`uncheck()`
  (fallan con casillas controladas que esperan a la API aunque la UI sea correcta).
- Selects: `selectOption({ label })` con la etiqueta visible de la HU.
- Formularios: `fill()` sobre `getByLabel`, y el botón por rol y nombre.

Datos e independencia
- Un solo servidor para toda la corrida y tests en serie: cada test crea sus propios datos con
  nombres únicos (`Date.now()` + aleatorio) y no asume lista vacía ni conteos absolutos (compara
  contra lo que diga la API en ese momento o contra el valor antes de actuar).
- Mezclar flujos de UI (`page`) y comprobaciones de contrato (`request`); preparar datos por API
  es válido y más rápido que por UI.
- Los estados HTTP y formas de respuesta comprobados deben coincidir con el contrato publicado.

Validación (el runner la usa para aceptar el reto)
- La referencia debe pasar todos los tests y la plantilla vacía debe fallar todo test de HU: un
  test que pase sobre la plantilla (p. ej. solo hace `page.goto('/')`) invalida el reto.
- Cada test debe fallar rápido sobre la plantilla: con `actionTimeout` de 5 s, un elemento
  ausente falla en segundos; no agregar timeouts más largos.

## Verificación local

```
apps/runner/fixtures/sample-fullstack/verify.sh
```

Hace exactamente los pasos de arriba para dos casos: plantilla + `reference/` (todo debe pasar)
y plantilla vacía (todo test de HU debe fallar). Variables: `NODE_IMAGE`, `PW_IMAGE`. Trabaja en
`fixtures/sample-fullstack/.work/` (ignorado por git).

`pnpm --filter @hiremind/runner test:docker` corre lo mismo a través del CLI real (con callback
firmado), más el caso de build roto (`start_failed`); `scripts/run-sample.mjs reference fullstack`
lo hace con el `dist/cli.js` empaquetado.

| Caso (CLI, `test:docker`, 2026-12-03, imágenes descargadas) | install | build | tests | total | Resultado |
| --- | --- | --- | --- | --- | --- |
| FULLSTACK referencia | 15 s | 1 s | 3 s | 20 s | 9/9 pasan |
| FULLSTACK plantilla vacía | 12 s | 2 s | 11 s | 25 s | 9/9 fallan |
| FULLSTACK build roto | 15 s | 1 s | | 16 s | `start_failed` |

### Resultados de `verify.sh` (2026-12-03, macOS arm64, Docker 29.5.3, imágenes ya descargadas)

| Caso | npm ci | build | arranque hasta /health | Playwright (contenedor) | total | Resultado |
| --- | --- | --- | --- | --- | --- | --- |
| plantilla + referencia | 18 s | 1 s | 1 s | 2 s (tests 1.9 s) | 23 s | 9/9 pasan |
| plantilla vacía | 26 s | 1 s | 1 s | 10 s (tests 9.2 s) | 38 s | 9/9 fallan |

- `npm ci` domina (descarga ~130 MB de `node_modules`); depende de la red.
- En la plantilla vacía los tests de UI fallan en ~5 s (`actionTimeout`) y los de API al instante
  (404), así que una plantilla que no implementa nada no gasta los 30 s por test.
- Imágenes: `hiremind-runner-playwright:1.65.2` ≈ 2.6 GB (la oficial trae Chromium, Firefox y
  WebKit; la primera descarga tardó ~7 min aquí). `node:22-slim` ≈ 250 MB. Si el tamaño pesa en
  el runner, la alternativa es `node:22-slim` + `npx playwright install --with-deps chromium`
  (solo Chromium), manteniendo la misma versión fijada.
- La red `--internal` bloquea la salida (DNS externo `EAI_AGAIN` desde un contenedor en ella).

### Trampas encontradas

- **No usar `app` como alias de red.** `.app` es un TLD con HSTS precargado en Chromium:
  `http://app:3000` se reescribe a HTTPS y falla con `ERR_SSL_PROTOCOL_ERROR`. Por eso el alias es
  `challenge-app` (lo mismo aplica a `dev`, `page`, etc.).
- **`locator.check()` es demasiado estricto** con casillas controladas que esperan la respuesta de
  la API: falla con "Clicking the checkbox did not change its state" aunque la UI sea correcta.
  En tests ocultos usar `click()` + `expect(...).toBeChecked()`.
- `set -e` no aplica dentro de una función llamada con `||`; `verify.sh` corta cada paso a mano.
