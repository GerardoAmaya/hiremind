import { z } from 'zod';
import { CAREERS_EVENT_TYPE_VALUES } from './enum-values.js';

/**
 * Métricas de la página de empleos: analítica de primera parte que respeta la privacidad.
 *
 * - Sin cookies, sin scripts de terceros, sin IP ni datos personales guardados: solo contadores
 *   diarios agregados por empresa, día (UTC) y vacante.
 * - El navegador manda un beacon (navigator.sendBeacon o fetch keepalive) al ver la página de la
 *   empresa o de una vacante y al empezar a llenar el formulario. Con Do Not Track o Global
 *   Privacy Control no se manda nada (y la API tampoco lo cuenta si llega).
 * - "Enviadas" y "confirmadas" las cuenta la API al crear y confirmar la aplicación (no dependen
 *   del navegador).
 *
 * Público (sin sesión, limitado por IP):
 * - POST /v1/careers/:orgSlug/events   body careersEvent -> 204 SIEMPRE que el cuerpo sea válido
 *        (contado, ignorado por bot/DNT/GPC/prefetch o con una vacante que no es pública: la misma
 *        respuesta, sin oráculo). 400 con un cuerpo fuera de la lista blanca.
 *
 * Empresa (cookie hm_at, OWNER o RECRUITER; anti-BOLA por :orgId):
 * - GET /v1/orgs/:orgId/careers/metrics?days=7|30|90  -> 200 careersMetrics
 */

/** Eventos que puede mandar el navegador. Enviadas y confirmadas solo las cuenta el servidor. */
export const careersEventTypeSchema = z.enum(CAREERS_EVENT_TYPE_VALUES);
export type CareersEventType = z.infer<typeof careersEventTypeSchema>;

/** Tope del cuerpo del beacon (bytes): un objeto con dos campos cortos. */
export const CAREERS_EVENT_MAX_BYTES = 256;

/**
 * Beacon de la página pública. Sin jobId es una visita a la página de la empresa; con jobId, a la
 * vacante. "Empezó a aplicar" siempre lleva la vacante. Lista blanca estricta.
 */
export const careersEventSchema = z
  .strictObject({
    type: careersEventTypeSchema,
    jobId: z.uuid().optional(),
  })
  .refine((event) => event.type !== 'apply_start' || event.jobId !== undefined, {
    path: ['jobId'],
    error: 'apply_start needs a jobId',
  });
export type CareersEvent = z.infer<typeof careersEventSchema>;

/** Ventanas del panel de métricas (días). */
export const CAREERS_METRICS_RANGES = [7, 30, 90] as const;
export type CareersMetricsRange = (typeof CAREERS_METRICS_RANGES)[number];

export const careersMetricsQuerySchema = z.strictObject({
  days: z
    .enum(['7', '30', '90'])
    .default('30')
    .transform((value) => Number(value) as CareersMetricsRange),
});
export type CareersMetricsQuery = z.output<typeof careersMetricsQuerySchema>;

/**
 * Retención de los contadores: 13 meses (alcanza para comparar contra el mismo mes del año
 * anterior). Son agregados sin datos personales; el barrido de careers borra lo más viejo.
 */
export const CAREERS_METRICS_RETENTION_DAYS = 396;

/** Embudo de una vacante (o de la suma de todas). */
export const careersFunnelSchema = z.object({
  /** Visitas a la página de la vacante. */
  views: z.number().int().min(0),
  /** Personas que abrieron el formulario o empezaron a llenarlo. */
  applyStarts: z.number().int().min(0),
  /** Aplicaciones enviadas (como invitado o con la cuenta de candidato). */
  submissions: z.number().int().min(0),
  /** Aplicaciones con el correo confirmado (las que llegan a la bandeja). */
  confirmations: z.number().int().min(0),
});
export type CareersFunnel = z.infer<typeof careersFunnelSchema>;

export const careersMetricsTotalsSchema = careersFunnelSchema.extend({
  /** Visitas a la página de la empresa (la lista de vacantes). */
  companyViews: z.number().int().min(0),
});
export type CareersMetricsTotals = z.infer<typeof careersMetricsTotalsSchema>;

export const careersMetricsSchema = z.object({
  days: z.union([z.literal(7), z.literal(30), z.literal(90)]),
  /** Primer y último día de la ventana (UTC, incluidos). */
  from: z.iso.date(),
  to: z.iso.date(),
  totals: careersMetricsTotalsSchema,
  /** La ventana anterior del mismo largo, para la variación. */
  previous: careersMetricsTotalsSchema,
  /** Un punto por día, sin huecos (los días sin actividad van en cero). */
  series: z.array(careersMetricsTotalsSchema.extend({ day: z.iso.date() })),
  /** Por vacante con actividad en la ventana o publicada hoy, de más a menos visitas. */
  jobs: z.array(
    careersFunnelSchema.extend({
      jobId: z.uuid(),
      title: z.string(),
      published: z.boolean(),
    }),
  ),
});
export type CareersMetrics = z.infer<typeof careersMetricsSchema>;

/** Tasa de conversión en porcentaje entero (null si no hay base). */
export function conversionRate(part: number, base: number): number | null {
  if (base <= 0) return null;
  return Math.round((Math.min(part, base) / base) * 100);
}
