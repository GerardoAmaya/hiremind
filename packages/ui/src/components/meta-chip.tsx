import type { ReactNode } from 'react';
import { cn } from '../cn';
import { Icon, type IconName } from './icons';

export interface MetaChipProps {
  readonly icon: IconName;
  /** Qué dato es ("Modalidad"); queda para lectores de pantalla. */
  readonly label: string;
  readonly children: ReactNode;
  readonly tone?: 'neutral' | 'amber';
  readonly className?: string | undefined;
}

/**
 * Dato corto de una vacante (modalidad, contrato, ubicación): ícono, valor visible y el nombre del
 * dato para lectores de pantalla. Texto en caja normal, nunca solo color.
 */
export function MetaChip({ icon, label, children, tone = 'neutral', className }: MetaChipProps) {
  return (
    <span
      className={cn(
        'inline-flex min-h-7 items-center gap-1.5 border px-2 py-0.5 text-sm',
        tone === 'amber' ? 'border-amber/60 text-foreground' : 'border-border text-text-2',
        className,
      )}
    >
      <Icon
        name={icon}
        size={14}
        className={tone === 'amber' ? 'text-amber-text' : 'text-text-3'}
      />
      <span className="sr-only">{label}: </span>
      {children}
    </span>
  );
}
