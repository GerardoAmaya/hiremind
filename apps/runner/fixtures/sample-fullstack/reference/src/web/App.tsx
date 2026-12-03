import { useCallback, useEffect, useState, type FormEvent } from 'react';

type Status = 'to-read' | 'read';
type Filter = 'all' | Status;

interface Book {
  id: string;
  title: string;
  author: string;
  status: Status;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  });
  if (!res.ok) {
    const body = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(body.error ?? `HTTP ${res.status}`);
  }
  return (res.status === 204 ? undefined : await res.json()) as T;
}

export function App() {
  const [books, setBooks] = useState<Book[]>([]);
  const [title, setTitle] = useState('');
  const [author, setAuthor] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setBooks(await api<Book[]>('/api/books'));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function addBook(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      const book = await api<Book>('/api/books', {
        method: 'POST',
        body: JSON.stringify({ title, author }),
      });
      setBooks((current) => [...current, book]);
      setTitle('');
      setAuthor('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    }
  }

  async function toggleRead(book: Book) {
    const status: Status = book.status === 'read' ? 'to-read' : 'read';
    try {
      const updated = await api<Book>(`/api/books/${book.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      setBooks((current) => current.map((b) => (b.id === updated.id ? updated : b)));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    }
  }

  async function remove(book: Book) {
    try {
      await api<void>(`/api/books/${book.id}`, { method: 'DELETE' });
      setBooks((current) => current.filter((b) => b.id !== book.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Request failed');
    }
  }

  const read = books.filter((b) => b.status === 'read').length;
  const visible = filter === 'all' ? books : books.filter((b) => b.status === filter);

  return (
    <main className="page">
      <h1>Team reading list</h1>

      <form onSubmit={addBook} className="add-form">
        <label htmlFor="title">Title</label>
        <input id="title" value={title} onChange={(e) => setTitle(e.target.value)} required />
        <label htmlFor="author">Author</label>
        <input id="author" value={author} onChange={(e) => setAuthor(e.target.value)} required />
        <button type="submit">Add book</button>
      </form>

      {error && <p role="alert">{error}</p>}

      <section aria-label="Stats" className="stats">
        <p>
          Total: <span data-testid="stats-total">{books.length}</span>
        </p>
        <p>
          Read: <span data-testid="stats-read">{read}</span>
        </p>
        <p>
          To read: <span data-testid="stats-to-read">{books.length - read}</span>
        </p>
      </section>

      <label htmlFor="show">Show</label>
      <select id="show" value={filter} onChange={(e) => setFilter(e.target.value as Filter)}>
        <option value="all">All</option>
        <option value="to-read">To read</option>
        <option value="read">Read</option>
      </select>

      <ul aria-label="Reading list" data-testid="book-list">
        {visible.map((book) => (
          <li key={book.id} data-testid="book-item">
            <input
              type="checkbox"
              id={`read-${book.id}`}
              aria-label={`Mark ${book.title} as read`}
              checked={book.status === 'read'}
              onChange={() => void toggleRead(book)}
            />
            <strong>{book.title}</strong> by <span>{book.author}</span>{' '}
            <span data-testid="book-status">{book.status === 'read' ? 'Read' : 'To read'}</span>{' '}
            <button
              type="button"
              aria-label={`Delete ${book.title}`}
              onClick={() => void remove(book)}
            >
              Delete
            </button>
          </li>
        ))}
      </ul>
    </main>
  );
}
