import express from 'express';
import { BookStore, isIntegerBetween, isNonBlankString, parseId } from './books.js';
import { registerRestock } from './restock.js';

export function createApp(store = new BookStore()) {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '16kb' }));

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  app.get('/books', (_req, res) => {
    res.json(store.list());
  });

  app.get('/books/:id', (req, res) => {
    const id = parseId(req.params.id);
    const book = id === null ? null : store.get(id);
    if (!book) return res.status(404).json({ error: 'not_found' });
    return res.json(book);
  });

  app.post('/books', (req, res) => {
    const { title, author, stock } = req.body ?? {};
    if (
      !isNonBlankString(title) ||
      !isNonBlankString(author) ||
      !isIntegerBetween(stock, 0, 100000)
    ) {
      return res.status(400).json({ error: 'validation_failed' });
    }
    return res.status(201).json(store.add({ title: title.trim(), author: author.trim(), stock }));
  });

  registerRestock(app, store);

  // Cualquier otra ruta: 404 en JSON.
  app.use((_req, res) => {
    res.status(404).json({ error: 'not_found' });
  });

  // JSON mal formado y errores inesperados, sin detalles hacia el cliente.
  app.use((err, _req, res, _next) => {
    if (err?.type === 'entity.parse.failed')
      return res.status(400).json({ error: 'validation_failed' });
    return res.status(500).json({ error: 'internal' });
  });

  return app;
}
