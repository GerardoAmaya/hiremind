# Repos de empresa de ejemplo (F4.6)

Tres APIs HTTP pequeñas, una por runtime, para probar de punta a punta el "repo base propio de la
empresa": la misma librería (inventario de libros) con `GET /health`, `GET /books`,
`GET /books/{id}` y `POST /books`. A propósito les falta `POST /books/{id}/restock`, que es lo que
pide el reto de ejemplo.

| Carpeta           | Runtime      | Stack                                      | Puerto |
| ----------------- | ------------ | ------------------------------------------ | ------ |
| `node-express/`   | `node22`     | Express 5, `package-lock.json`             | 3000   |
| `python-fastapi/` | `python3.12` | FastAPI + Uvicorn, requirements con hashes | 8000   |
| `java-javalin/`   | `java21`     | Javalin 6 + Maven (jar único)              | 8080   |

Cada uno trae su `hiremind.yml` y un README con los pasos. También son los fixtures de los tests de
Docker del runner (`apps/runner/fixtures/org-*`, `src/org-run.docker.test.ts`).

## Pasos comunes

1. Crea una organización de prueba en GitHub (gratis) y un repo vacío en ella, p. ej.
   `acme-books/inventory-python`.
2. Sube la carpeta como raíz del repo (el `hiremind.yml` debe quedar en la raíz):

   ```bash
   cp -R examples/company-repos/python-fastapi /tmp/inventory-python
   cd /tmp/inventory-python
   git init -b main && git add -A && git commit -m "feat: bookstore inventory"
   git remote add origin git@github.com:acme-books/inventory-python.git
   git push -u origin main
   ```

3. En HireMind, como OWNER: **Ajustes -> GitHub -> Conectar**. Instala la GitHub App en la
   organización de prueba y dale acceso **solo** a ese repo.
4. Elige el repo en la lista: HireMind valida `hiremind.yml` en la HEAD de la rama por defecto.
5. Elige dónde viven los repos de los candidatos (organización de HireMind o la tuya).
6. En una vacante de categoría API, genera el reto con origen **repo de la empresa**. La validación
   corre en el runner: la referencia sobre tu repo debe pasar todo y tu repo tal cual debe fallar
   los tests de las HU.
