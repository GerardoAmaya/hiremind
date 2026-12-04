import { test } from '@playwright/test';

/** Catálogo de IDs: OWASP Top 10 (2021) y OWASP API Security Top 10 (2023). */
export const OWASP_CATALOG = {
  'A01:2021': 'Broken Access Control',
  'A02:2021': 'Cryptographic Failures',
  'A03:2021': 'Injection',
  'A04:2021': 'Insecure Design',
  'A05:2021': 'Security Misconfiguration',
  'A06:2021': 'Vulnerable and Outdated Components',
  'A07:2021': 'Identification and Authentication Failures',
  'A08:2021': 'Software and Data Integrity Failures',
  'A09:2021': 'Security Logging and Monitoring Failures',
  'A10:2021': 'Server-Side Request Forgery',
  'API1:2023': 'Broken Object Level Authorization',
  'API2:2023': 'Broken Authentication',
  'API3:2023': 'Broken Object Property Level Authorization',
  'API4:2023': 'Unrestricted Resource Consumption',
  'API5:2023': 'Broken Function Level Authorization',
  'API6:2023': 'Unrestricted Access to Sensitive Business Flows',
  'API7:2023': 'Server Side Request Forgery',
  'API8:2023': 'Security Misconfiguration',
  'API9:2023': 'Improper Inventory Management',
  'API10:2023': 'Unsafe Consumption of APIs',
} as const;

export type OwaspId = keyof typeof OWASP_CATALOG;

/** Etiqueta la prueba con sus IDs OWASP (el reporter los agrupa). */
export function owasp(...ids: OwaspId[]): { annotation: { type: string; description: string } } {
  return { annotation: { type: 'owasp', description: ids.join(',') } };
}

/** Deja evidencia legible en el informe (sin secretos: solo códigos y nombres de cabeceras). */
export function evidence(text: string): void {
  test.info().annotations.push({ type: 'evidence', description: text });
}
