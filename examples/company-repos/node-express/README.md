# Inventario Acme · Node + Express

Repo base de ejemplo para HireMind (F4.6, runtime `node22`). API en memoria del inventario de una
librería.

| Endpoint          | Qué hace                                                        |
| ----------------- | --------------------------------------------------------------- |
| `GET /health`     | `{"status":"ok"}`                                               |
| `GET /books`      | Catálogo                                                        |
| `GET /books/{id}` | Un libro o 404 `{"error":"not_found"}`                          |
| `POST /books`     | Alta `{title, author, stock}` -> 201, o 400 `validation_failed` |

Falta a propósito `POST /books/{id}/restock` (el reto de ejemplo lo pide).

## Probar en local

```bash
npm ci
npm start            # escucha en :3000 (o $PORT)
curl localhost:3000/books
```

## hiremind.yml

```yaml
version: 1
runtime: node22
install: npm ci --no-audit --no-fund # con red, máx. 300 s
start: npm start # sin red; debe responder /health en máx. 60 s
port: 3000
health: /health
```

## Conectarlo a HireMind

1. Sube esta carpeta como raíz de un repo en una organización de prueba de GitHub
   (ver `../README.md`).
2. En HireMind: **Ajustes -> GitHub -> Conectar**, instala la App solo en ese repo y elígelo.
3. Genera un reto de una vacante API con origen **repo de la empresa**.
