# Reto propio (F4.6)

Por defecto, sobre el repo de la empresa la IA escribe las historias (HU), los tests ocultos y una
solución de referencia. Con claves opcionales de `hiremind.yml` la empresa trae lo suyo. Un repo
sin esas claves sigue igual que siempre.

## Nivel 1 · Historias propias, tests de IA

Agrega `stories` a `hiremind.yml`:

- una ruta a un markdown del repo (`hiremind.yml` + `historias.md` de esta carpeta), o
- una lista en línea de 1 a 5 historias (`hiremind.inline.yml`).

Qué hace HireMind:

1. Al elegir o revalidar el repo, lee las historias en la HEAD de la rama por defecto y muestra
   cada problema con su historia y línea (`stories_missing`, `stories_invalid`).
2. Al generar el reto, fija el commit, vuelve a leer las historias de ese snapshot y se las pasa a
   la IA **tal cual** (prompt versionado `org-repo-story-tests@1`). La IA solo escribe el contrato
   HTTP, los tests ocultos y una referencia que nadie ve; nunca inventa ni reescribe historias.
3. Si una historia es ambigua o no se puede probar por HTTP, la generación falla de forma
   controlada (`stories_untestable`) y la empresa ve qué historia y por qué.
4. Si no, la validación en el sandbox es la de siempre: la referencia pasa todo y el repo tal cual
   falla cada test de HU. El candidato ve las historias exactamente como las escribió la empresa.

### Formato del markdown

```markdown
# Cualquier título o nota (lo anterior a la primera historia se ignora)

## HU-1: Título de la historia

Descripción de 10 a 600 caracteres.
Difficulty: EASY

### AC-1

- Given: precondición
- When: acción
- Then: resultado esperado
```

`Difficulty` es opcional (`EASY`, `MEDIUM` u `OPEN`; alias `Dificultad`). Los pasos aceptan los
alias `Dado`/`Dada`, `Cuando` y `Entonces`.

Reglas: de 1 a 5 historias numeradas en orden, de 1 a 8 criterios por historia numerados en orden,
cada criterio con Given, When y Then exactamente una vez (hasta 400 caracteres), texto plano sin
HTML ni caracteres de control, archivo de hasta 32 KB. Cualquier otra línea dentro de un criterio
es un error: HireMind nunca adivina.

## Nivel 2 · Historias propias, tests propios

Agrega `hidden_tests` (carpeta) y `test` (comando de una línea) junto a `stories`
(`hiremind.tests.yml` + `hiremind-tests/books.test.mjs` de esta carpeta). No hay IA.

Qué hace HireMind:

1. Al elegir o revalidar el repo, comprueba que la carpeta exista y tenga archivos en la HEAD
   (`hidden_tests_missing`). El comando `test` se comprueba en el sandbox al generar.
2. Al generar, fija el commit y pide UNA corrida en el sandbox: restaura la carpeta desde ese
   commit, instala, arranca la app, corre `test` y lee el reporte JUnit. Pasa si el reporte se lee
   y cada criterio tiene al menos un test etiquetado (tu código base no tiene que pasarlos). Si no,
   falla con `own_tests_invalid` y una lista de qué corregir, sin reintentos.
3. El repo del candidato es un repo NUEVO con un único commit que tiene el snapshot SIN la carpeta
   `hidden_tests` (sin distinguir mayúsculas). No es un fork ni copia historial: ningún commit del
   candidato contiene tus tests.
4. Al calificar, el runner vuelve a sacar la carpeta de tu commit fijado, la monta en solo lectura
   encima de lo que haya en el repo del candidato y corre `test`. Cada test se cruza por nombre con
   los esperados: uno que no corre cuenta como fallido.

### Reglas

- Pon `HU-n AC-m` en el nombre (o la clase) de cada test: `HU-1 AC-2 rechaza cantidad 0`,
  `test_hu_1_ac_2_...`, `HU1_AC2Test`. Los tests sin etiqueta no cuentan.
- `test` escribe uno o más `*.xml` JUnit en `$HIREMIND_REPORT_DIR` (hasta 50 archivos y 4 MB).
  Ejemplos: `node --test --test-reporter=junit --test-reporter-destination=$HIREMIND_REPORT_DIR/junit.xml "hiremind-tests/**/*.test.mjs"`,
  `pytest hiremind_tests --junitxml=$HIREMIND_REPORT_DIR/junit.xml`,
  `mvn -q test -Dsurefire.reportsDirectory=$HIREMIND_REPORT_DIR`.
- Los tests corren sin internet, hasta 240 s, con la app ya arrancada en `$CHALLENGE_BASE_URL`.
  Sus dependencias las instala tu `install`.
- `hidden_tests` no puede ser la raíz, `.git` ni `.github`, ni contener `workdir` ni el archivo de
  historias.
