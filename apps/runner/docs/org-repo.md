# Runner · Repo base propio de la empresa (F4.6)

Cómo corre el runner un reto `org_repo`: el repo base es el de la empresa (conectado con la GitHub
App) y puede ser Node, Python o Java. Contrato en `packages/shared/src/challenge.ts`
(`runnerOrgRepoSchema`, `workspace.repo.installationId`) y `hiremind-config.ts` (esquema de
`hiremind.yml`, runtimes y topes). La API decide si la validación pasó y el puntaje; el runner solo
mide.

## Piezas

| Ruta                     | Qué es                                                                                                     |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `src/strategy.ts`        | `isOrgRepoRequest` / `strategyForRequest`: una petición con `orgRepo` va a `ORG_REPO_STRATEGY`.             |
| `src/org-run.ts`         | Orquestación (`executeOrgRepoRun`); `run.ts` le delega al inicio de `executeRun`.                          |
| `src/org-repo.ts`        | Reglas puras: plan, relectura de `hiremind.yml`, escrituras de la referencia, señales por runtime.         |
| `src/org-lifecycle.ts`   | install -> permisos -> start -> health -> tests, con Docker inyectable (probado con un Docker falso).        |
| `src/org-steps.ts`       | Argumentos de `docker` (funciones puras) e imagen de cada runtime.                                         |
| `src/github-app.ts`      | JWT de la App, token de instalación limitado a un repo, descarga del tarball.                              |
| `src/tarball.ts`         | Lector tar/gzip propio con topes y rutas seguras (filtro `include` para el nivel 2).                       |
| `src/own-tests.ts`       | Reto propio nivel 2: restaura `hidden_tests`, prepara el montaje, `docker` del comando `test`.             |
| `src/junit-report.ts`    | Lector JUnit XML defensivo y etiquetado `HU-n AC-m`.                                                       |
| `docker/app`             | node22 (la misma imagen de la app de las plantillas).                                                      |
| `docker/python`          | python3.12: `python:3.12-slim` (3.12.16) fijada por digest.                                                |
| `docker/java`            | java21: `eclipse-temurin:21-jdk` (21.0.13.1+2) fijada por digest + Maven 3.9.16 verificado con SHA-512.    |
| `fixtures/org-*`         | Un reto por runtime sobre `examples/company-repos/*` (tests ocultos + referencia).                         |

## Petición

```jsonc
{
  "purpose": "VALIDATE_REFERENCE" | "VALIDATE_TEMPLATE" | "GRADE",
  "template": "API",                                   // único permitido con orgRepo
  "workspace": { "kind": "bundle", "url": "..." },     // VALIDATE_*: referencia o vacío
  // GRADE: { "kind": "repo", "fullName": "...", "sha": "...", "installationId": 123 }
  "orgRepo": {
    "runtime": "python3.12",                           // = config.runtime
    "config": { "version": 1, "runtime": "python3.12", "install": "...", "start": "...",
                "port": 8000, "health": "/health", "workdir": "opcional" },
    "source": { "installationId": 123, "repoFullName": "acme/api", "commitSha": "<40 hex>" }
  }
}
```

`checkOrgRepoPlan` rechaza con `error/internal` (sin descargar nada ni tocar Docker): plantilla
distinta de API, propósitos de QA, VALIDATE sin paquete o GRADE sin repo, `runtime` distinto del
de `config`, `variants`, `referenceAppUrl` y `baseSha` fuera de GRADE.

## Flujo

1. **Workspace.**
   - VALIDATE: primero se baja y valida el paquete (cada ruta con `orgRepoFilePathSchema`: nunca
     `.git/`, `.github/` ni `hiremind.yml`; como mucho 40 archivos). Después, con un token de la
     instalación `source.installationId` limitado a ese repo y a `contents: read`, se baja el tarball
     de `source.commitSha` (`GET /repos/{repo}/tarball/{sha}`; la redirección solo se sigue a
     `https://codeload.github.com`, sin la cabecera de autorización, con tope de 25 MB). Se extrae con
     `tarball.ts` y se escriben encima los archivos del paquete con `writeFilesInside`.
   - GRADE: el repo del candidato en el SHA entregado, con el fetch de siempre (`workspace.ts`,
     historial para `commits`). Si `workspace.installationId` viene (repo en la organización de la
     empresa), el token es de esa instalación; si no, el `GITHUB_TOKEN` del workflow (organización
     de retos). Lo mismo aplica a una petición builtin con `installationId`.
