import { CV_MAX_BYTES } from '@hiremind/shared';
import type { Tx } from '../db/db.service.js';

/**
 * Reconciliación del CV único obsoleto ("CandidateAccount"."cvKey") con "CandidateAccountCv".
 *
 * El relleno de la migración corre una sola vez. Mientras la versión anterior de la API sigue
 * sirviendo (ventana del despliegue o un rollback en Cloud Run), esa versión reemplaza el CV
 * escribiendo solo "cvKey" y borra el objeto anterior de R2, que puede ser justo la llave que
 * guarda "CandidateAccountCv". Aquí, si "cvKey" es de la cuenta, no está en ningún CV y es más
 * nuevo que el CV del idioma de la cuenta (o ese CV no existe), pasa a ser ese CV.
 *
 * Corre dentro de una transacción con RLS de la cuenta. Devuelve las llaves de R2 que quedaron sin
 * referencia (el llamador las borra fuera de la transacción, sin fallar si no se puede), o null si
 * la cuenta no existe.
 */
export async function adoptLegacyCv(tx: Tx, accountId: string): Promise<string[] | null> {
  const account = await tx.candidateAccount.findUnique({
    where: { id: accountId },
    select: {
      locale: true,
      cvKey: true,
      cvSizeBytes: true,
      cvUploadedAt: true,
      updatedAt: true,
      cvs: { select: { id: true, language: true, key: true, uploadedAt: true } },
    },
  });
  if (account === null) return null;
  const { cvKey, cvSizeBytes } = account;
  if (cvKey === null || account.cvs.some((cv) => cv.key === cvKey)) return [];
  // Las mismas condiciones que el relleno y el CHECK de la tabla.
  if (!cvKey.startsWith(`candidate-accounts/${accountId}/`) || cvKey.length > 512) return [];
  if (cvSizeBytes === null || cvSizeBytes < 1 || cvSizeBytes > CV_MAX_BYTES) return [];
  const uploadedAt = account.cvUploadedAt ?? account.updatedAt;
  const slot = account.cvs.find((cv) => cv.language === account.locale);
  if (slot === undefined) {
    await tx.candidateAccountCv.createMany({
      data: [
        {
          candidateAccountId: accountId,
          language: account.locale,
          key: cvKey,
          sizeBytes: cvSizeBytes,
          uploadedAt,
        },
      ],
      skipDuplicates: true,
    });
    return [];
  }
  // Un "cvKey" más viejo que el CV nuevo no se toca (el borrado de la cuenta igual lo purga).
  if (slot.uploadedAt.getTime() >= uploadedAt.getTime()) return [];
  const swapped = await tx.candidateAccountCv.updateMany({
    where: { id: slot.id, key: slot.key },
    data: { key: cvKey, sizeBytes: cvSizeBytes, uploadedAt },
  });
  return swapped.count === 1 ? [slot.key] : [];
}
