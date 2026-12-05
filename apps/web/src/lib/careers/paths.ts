/**
 * Rutas públicas de la página de empleos. Módulo sin dependencias (ni zod ni el cliente de la API)
 * para que las tarjetas del cliente no arrastren nada más.
 */
const seg = encodeURIComponent;

/** Ruta pública de la página de empleos de una empresa (y de un puesto). */
export function careersPath(slug: string, jobId?: string): string {
  return jobId ? `/careers/${seg(slug)}/${seg(jobId)}` : `/careers/${seg(slug)}`;
}
