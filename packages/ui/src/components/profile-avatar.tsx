'use client';

import { useState } from 'react';
import { cn } from '../cn';

const sizes = {
  /** Botón del menú de la cabecera (ocupa el alto del botón). */
  xs: { box: 'size-9', text: 'text-xs', px: 36 },
  /** Fila de identidad del panel "Aplicar con mi perfil". */
  sm: { box: 'size-10', text: 'text-sm', px: 40 },
  /** Riel de la cuenta. */
  md: { box: 'size-12 lg:size-14', text: 'text-base', px: 56 },
  /** Vista previa en "Mi perfil". */
  lg: { box: 'size-24 sm:size-28', text: 'text-3xl', px: 112 },
} as const;

export type ProfileAvatarSize = keyof typeof sizes;

export interface ProfileAvatarProps {
  /** Iniciales de respaldo (máx. 2). */
  readonly initials: string;
  /**
   * URL de la foto (firmada y corta, o blob: de una vista previa). Sin foto, o si no carga (la URL
   * venció), se ven las iniciales.
   */
  readonly src?: string | null | undefined;
  readonly size?: ProfileAvatarSize;
  /** Con marco fino (riel, perfil) o sin él (dentro de un botón que ya tiene borde). */
  readonly framed?: boolean;
  /**
   * Texto alternativo. Por defecto vacío: el avatar acompaña al nombre visible y es decorativo.
   */
  readonly alt?: string;
  /** La foto no cargó (p. ej. la URL firmada venció): sirve para pedir una nueva. */
  readonly onError?: ((src: string) => void) | undefined;
  readonly className?: string | undefined;
}

/**
 * Avatar de la persona candidata: cuadrado (Mission Control: esquinas rectas, línea fina, cian del
 * candidato) con su foto o sus iniciales. La foto la ve solo la propia persona. Sin animación: no
 * depende de prefers-reduced-motion.
 */
export function ProfileAvatar({
  initials,
  src,
  size = 'md',
  framed = true,
  alt = '',
  onError,
  className,
}: ProfileAvatarProps) {
  const s = sizes[size];
  // La URL que falló: si cambia (otra foto o URL renovada) se vuelve a intentar sin efectos.
  const [failed, setFailed] = useState<string | null>(null);
  const showPhoto = typeof src === 'string' && src !== '' && failed !== src;
  return (
    <span
      aria-hidden={alt === '' ? true : undefined}
      role={alt !== '' && !showPhoto ? 'img' : undefined}
      aria-label={alt !== '' && !showPhoto ? alt : undefined}
      data-avatar={showPhoto ? 'photo' : 'initials'}
      className={cn(
        'relative inline-flex shrink-0 items-center justify-center overflow-hidden bg-candidate/10 font-mono font-medium text-candidate',
        framed && 'border border-candidate/60',
        s.box,
        s.text,
        className,
      )}
    >
      {showPhoto ? (
        <img
          src={src}
          alt={alt}
          width={s.px}
          height={s.px}
          decoding="async"
          // La foto es privada: no se manda Referer a R2.
          referrerPolicy="no-referrer"
          draggable={false}
          onError={() => {
            setFailed(src);
            onError?.(src);
          }}
          className="size-full object-cover"
        />
      ) : (
        initials
      )}
    </span>
  );
}
