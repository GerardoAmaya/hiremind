import { caseAnswerKeySchema, type CaseAnswerKey } from '@hiremind/shared';
import { decryptHiddenTests, encryptHiddenTests } from '@hiremind/shared/node';

/**
 * Clave de respuestas de un CASE, cifrada con el mismo formato que los tests ocultos (AES-256-GCM
 * con HIDDEN_TESTS_KEY y el id del reto como AAD: un blob no se puede mover de un reto a otro).
 */

/** Ruta fija de la clave dentro del paquete cifrado. */
export const CASE_KEY_FILE = 'answer-key.json';

/** Semilla del dataset en modo fixture: las soluciones de demo-solutions/ dependen de ella. */
export const FIXTURE_CASE_SEED = 20_261_031;

export function encryptCaseKey(key: CaseAnswerKey, hiddenKey: string, challengeId: string): string {
  return encryptHiddenTests(
    [{ path: CASE_KEY_FILE, content: JSON.stringify(key) }],
    hiddenKey,
    challengeId,
  );
}

/** Descifra la clave. null si no hay clave o llave, o si el blob no corresponde al reto. */
export function decryptCaseKey(
  cipher: string | null,
  hiddenKey: string | undefined,
  challengeId: string,
): CaseAnswerKey | null {
  if (cipher === null || hiddenKey === undefined) return null;
  try {
    const file = decryptHiddenTests(cipher, hiddenKey, challengeId).find(
      (f) => f.path === CASE_KEY_FILE,
    );
    if (file === undefined) return null;
    const parsed = caseAnswerKeySchema.safeParse(JSON.parse(file.content));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}
