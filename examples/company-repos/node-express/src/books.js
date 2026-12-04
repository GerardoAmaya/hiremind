// Inventario en memoria de la librería. Suficiente para el reto: cada arranque parte del catálogo
// inicial.

const SEED = [
  { title: 'Cien años de soledad', author: 'Gabriel García Márquez', stock: 4 },
  { title: 'Rayuela', author: 'Julio Cortázar', stock: 0 },
  { title: 'Pedro Páramo', author: 'Juan Rulfo', stock: 7 },
];

export class BookStore {
  #books = new Map();
  #nextId = 1;

  constructor(seed = SEED) {
    for (const book of seed) this.add(book);
  }

  list() {
    return [...this.#books.values()];
  }

  get(id) {
    return this.#books.get(id) ?? null;
  }

  add({ title, author, stock }) {
    const book = { id: this.#nextId++, title, author, stock };
    this.#books.set(book.id, book);
    return book;
  }
}

/** Texto no vacío (sin contar espacios). */
export function isNonBlankString(value) {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Entero dentro de [min, max]. */
export function isIntegerBetween(value, min, max) {
  return Number.isInteger(value) && value >= min && value <= max;
}

/** Id numérico de la ruta, o null si no lo es. */
export function parseId(raw) {
  return /^[1-9][0-9]{0,8}$/.test(raw) ? Number(raw) : null;
}
