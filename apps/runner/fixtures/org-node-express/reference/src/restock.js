import { isIntegerBetween, parseId } from './books.js';

/** POST /books/:id/restock: suma una cantidad entera (1..1000) al stock del libro. */
export function registerRestock(app, store) {
  app.post('/books/:id/restock', (req, res) => {
    const id = parseId(req.params.id);
    const book = id === null ? null : store.get(id);
    if (!book) return res.status(404).json({ error: 'not_found' });
    const quantity = req.body?.quantity;
    if (!isIntegerBetween(quantity, 1, 1000)) {
      return res.status(400).json({ error: 'validation_failed' });
    }
    book.stock += quantity;
    return res.json(book);
  });
}
