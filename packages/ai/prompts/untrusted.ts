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

// Etiquetas que usan los prompts de calificación (F5), del banco de la defensa (F6) y del reto
// sobre el repo de la empresa (F4.6, <repo>, <file> y las HUs propias <stories>) para
// delimitar datos.
const GRADING_TAGS =
  /<(\/?)(diff|file|commits|tests|signals|challenge|deliverable|case|rubric|insights|traps|bugs|bug_report|job|written|review|submission|section|grade|questions|transcript|repo|stories|story|criterion)\b/gi;
// Control salvo salto de línea y tabulador (el código los necesita).
const CONTROL_EXCEPT_CODE_WHITESPACE = /(?:[\p{Zl}\p{Zp}]|[^\P{Cc}\n\t])+/gu;

/**
 * Código o texto del candidato dentro de un prompt de calificación. A diferencia de `blockData`
 * conserva `<` y `>` (genéricos de TypeScript, JSX, HTML), porque las citas del modelo se
 * verifican contra este mismo texto; solo neutraliza las etiquetas con las que el prompt delimita
 * los datos (el `<` pasa a `‹`), así el código no puede cerrar su bloque ni abrir otro.
 * Idempotente: la API verifica las citas contra `codeData(texto)`.
 */
export function codeData(value: string, maxLength = 200_000): string {
  return value
    .replace(/\r\n?/g, '\n')
    .replace(CONTROL_EXCEPT_CODE_WHITESPACE, ' ')
    .replace(GRADING_TAGS, '‹$1$2')
    .slice(0, maxLength);
}
