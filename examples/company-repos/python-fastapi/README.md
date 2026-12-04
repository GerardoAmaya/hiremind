# Inventario Acme · Python + FastAPI

Repo base de ejemplo para HireMind (F4.6, runtime `python3.12`). API en memoria del inventario de
una librería.

| Endpoint          | Qué hace                                                        |
| ----------------- | --------------------------------------------------------------- |
| `GET /health`     | `{"status":"ok"}`                                               |
| `GET /books`      | Catálogo                                                        |
| `GET /books/{id}` | Un libro o 404 `{"error":"not_found"}`                          |
| `POST /books`     | Alta `{title, author, stock}` -> 201, o 400 `validation_failed` |

Falta a propósito `POST /books/{id}/restock` (el reto de ejemplo lo pide).

Las dependencias están fijadas con hashes en `requirements.txt` (generado desde `requirements.in`
con `pip-compile --generate-hashes`).

## Probar en local

```bash
python3.12 -m venv .venv && . .venv/bin/activate
pip install --require-hashes -r requirements.txt
python -m uvicorn app.main:app --port 8000
curl localhost:8000/books
```

## hiremind.yml

```yaml
version: 1
runtime: python3.12
install: pip install --user --no-warn-script-location --require-hashes -r requirements.txt
start: python -m uvicorn app.main:app --host 0.0.0.0 --port 8000
port: 8000
health: /health
```

En el runner, `pip install --user` deja las dependencias en el HOME del sandbox, que se conserva
(en solo lectura) para `start`. Un `python -m venv .venv` dentro del repo también funciona.

## Conectarlo a HireMind

1. Sube esta carpeta como raíz de un repo en una organización de prueba de GitHub
   (ver `../README.md`).
2. En HireMind: **Ajustes -> GitHub -> Conectar**, instala la App solo en ese repo y elígelo.
3. Genera un reto de una vacante API con origen **repo de la empresa**.
