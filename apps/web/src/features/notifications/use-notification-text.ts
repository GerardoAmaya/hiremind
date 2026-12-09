'use client';

import { useTranslations } from 'next-intl';
import type { Notification } from '@hiremind/shared';

/** Texto de cada notificación a partir de datos estructurados (nunca HTML del servidor). */
export function useNotificationText() {
  const t = useTranslations('notifications');
  return {
    title(n: Notification): string {
      return t(`types.${n.type}.title`, {
        candidate: n.params.candidateName ?? t('unknownCandidate'),
        job: n.params.jobTitle ?? t('unknownJob'),
        stage: t(`stages.${n.params.stage ?? 'report'}`),
      });
    },
    label(n: Notification): string {
      return t(`types.${n.type}.label`);
    },
  };
}