2. **hiremind.yml.** Se relee del workspace (YAML sin alias ni claves repetidas, tope de 4 KB, sin
   seguir symlinks) y se compara campo a campo con `orgRepo.config`. Si falta, es inválido o
   difiere, la corrida sigue **con la config de la petición** y queda la línea
   `hiremind.yml: differs from the validated config (start, port); using the validated config from the request`
   al final de `logTail` (solo nombres de campos, nunca valores del repo). Así un candidato que edita
   `install`, `start`, `port`, `health` o `runtime` no cambia nada.
3. **Secretos** (solo GRADE), **tests ocultos** e **imágenes** como en las plantillas.
4. **install**: `sh -c "<install>"` dentro de la imagen del runtime, CON red (`bridge`), tope de
   300 s (`ORG_REPO_INSTALL_TIMEOUT_SECONDS`), usuario del host, workspace y HOME
   (`/home/hiremind`, una carpeta temporal del host) con escritura. Ahí quedan las dependencias de
   usuario de pip (`~/.local`), el repositorio de Maven (`~/.m2`), `node_modules`, `target/`...
   Fallo o tope -> `install_failed`. Luego un `chmod -R a+rX` sin red deja todo legible para el
   usuario fijo de la app.
5. **start**: red `--internal` (sin internet) compartida solo por la app, el sondeo de salud y los
   tests. `sh -c "<start>"`, usuario 1000, workspace y HOME en solo lectura, `/tmp` en tmpfs,
   `PORT=<port>`, alias `challenge-app`.
6. **health**: un contenedor de la imagen de tests (trae Node) consulta
   `http://challenge-app:<port><health>` hasta recibir un 2xx o agotar 60 s
   (`ORG_REPO_START_TIMEOUT_SECONDS`). Si no -> `start_failed` con los logs de la app.
7. **tests**: los mismos tests ocultos vitest de la plantilla API, en la misma imagen, con
   `CHALLENGE_BASE_URL=http://challenge-app:<port>`. El alias no es `app`: `.app` es un TLD con
   HSTS precargado (ver `steps.ts`).
8. **Señales** (solo GRADE, ver abajo) y limpieza de contenedores, red y temporales.

Los comandos de `hiremind.yml` nunca pasan por un shell del host: van como un único elemento de
argv después de `sh -c`, dentro del contenedor (y además el esquema exige una sola línea sin
caracteres de control).

## Reto propio · nivel 2 (tests de la empresa)

Con `hidden_tests` + `test` en la config (siempre junto a `stories`) cambian dos pasos; el resto
del flujo es el mismo:

- **Tests ocultos** (paso 3): no se usa el blob cifrado (`hiddenTestsUrl` apunta a una lista
  vacía y no se descarga). `own-tests.ts` extrae SOLO la carpeta `hidden_tests` del tarball del
  commit fijado de la empresa (en VALIDATE el mismo tarball del workspace; en GRADE uno nuevo con
  la instalación `source.installationId`). `extractRepoTarball` valida igual TODAS las entradas
  (rutas, tipos, topes, commit) y solo escribe las incluidas; symlinks y hardlinks nunca se
  materializan. Si la carpeta no tiene archivos -> `internal`
  (`hidden tests: "<dir>" has no files at the pinned commit`).
- En el workspace, `<hidden_tests>` se borra y queda un directorio vacío y real
  (`prepareMountPoint`: cualquier ancestro symlink o archivo se reemplaza, sin tocar su destino)
  ANTES de `install` y otra vez justo antes de los tests. En GRADE eso descarta lo que el
  candidato haya puesto ahí; `install` nunca ve los tests.
