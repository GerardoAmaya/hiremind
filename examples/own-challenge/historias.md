# Historias de usuario del reto

Todo lo que va antes de la primera historia se ignora (sirve para notas internas).

## HU-1: Reponer el stock de un libro

Como encargado del inventario quiero sumar unidades al stock de un libro para reflejar lo que
llega del proveedor.
Difficulty: EASY

### AC-1

- Given: existe el libro 1 con stock 5
- When: hago POST /books/1/restock con {"quantity": 3}
- Then: recibo 200 y el libro con stock 8

### AC-2

- Given: existe el libro 1
- When: hago POST /books/1/restock con {"quantity": 0}
- Then: recibo 400 con {"error": "validation_failed"}

## HU-2: Buscar libros por autor

Como cliente quiero filtrar el catálogo por autor para encontrar rápido lo que busco.
Difficulty: MEDIUM

### AC-1

- Given: hay libros de varios autores
- When: hago GET /books?author=borges
- Then: recibo 200 solo con los libros cuyo autor contiene "borges", sin distinguir mayúsculas
