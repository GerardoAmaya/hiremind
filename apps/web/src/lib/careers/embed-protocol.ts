/**
 * Protocolo de alto automático entre la página insertada y el sitio que la contiene. Sin imports:
 * la página insertable lo carga en el cliente y debe pesar lo mínimo (sin zod ni @hiremind/shared).
 */
export const EMBED_MESSAGE_TYPE = 'hiremind:embed:height';
/** Límites del alto que acepta el snippet (px): ni un iframe invisible ni uno infinito. */
export const EMBED_HEIGHT_MIN = 240;
export const EMBED_HEIGHT_MAX = 20000;
/**
 * id del contenido medido. Es el <main> de la página insertable, que mide lo que su contenido (no
 * el viewport del iframe: <html> y el contenedor llevan alto mínimo de pantalla completa).
 */
export const EMBED_CONTENT_ID = 'hm-embed-content';