- **tests** (paso 7): `sh -c "<test>"` en la imagen del runtime, red interna (alcanza la app en
  `CHALLENGE_BASE_URL`, sin internet), usuario del host, workspace y HOME con escritura (cachés y
  compilación), la carpeta restaurada en solo lectura en `/app/<hidden_tests>` y un directorio de
  reporte en `/hiremind-report` (`HIREMIND_REPORT_DIR`). Tope de 240 s
  (`OWN_TESTS_TIMEOUT_SECONDS`). El código de salida no importa: manda el reporte.
- **Reporte**: `junit-report.ts` lee los `*.xml` del primer nivel (solo archivos regulares, sin
  seguir symlinks, hasta 50 archivos y 4 MB). Rechaza `DOCTYPE`/`ENTITY` (sin expansión de
  entidades), recorre el XML de forma lineal (sin regex con retroceso sobre la entrada) y etiqueta
  cada `<testcase>` con `ownTestTag` sobre su nombre o su clase (`HU-n AC-m`, `test_hu_1_ac_2`,
  `HU1_AC2Test`...). Mensajes redactados y recortados; como mucho 200 casos, primero los
  etiquetados. Sin ningún XML -> `tests_unreadable`.

La API decide: en VALIDATE_TEMPLATE exige que cada criterio tenga al menos un test etiquetado (no
que pase ni que falle) y guarda esos nombres como los tests esperados de la calificación.

Límite conocido: en este nivel los tests de la empresa corren en el mismo contenedor que el código
del candidato (no en una imagen de tests aparte), así que un candidato malicioso podría intentar
manipular el reporte. La defensa por voz y el code review lo mitigan; el aislamiento del host es
el de siempre.

## Aislamiento

Igual que las plantillas: `--read-only`, `--cap-drop ALL`, `no-new-privileges`, 1 CPU, 1 GB sin
swap, límite de PIDs (512 al instalar, 256 al arrancar), sin red al arrancar y probar. El HOME
persistente solo tiene escritura durante `install`. Los procesos hijos reciben `childEnv` (sin
secretos del runner).

## Señales por runtime (GRADE)

| Señal            | node22                               | python3.12            | java21                |
| ---------------- | ------------------------------------ | --------------------- | --------------------- |
| `commits`        | sí                                   | sí                    | sí                    |
| `secrets`        | sí                                   | sí                    | sí                    |
| `npmAudit`       | sí si hay `package-lock.json` (en `workdir`), si no `skipped` | `skipped` (no aplica) | `skipped` (no aplica) |
| `typescript`     | sí si hay `tsconfig*.json`, si no `skipped` | `skipped`      | `skipped`             |
| `eslint`         | sí (config del repo o la por defecto) | `skipped`            | `skipped`             |
| `candidateTests` | sí si hay script vitest/jest, si no `skipped` | `skipped`    | `skipped`             |

"No aplica" es `status: 'skipped'` con ceros: nunca `error`. El contrato no tiene sección para la
relectura de `hiremind.yml`; queda en `logTail` (ver "Pendiente en el contrato").

## Credenciales

El workflow pasa `GITHUB_APP_ID` y `GITHUB_APP_PRIVATE_KEY` (los secretos `APP_ID` y
`APP_PRIVATE_KEY` que ya usa para su propio token). El CLI firma un JWT RS256 de 9 minutos y pide
`POST /app/installations/{id}/access_tokens` con `repositories: [<repo>]` y
`permissions: { contents: read }`. La llave y cada token emitido entran al redactor de la corrida;
los errores solo llevan el código HTTP (`github_app: token_status_404`).

## Pendiente en el contrato

- `staticSignalsSchema` no tiene sección para "hiremind.yml del candidato difiere": hoy va solo en
  `logTail`. Propuesta: `config: { status, fields: string[] }` opcional.
- `runnerResultSchema.errorCode` no distingue "el snapshot no se pudo bajar" de otros errores
  internos (`internal` + mensaje en el log).

## Probar

```bash
pnpm --filter @hiremind/runner test                                   # unitarios
pnpm --filter @hiremind/runner test:docker -- src/org-run.docker.test.ts  # Docker real, 3 runtimes
```
