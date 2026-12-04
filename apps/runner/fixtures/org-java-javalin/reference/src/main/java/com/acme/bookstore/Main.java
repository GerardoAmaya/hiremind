package com.acme.bookstore;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import io.javalin.Javalin;
import io.javalin.http.Context;
import io.javalin.http.HttpStatus;
import java.util.Map;
import java.util.Optional;

/** API HTTP del inventario de la librería Acme (Javalin). */
public final class Main {

  private static final ObjectMapper JSON = new ObjectMapper();
  private static final int MAX_BODY_BYTES = 16 * 1024;

  private Main() {}

  public static void main(String[] args) {
    int port = Integer.parseInt(System.getenv().getOrDefault("PORT", "8080"));
    createApp(BookStore.seeded()).start("0.0.0.0", port);
  }

  public static Javalin createApp(BookStore store) {
    Javalin app = Javalin.create(config -> config.showJavalinBanner = false);

    app.get("/health", ctx -> ctx.json(Map.of("status", "ok")));

    app.get("/books", ctx -> ctx.json(store.list()));

    app.get("/books/{id}", ctx -> {
      Optional<BookStore.Book> book = parseId(ctx.pathParam("id")).flatMap(store::get);
      if (book.isEmpty()) {
        error(ctx, HttpStatus.NOT_FOUND, "not_found");
        return;
      }
      ctx.json(book.get());
    });

    app.post("/books", ctx -> {
      JsonNode body = readJson(ctx);
      if (body == null || !body.isObject()) {
        error(ctx, HttpStatus.BAD_REQUEST, "validation_failed");
        return;
      }
      JsonNode title = body.get("title");
      JsonNode author = body.get("author");
      JsonNode stock = body.get("stock");
      if (!isNonBlankString(title) || !isNonBlankString(author) || !isIntBetween(stock, 0, 100_000)) {
        error(ctx, HttpStatus.BAD_REQUEST, "validation_failed");
        return;
      }
      BookStore.Book book = store.add(title.asText().trim(), author.asText().trim(), stock.asInt());
      ctx.status(HttpStatus.CREATED).json(book);
    });

    // Reabastecer: suma una cantidad entera (1..1000) al stock del libro.
    app.post("/books/{id}/restock", ctx -> {
      Optional<BookStore.Book> book = parseId(ctx.pathParam("id")).flatMap(store::get);
      if (book.isEmpty()) {
        error(ctx, HttpStatus.NOT_FOUND, "not_found");
        return;
      }
      JsonNode body = readJson(ctx);
      JsonNode quantity = body == null || !body.isObject() ? null : body.get("quantity");
      if (!isIntBetween(quantity, 1, 1000)) {
        error(ctx, HttpStatus.BAD_REQUEST, "validation_failed");
        return;
      }
      BookStore.Book current = book.get();
      ctx.json(store.save(current.withStock(current.stock() + quantity.asInt())));
    });

    // Rutas inexistentes: 404 en JSON. Errores inesperados: 500 sin detalles hacia el cliente.
    app.error(404, ctx -> error(ctx, HttpStatus.NOT_FOUND, "not_found"));
    app.exception(Exception.class, (e, ctx) -> error(ctx, HttpStatus.INTERNAL_SERVER_ERROR, "internal"));
    return app;
  }

  static void error(Context ctx, HttpStatus status, String code) {
    ctx.status(status).json(Map.of("error", code));
  }

  /** Cuerpo JSON o null si está vacío, es muy grande o está mal formado. */
  static JsonNode readJson(Context ctx) {
    byte[] raw = ctx.bodyAsBytes();
    if (raw.length == 0 || raw.length > MAX_BODY_BYTES) {
      return null;
    }
    try {
      return JSON.readTree(raw);
    } catch (Exception e) {
      return null;
    }
  }

  static boolean isNonBlankString(JsonNode node) {
    return node != null && node.isTextual() && !node.asText().isBlank();
  }

  static boolean isIntBetween(JsonNode node, int min, int max) {
    return node != null && node.isInt() && node.asInt() >= min && node.asInt() <= max;
  }

  static Optional<Long> parseId(String raw) {
    if (!raw.matches("[1-9][0-9]{0,8}")) {
      return Optional.empty();
    }
    return Optional.of(Long.parseLong(raw));
  }
}
