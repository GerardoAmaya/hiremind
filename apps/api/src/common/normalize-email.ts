/** Mismo criterio que la base (lower(btrim(email))): mayúsculas y espacios no cuentan. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}
