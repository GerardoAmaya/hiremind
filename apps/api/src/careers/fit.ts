import type { ApplicationFit, CandidateProfile, JobLevel } from '@hiremind/shared';

const LEVEL_RANK: Record<JobLevel, number> = { JUNIOR: 0, MID: 1, SENIOR: 2 };

/** Normaliza una habilidad para comparar ("Node.js" ~ "nodejs", "TypeScript " ~ "typescript"). */
export function normalizeSkill(value: string): string {
  return value
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9+#]/g, '');
}

/**
 * Señal de ajuste heurística (sin IA, sin costo): qué elementos del stack de la vacante aparecen
 * en las habilidades del perfil ya extraído y cómo se compara la seniority con el nivel pedido.
 * Sin perfil no hay señal (null): nunca se inventa.
 */
export function computeFit(
  job: { stack: readonly string[]; level: JobLevel },
  profile: CandidateProfile | null,
): ApplicationFit | null {
  if (profile === null) return null;
  const skills = new Set(profile.skills.map(normalizeSkill).filter((s) => s.length > 0));
  const matchedSkills = job.stack.filter((item) => {
    const key = normalizeSkill(item);
    return key.length > 0 && skills.has(key);
  });
  const diff = LEVEL_RANK[profile.seniority] - LEVEL_RANK[job.level];
  return {
    matchedSkills,
    stackSize: job.stack.length,
    seniority: diff === 0 ? 'match' : diff < 0 ? 'below' : 'above',
  };
}
