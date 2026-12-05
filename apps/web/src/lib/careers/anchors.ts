/**
 * Anclas de la página de empleos. Viven en un módulo común (no en uno 'use client'): exportadas desde
 * un módulo de cliente, en el servidor serían referencias de cliente y no cadenas.
 */

/** Secciones de la página de la empresa (también las enlaza el índice del masthead). */
export const CAREERS_SECTION_IDS = {
  roles: 'vacantes',
  process: 'proceso',
  benefits: 'beneficios',
  company: 'empresa',
} as const;
/** Panel de aplicación en la ficha. */
export const APPLY_ANCHOR = 'apply';
/** Título (h1) de la ficha: cuando sube bajo la barra, la barra lo repite. */
export const JOB_TITLE_ID = 'job-title';
/** Explicador de la entrevista por voz (sección Proceso). */
export const AI_INTERVIEW_ID = 'entrevista-ia';
