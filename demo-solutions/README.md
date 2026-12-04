# Soluciones de ejemplo

Soluciones de candidato para los retos de ejemplo (fixtures). Sirven para probar el flujo completo
en local, con `CHALLENGE_GEN_SOURCE=fixture`, sin gastar llamadas a la IA. No aplican a los retos
reales que genera Claude: cada uno de esos es distinto.

| Reto                                        | Categoría     | Solución                                           |
| ------------------------------------------- | ------------- | -------------------------------------------------- |
| API (fixture `sample-api`)                  | Engineering   | `apps/runner/fixtures/sample-api/reference/`       |
| Fullstack (fixture `sample-fullstack`)      | Engineering   | `apps/runner/fixtures/sample-fullstack/reference/` |
| Checkout coupon service (`sample-qa`)       | QA            | `qa-coupons/`                                      |
| Pre-pedidos Café Altura (`sample-product`)  | Product Owner | `product-cafe-altura/deliverable.json`             |
| Conciliación La Ceiba (`sample-accounting`) | Contabilidad  | `accounting-la-ceiba/`                             |
| Auditoría P2P El Roble (`sample-audit`)     | Auditoría     | `audit-el-roble/`                                  |
| Supervisor Telecable (`sample-hr`)          | RRHH          | `hr-telecable/deliverable.json`                    |
| Restock sobre repo de empresa (`org-*`)     | Engineering   | `apps/runner/fixtures/org-*/reference/`            |

## QA: Checkout coupon service

La app del repo del candidato trae 5 fallas sembradas. La solución las detecta todas sin falsos
positivos: 9 tests, de los cuales 5 fallan contra la app del candidato y los 9 pasan contra la app
correcta.

1. Crea una vacante con categoría QA, genera el reto (modo fixture) y publícalo.
2. Como candidato, conecta tu usuario de GitHub, inicia el reto y clona tu repo.
3. Copia `qa-coupons/tests/coupons.test.ts` a `tests/` y `qa-coupons/BUGS.md` a la raíz del repo.
4. Pruébalo: `npm ci`, `npm start` en una terminal y `npm test` en otra (deben fallar 5 tests).
5. `git add . && git commit -m "test: coupon bugs" && git push` antes del deadline.

## Product Owner: pre-pedidos de Café Altura

1. Crea una vacante con categoría Product, genera el caso (modo fixture) y publícalo.
2. Como candidato, abre `/i/deliverable`, inicia el reto y copia cada campo de
   `product-cafe-altura/deliverable.json` al editor: historias en orden de prioridad (título,
   narrativa, criterios Dado/Cuando/Entonces, referencias B-n y estimación), MVP, justificación,
   fuera de alcance, riesgos y preguntas para el stakeholder.
3. Espera el indicador "Guardado" y envía. El archivo ya valida contra `productDeliverableSchema`.

## Contabilidad: conciliación bancaria de Distribuidora La Ceiba

En modo fixture el dataset se genera con la semilla fija `20261031`, así que el Excel del caso y su
clave son siempre los mismos y la solución saca 100 en la parte determinista (conciliación y
asientos). La nota NIIF se califica aparte con la rúbrica.

1. Crea una vacante con categoría Contabilidad, genera el caso (modo fixture) y publícalo.
2. Como candidato, inicia el reto y descarga el Excel del caso (URL firmada, `GET /v1/candidate/case/workbook`).
3. Copia las partidas, los asientos y la nota de `accounting-la-ceiba/answers.json` (o envía el JSON
   tal cual a `POST /v1/candidate/case/submit`).
4. Sube `accounting-la-ceiba/working.xlsx` como evidencia: trae el cruce por documento con
   `COUNTIF`/`SUMIF` y una tabla de Excel, así que las señales muestran fórmulas.
5. Envía antes del deadline. Si no envías, al vencer se entrega el último borrador.

## Auditoría: compras a pago (P2P) de Agroindustrias El Roble

1. Crea una vacante con categoría Auditoría, genera el caso (modo fixture) y publícalo.
2. Como candidato, inicia el reto y descarga el libro de facturas.
3. Copia la muestra (sistemática 1 de cada 15 más las excepciones), las excepciones por tipo y los
   hallazgos 5C de `audit-el-roble/answers.json`, o envía el JSON tal cual.
4. Sube `audit-el-roble/working.xlsx` como evidencia (pruebas con `IF`/`COUNTIFS`) y envía.

## RRHH: supervisor de turno de Telecable Horizonte

1. Crea una vacante con categoría RRHH, genera el caso (modo fixture) y publícalo.
2. Como candidato, abre el entregable, inicia el reto y copia `hr-telecable/deliverable.json`:
   perfil del puesto, scorecard (los pesos suman 100), evaluación de P-1, P-2 y P-3 y plan de acción.
   La solución detecta las trampas del caso: sesgo de afinidad y edad, preguntas prohibidas y la
   semana de prueba sin pago.
3. Espera "Guardado" y envía. El archivo ya valida contra `hrDeliverableSchema`.

## Regenerar las soluciones de contabilidad y auditoría

Si cambia el generador de datasets o los fixtures, regenera las respuestas y los Excel de trabajo
(un test compara los archivos con lo que produce el código):

```bash
pnpm --filter @hiremind/api build && node apps/api/scripts/case-demo-solutions.mjs
```

## Repo base propio de la empresa (F4.6)

Para probar un reto sobre el repo de una empresa hay tres repos de ejemplo, uno por runtime, en
`examples/company-repos/`: `node-express` (node22), `python-fastapi` (python3.12) y `java-javalin`
(java21). Los tres son el mismo inventario de librería y a los tres les falta
`POST /books/{id}/restock`.

1. Sube uno a una organización de prueba de GitHub y conéctalo desde **Ajustes -> GitHub** (pasos en
   `examples/company-repos/README.md`).
2. Genera el reto de una vacante API con origen **repo de la empresa** y espera la validación.
3. Como candidato, la solución de ejemplo para el reto de restock está en
   `apps/runner/fixtures/org-<runtime>/reference/` (archivos completos, con las mismas rutas del
   repo). Cópialos sobre tu repo, haz commit y push antes del deadline. Si la IA generó otro reto
   sobre el repo, esa solución no aplica: es solo la del fixture.
