# Soluciones de ejemplo

Soluciones de candidato para los retos de ejemplo (fixtures). Sirven para probar el flujo completo
en local, con `CHALLENGE_GEN_SOURCE=fixture`, sin gastar llamadas a la IA. No aplican a los retos
reales que genera Claude: cada uno de esos es distinto.

| Reto                                       | Categoría     | Solución                                           |
| ------------------------------------------ | ------------- | -------------------------------------------------- |
| API (fixture `sample-api`)                 | Engineering   | `apps/runner/fixtures/sample-api/reference/`       |
| Fullstack (fixture `sample-fullstack`)     | Engineering   | `apps/runner/fixtures/sample-fullstack/reference/` |
| Checkout coupon service (`sample-qa`)      | QA            | `qa-coupons/`                                      |
| Pre-pedidos Café Altura (`sample-product`) | Product Owner | `product-cafe-altura/deliverable.json`             |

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
