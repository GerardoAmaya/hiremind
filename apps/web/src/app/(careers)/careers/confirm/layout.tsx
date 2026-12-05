import type { ReactNode } from 'react';
import { CareersChrome } from '@/features/careers/careers-chrome';

/** Ruta genérica de careers (sin empresa): la barra de HireMind con idioma, tema y cuenta. */
export default function GenericCareersLayout({ children }: { children: ReactNode }) {
  return <CareersChrome>{children}</CareersChrome>;
}
