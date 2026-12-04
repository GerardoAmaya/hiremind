"""Inventario en memoria de la librería. Cada arranque parte del catálogo inicial."""

from __future__ import annotations

from dataclasses import asdict, dataclass
from typing import Any

SEED = [
    {"title": "Cien años de soledad", "author": "Gabriel García Márquez", "stock": 4},
    {"title": "Rayuela", "author": "Julio Cortázar", "stock": 0},
    {"title": "Pedro Páramo", "author": "Juan Rulfo", "stock": 7},
]


@dataclass
class Book:
    id: int
    title: str
    author: str
    stock: int

    def to_json(self) -> dict[str, Any]:
        return asdict(self)


class BookStore:
    def __init__(self, seed: list[dict[str, Any]] | None = None) -> None:
        self._books: dict[int, Book] = {}
        self._next_id = 1
        for item in SEED if seed is None else seed:
            self.add(item["title"], item["author"], item["stock"])

    def list(self) -> list[Book]:
        return list(self._books.values())

    def get(self, book_id: int) -> Book | None:
        return self._books.get(book_id)

    def add(self, title: str, author: str, stock: int) -> Book:
        book = Book(id=self._next_id, title=title, author=author, stock=stock)
        self._books[book.id] = book
        self._next_id += 1
        return book


def is_non_blank_string(value: Any) -> bool:
    return isinstance(value, str) and value.strip() != ""


def is_integer_between(value: Any, low: int, high: int) -> bool:
    # bool es subclase de int en Python: se excluye a propósito.
    return isinstance(value, int) and not isinstance(value, bool) and low <= value <= high


def parse_id(raw: str) -> int | None:
    if raw.isascii() and raw.isdigit() and not raw.startswith("0") and len(raw) <= 9:
        return int(raw)
    return None
