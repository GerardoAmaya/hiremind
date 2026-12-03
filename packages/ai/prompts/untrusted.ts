/**
 * Utilidades para meter datos no confiables (CV, transcripción, descripción de la vacante) dentro
 * de un prompt sin que puedan escaparse de su bloque delimitado.
 */

// Caracteres de control y separadores de línea/párrafo Unicode.
const CONTROL_OR_SEPARATOR = /[\p{Cc}\p{Zl}\p{Zp}]+/gu;
// Igual, pero sin el salto de línea (para bloques multilínea).
const CONTROL_EXCEPT_NEWLINE = /(?:[\p{Zl}\p{Zp}]|[^\P{Cc}\n])+/gu;

/**
 * Deja el texto en una sola línea y sin `<` ni `>`: así no puede cerrar la etiqueta que lo
 * envuelve ni fingir una línea nueva del prompt (p. ej. un "[12] interviewer:" inventado).
 */
export function inlineData(value: string, maxLength = 2_000): string {
  return value
    .replace(/[<>]/g, ' ')
    .replace(CONTROL_OR_SEPARATOR, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLength);
}

/**
 * Bloque multilínea (descripción de la vacante): conserva los saltos de línea, pero sin `<` ni `>`
 * ni caracteres de control.
 */
export function blockData(value: string, maxLength = 8_000): string {
  return value
    .replace(/[<>]/g, ' ')
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_EXCEPT_NEWLINE, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, maxLength);
}
