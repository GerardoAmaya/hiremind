"""API HTTP del inventario de la librería Acme (FastAPI)."""

from __future__ import annotations

import json
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.books import BookStore, is_integer_between, is_non_blank_string, parse_id

app = FastAPI(title="Acme bookstore inventory", docs_url=None, redoc_url=None, openapi_url=None)
store = BookStore()


def error(status: int, code: str) -> JSONResponse:
    return JSONResponse(status_code=status, content={"error": code})


async def read_json(request: Request) -> Any:
    """Cuerpo JSON o None si está vacío o mal formado."""
    raw = await request.body()
    if len(raw) > 16 * 1024:
        return None
    try:
        return json.loads(raw)
    except ValueError:
        return None


@app.exception_handler(StarletteHTTPException)
async def http_error(_request: Request, exc: StarletteHTTPException) -> JSONResponse:
    # Rutas inexistentes y métodos no permitidos: 404 en JSON, igual que el resto de la API.
    return error(404 if exc.status_code in (404, 405) else exc.status_code, "not_found")


@app.get("/health")
async def health() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/books")
async def list_books() -> list[dict[str, Any]]:
    return [book.to_json() for book in store.list()]


@app.get("/books/{raw_id}")
async def get_book(raw_id: str) -> Any:
    book_id = parse_id(raw_id)
    book = None if book_id is None else store.get(book_id)
    if book is None:
        return error(404, "not_found")
    return book.to_json()


@app.post("/books")
async def create_book(request: Request) -> Any:
    body = await read_json(request)
    if not isinstance(body, dict):
        return error(400, "validation_failed")
    title, author, stock = body.get("title"), body.get("author"), body.get("stock")
    if not (
        is_non_blank_string(title)
        and is_non_blank_string(author)
        and is_integer_between(stock, 0, 100_000)
    ):
        return error(400, "validation_failed")
    book = store.add(title.strip(), author.strip(), stock)
    return JSONResponse(status_code=201, content=book.to_json())


@app.post("/books/{raw_id}/restock")
async def restock_book(raw_id: str, request: Request) -> Any:
    """Suma una cantidad entera (1..1000) al stock del libro."""
    book_id = parse_id(raw_id)
    book = None if book_id is None else store.get(book_id)
    if book is None:
        return error(404, "not_found")
    body = await read_json(request)
    quantity = body.get("quantity") if isinstance(body, dict) else None
    if not is_integer_between(quantity, 1, 1000):
        return error(400, "validation_failed")
    book.stock += quantity
    return book.to_json()
