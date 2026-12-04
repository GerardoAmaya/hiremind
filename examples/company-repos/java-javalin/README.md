# Inventario Acme · Java 21 + Javalin

Repo base de ejemplo para HireMind (F4.6, runtime `java21`). API en memoria del inventario de una
librería, con Javalin 6 y Maven (un solo jar con `maven-shade-plugin`). Se eligió Javalin en vez de
Spring Boot para que la instalación sea corta (unos 15 s con la caché vacía).

| Endpoint          | Qué hace                                                        |
| ----------------- | --------------------------------------------------------------- |
| `GET /health`     | `{"status":"ok"}`                                               |
| `GET /books`      | Catálogo                                                        |
| `GET /books/{id}` | Un libro o 404 `{"error":"not_found"}`                          |
| `POST /books`     | Alta `{title, author, stock}` -> 201, o 400 `validation_failed` |

Falta a propósito `POST /books/{id}/restock` (el reto de ejemplo lo pide).

## Probar en local

```bash
mvn -B -q -DskipTests package
java -jar target/bookstore.jar   # escucha en :8080 (o $PORT)
curl localhost:8080/books
```

## hiremind.yml

```yaml
version: 1
runtime: java21
install: mvn -B -q -DskipTests package # con red: baja dependencias y compila
start: java -jar target/bookstore.jar # sin red
port: 8080
health: /health
```

La imagen `java21` del runner trae Temurin 21 y Maven 3.9; si tu repo usa `./mvnw` o `./gradlew`,
ponlo en `install` (el wrapper baja su distribución durante la instalación, que tiene red).

## Conectarlo a HireMind

1. Sube esta carpeta como raíz de un repo en una organización de prueba de GitHub
   (ver `../README.md`).
2. En HireMind: **Ajustes -> GitHub -> Conectar**, instala la App solo en ese repo y elígelo.
3. Genera un reto de una vacante API con origen **repo de la empresa**.
