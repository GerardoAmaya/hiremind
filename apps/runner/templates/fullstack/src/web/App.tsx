import { useEffect, useState } from 'react';

/**
 * Example page. Replace it with the UI described in CHALLENGE.md.
 * Hidden tests find elements by role and accessible name first (headings, buttons,
 * labelled inputs) and by data-testid second. See README.md.
 */
export function App() {
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/hello')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<{ message: string }>;
      })
      .then((data) => setMessage(data.message))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : 'Request failed'));
  }, []);

  return (
    <main className="page">
      <h1>Challenge starter</h1>
      <p>Read CHALLENGE.md for your task.</p>
      {error ? (
        <p role="alert">{error}</p>
      ) : (
        <p data-testid="hello-message">{message ?? 'Loading...'}</p>
      )}
    </main>
  );
}
