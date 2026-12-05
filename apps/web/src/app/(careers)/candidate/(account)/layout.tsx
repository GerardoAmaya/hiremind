import type { ReactNode } from 'react';
import { CandidateAccountShell } from '@/features/candidate-account/account-shell';

/** Páginas de la cuenta de candidato (el proxy ya filtró las visitas sin ninguna cookie). */
export default function CandidateAccountLayout({ children }: { readonly children: ReactNode }) {
  return <CandidateAccountShell>{children}</CandidateAccountShell>;
}
