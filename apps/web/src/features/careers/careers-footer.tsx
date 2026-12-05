'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { CANDIDATE_PRIVACY_PATH } from '@/lib/candidate/paths';

/**
 * Pie de la página de empleos. En /careers habla del proceso de una vacante; en el área de la
 * cuenta (/candidate/*) dice lo que es cierto para la cuenta (se guarda hasta que la borres y cada
 * empresa conserva sus aplicaciones) y enlaza a la sección de la cuenta en la política.
 */
export function CareersFooter() {
  const t = useTranslations('careers.chrome');
  const account = (usePathname() ?? '').startsWith('/candidate');
  return (
    <>
      <span>{account ? t('footerAccount') : t('footer')}</span>
      <Link
        href={account ? CANDIDATE_PRIVACY_PATH : '/privacy'}
        className="underline-offset-4 hover:text-foreground hover:underline"
      >
        {t('privacy')}
      </Link>
    </>
  );
}
