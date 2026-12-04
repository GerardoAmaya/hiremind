package com.acme.bookstore;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;

/** Inventario en memoria de la librería. Cada arranque parte del catálogo inicial. */
public final class BookStore {

  /** Libro del inventario (Jackson lo serializa como {id, title, author, stock}). */
  public record Book(long id, String title, String author, int stock) {
    public Book withStock(int newStock) {
      return new Book(id, title, author, newStock);
    }
  }

  private final Map<Long, Book> books = new LinkedHashMap<>();
  private long nextId = 1;

  public static BookStore seeded() {
    BookStore store = new BookStore();
    store.add("Cien años de soledad", "Gabriel García Márquez", 4);
    store.add("Rayuela", "Julio Cortázar", 0);
    store.add("Pedro Páramo", "Juan Rulfo", 7);
    return store;
  }

  public synchronized List<Book> list() {
    return new ArrayList<>(books.values());
  }

  public synchronized Optional<Book> get(long id) {
    return Optional.ofNullable(books.get(id));
  }

  public synchronized Book add(String title, String author, int stock) {
    Book book = new Book(nextId++, title, author, stock);
    books.put(book.id(), book);
    return book;
  }

  public synchronized Book save(Book book) {
    books.put(book.id(), book);
    return book;
  }
}
