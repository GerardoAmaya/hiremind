import {
  CANDIDATE_CV_LANGUAGES,
  chooseCvLanguage,
  cvLanguagesOf,
  type CandidateAccountProfile,
  type CandidateSession,
  type DocumentLanguage,
  type Locale,
} from '@hiremind/shared';

/** Casillas de CV de la cuenta, en orden fijo: español e inglés. */
export const CV_SLOTS = CANDIDATE_CV_LANGUAGES;

/**
 * Casilla que propone "Usar también este PDF como mi CV": el idioma que detectó la IA; si no es
 * español ni inglés (u otro), el idioma de la cuenta. La persona puede cambiarla antes de guardar.
 */
export function importCvSlot(documentLanguage: DocumentLanguage, accountLocale: Locale): Locale {
  return documentLanguage === 'es' || documentLanguage === 'en' ? documentLanguage : accountLocale;
}

/**
 * Qué CV sale en "Aplicar con mi perfil" (misma regla que la API, chooseCvLanguage):
 * - none:     la cuenta no tiene CV;
 * - choice:   tiene los dos; va el del idioma de la vacante salvo que la persona elija el otro;
 * - match:    solo tiene el del idioma de la vacante;
 * - fallback: solo tiene el del otro idioma (se avisa con claridad).
 */
export type ApplyCvPlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'choice' | 'match' | 'fallback'; readonly language: Locale };

export function applyCvPlan(
  available: readonly Locale[],
  jobLanguage: Locale,
  picked?: Locale | null,
): ApplyCvPlan {
  const both = CV_SLOTS.every((language) => available.includes(language));
  if (both) {
    const language = chooseCvLanguage(available, jobLanguage, picked ?? undefined) ?? jobLanguage;
    return { kind: 'choice', language };
  }
  const language = chooseCvLanguage(available, jobLanguage);
  if (language === null) return { kind: 'none' };
  return { kind: language === jobLanguage ? 'match' : 'fallback', language };
}

/** La sesión que pinta la cabecera, al día con el perfil recién guardado (CV incluidos). */
export function sessionAccountOf(profile: CandidateAccountProfile): CandidateSession['account'] {
  const cvLanguages = cvLanguagesOf(profile.cvs);
  return {
    id: profile.id,
    email: profile.email,
    name: profile.name,
    locale: profile.locale,
    hasCv: cvLanguages.length > 0,
    cvLanguages,
    photoUrl: profile.photo?.url ?? null,
  };
}
