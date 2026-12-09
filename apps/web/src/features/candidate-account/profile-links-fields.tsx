'use client';

import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { TextField } from '@hiremind/ui';
import {
  joinLinkSlots,
  LINK_SLOTS,
  splitLinkSlots,
  type LinkSlots,
} from '@/lib/candidate/profile-form';

const PLACEHOLDER: Record<keyof LinkSlots, string> = {
  github: 'https://github.com/…',
  linkedin: 'https://www.linkedin.com/in/…',
  portfolio: 'https://…',
};

/**
 * Enlaces del perfil en tres campos fijos (GitHub, LinkedIn y portafolio), siempre visibles. El
 * perfil sigue guardando una lista de hasta 3 enlaces: aquí solo se reparten por dominio para
 * mostrarlos y se vuelven a juntar al escribir. Los campos guardan su propio texto mientras se
 * escribe (un enlace a medias no salta de casilla) y se vuelven a repartir cuando la lista cambia
 * desde fuera (perfil cargado o propuesta del CV aplicada).
 */
export function ProfileLinksFields({
  id,
  values,
  onChange,
  error,
}: {
  id: string;
  values: readonly string[];
  onChange: (links: string[]) => void;
  error?: string | undefined;
}) {
  const t = useTranslations('candidateAccount.profile');
  const [slots, setSlots] = useState<LinkSlots>(() => splitLinkSlots(values));
  // La lista cambió sin pasar por estos campos: se reparte de nuevo (patrón de estado derivado).
  const [synced, setSynced] = useState(values);
  if (synced !== values) {
    setSynced(values);
    if (joinLinkSlots(slots).join('\n') !== values.join('\n')) setSlots(splitLinkSlots(values));
  }

  return (
    <div className="space-y-4">
      {LINK_SLOTS.map((slot, index) => (
        <TextField
          key={slot}
          id={`${id}-${slot}`}
          type="url"
          inputMode="url"
          autoComplete="url"
          label={t(`links.${slot}`)}
          placeholder={PLACEHOLDER[slot]}
          value={slots[slot]}
          maxLength={400}
          onChange={(event) => {
            const next = { ...slots, [slot]: event.target.value };
            setSlots(next);
            const joined = joinLinkSlots(next);
            setSynced(joined);
            onChange(joined);
          }}
          {...(index === LINK_SLOTS.length - 1 ? { hint: t('linksHint') } : {})}
          {...(error !== undefined && index === LINK_SLOTS.length - 1 ? { error } : {})}
        />
      ))}
    </div>
  );
}
