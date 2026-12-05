'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState } from 'react';
import { Icon, Modal } from '@hiremind/ui';
import { CandidateMenu } from '@/features/candidate-account/candidate-menu';
import { LocaleSwitch } from '@/features/auth/locale-switch';
import { ThemePreferenceSwitch } from '@/features/theme/theme-preference';

/** Desde sm el panel flota bajo el botón; por debajo, es una hoja inferior (Modal). */
const POPOVER_QUERY = '(min-width: 40rem)';

/**
 * Preferencias de la página de empleos en un solo botón (deslizadores): tema e idioma. En escritorio
 * es un panel flotante (patrón de divulgación: Esc y clic fuera cierran y el foco vuelve al botón);
 * en móvil, una hoja inferior modal que además trae la entrada a la cuenta de candidato (en la barra
 * de 390 px solo caben la marca, el nombre, el botón principal y este).
 */
export function CareersPrefsMenu({ hint }: { readonly hint: boolean }) {
  const t = useTranslations('careers.masthead');
  const [open, setOpen] = useState<'popover' | 'sheet' | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const titleId = useId();

  useEffect(() => {
    if (open !== 'popover') return;
    const onPointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(null);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(null);
      buttonRef.current?.focus();
    };
    document.addEventListener('pointerdown', onPointer);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('pointerdown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const toggle = () => {
    if (open !== null) {
      setOpen(null);
      return;
    }
    const wide =
      typeof window.matchMedia !== 'function' || window.matchMedia(POPOVER_QUERY).matches;
    setOpen(wide ? 'popover' : 'sheet');
  };

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={buttonRef}
        type="button"
        aria-expanded={open !== null}
        aria-controls={open === 'popover' ? panelId : undefined}
        aria-haspopup={open === 'sheet' ? 'dialog' : undefined}
        onClick={toggle}
        className="inline-flex size-9 items-center justify-center border border-border text-text-2 transition-colors duration-150 ease-hm-out hover:border-control hover:text-foreground aria-expanded:border-control aria-expanded:text-foreground"
      >
        <Icon name="sliders" size={16} label={t('prefs')} />
      </button>
      {open === 'popover' ? (
        <div
          id={panelId}
          role="group"
          aria-label={t('prefsTitle')}
          className="hm-pop-in absolute right-0 top-full z-50 mt-2 w-64 space-y-4 border border-border bg-panel p-4 shadow-hm-pop"
        >
          <PrefsBody />
        </div>
      ) : null}
      <Modal
        open={open === 'sheet'}
        onClose={() => {
          setOpen(null);
        }}
        labelledBy={titleId}
        placement="sheet"
      >
        <div className="flex items-center justify-between gap-4 border-b border-border px-5 py-4">
          <h2 id={titleId} className="font-condensed text-xl font-medium">
            {t('prefsTitle')}
          </h2>
          <button
            type="button"
            onClick={() => {
              setOpen(null);
            }}
            className="inline-flex size-10 items-center justify-center text-text-2 hover:text-foreground"
          >
            <Icon name="close" size={18} label={t('close')} />
          </button>
        </div>
        <div className="space-y-5 px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-5">
          <PrefsBody />
          <div className="space-y-2 border-t border-border pt-5">
            <p className="label-mono text-text-2">{t('account')}</p>
            <CandidateMenu hint={hint} inline />
          </div>
        </div>
      </Modal>
    </div>
  );
}

function PrefsBody() {
  return (
    <>
      <ThemePreferenceSwitch />
      <LocaleSwitch className="w-full" />
    </>
  );
}
