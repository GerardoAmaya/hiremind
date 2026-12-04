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
