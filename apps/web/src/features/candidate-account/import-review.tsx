'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import type { CandidateCvs, CandidateProfileProposal, Locale } from '@hiremind/shared';
import { Button, Checkbox, Icon, SegmentedControl, cn } from '@hiremind/ui';
import { CV_SLOTS, importCvSlot } from '@/lib/candidate/cv-slots';
import {
  isListField,
  proposalRows,
  type ProfileField,
  type ProfileFormState,
  type ProposalValue,
} from '@/lib/candidate/profile-form';

export interface ImportReviewProps {
  readonly fileName: string;
  readonly form: ProfileFormState;
  readonly proposal: CandidateProfileProposal;
  /** CV guardados por idioma: si la casilla propuesta está vacía, "usar este PDF" viene marcado. */
  readonly cvs: CandidateCvs;
  /** Idioma de la cuenta: casilla propuesta cuando el PDF no está en español ni en inglés. */
  readonly accountLocale: Locale;
  readonly onApply: (
    drafts: Partial<Record<ProfileField, ProposalValue>>,
    selected: ReadonlySet<ProfileField>,
    cvLanguage: Locale | null,
  ) => void;
  readonly onDiscard: () => void;
}

/**
 * Mismo borde y foco que TextField/TextArea del sistema de diseño (borde de control ≥ 3:1 y barra
 * interior de 2 px al enfocar); el cian del candidato queda solo en el fondo de la fila.
 */
const DRAFT_CONTROL =
  'min-w-0 flex-1 border border-control bg-inset px-2.5 text-inset-foreground transition-[border-color,box-shadow] duration-150 ease-hm-out focus:border-ring focus:shadow-[inset_2px_0_0_var(--ring)] focus:outline-none disabled:opacity-50';

const toLines = (value: string) =>
  value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

/**
 * Revisión de la propuesta como un diff: por campo, lo que hay ahora (−) y lo que propone la IA
 * (+), editable. Solo vienen marcados los campos que cambian algo; "Pasar al formulario" no
 * guarda: la persona revisa y guarda con su propio clic.
 */
export function ImportReview({
  fileName,
  form,
  proposal,
  cvs,
  accountLocale,
  onApply,
  onDiscard,
}: ImportReviewProps) {
  const t = useTranslations('candidateAccount.importer');
  const tcv = useTranslations('candidateAccount.cv');
  const tf = useTranslations('candidateAccount.profile.fields');
  const uid = useId();
  const rows = useMemo(() => proposalRows(form, proposal), [form, proposal]);
  const [selected, setSelected] = useState<Set<ProfileField>>(
    () => new Set(rows.filter((row) => row.changed).map((row) => row.field)),
  );
  // Borradores como texto (las listas, una por línea) para editar sin perder saltos de línea.
  const [drafts, setDrafts] = useState<Record<ProfileField, string>>(
    () =>
      Object.fromEntries(
        rows.map((row) => [
          row.field,
          Array.isArray(row.proposed) ? row.proposed.join('\n') : row.proposed,
        ]),
      ) as Record<ProfileField, string>,
  );
  // Casilla de CV: la del idioma que detectó la IA (u otro -> el de la cuenta); se puede cambiar.
  const [cvSlot, setCvSlot] = useState<Locale>(() =>
    importCvSlot(proposal.documentLanguage, accountLocale),
  );
  const [useAsCv, setUseAsCv] = useState(() => cvs[cvSlot] === undefined);
  const slotName = tcv('slotName', { language: cvSlot });
  const heading = useRef<HTMLHeadingElement>(null);
  // Al abrir la revisión, el botón "Importar" desaparece: el foco pasa al título de la revisión
  // para que el teclado y el lector de pantalla lleguen a lo que hay que decidir.
  useEffect(() => {
    heading.current?.focus();
  }, []);
  const found = rows.filter((row) => !emptyValue(row.proposed)).length;

  const toggle = (field: ProfileField, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(field);
      else next.delete(field);
      return next;
    });
  };

  const apply = () => {
    const values: Partial<Record<ProfileField, ProposalValue>> = {};
    for (const row of rows) {
      values[row.field] = isListField(row.field) ? toLines(drafts[row.field]) : drafts[row.field];
    }
    onApply(values, selected, useAsCv ? cvSlot : null);
  };

  return (
    <section
      aria-labelledby={`${uid}-title`}
      className="border border-candidate/45 bg-panel"
      data-testid="import-review"
    >
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-inset px-5 py-3">
        <h2
          ref={heading}
          id={`${uid}-title`}
          tabIndex={-1}
          className="flex min-w-0 items-center gap-3 focus:outline-none"
        >
          <Icon name="file" className="shrink-0 text-candidate" />
          <span className="font-condensed text-xl font-medium">{t('reviewTitle')}</span>
          <span className="truncate font-mono text-xs text-text-3">{fileName}</span>
        </h2>
        <p className="font-mono text-xs text-text-3">{t('foundCount', { n: found })}</p>
      </header>
      <p className="px-5 pt-4 text-sm text-text-2">{t('reviewLead')}</p>

      <ol className="divide-y divide-border">
        {rows.map((row) => {
          const label = tf(row.field);
          const missing = emptyValue(row.proposed);
          const on = selected.has(row.field);
          const inputId = `${uid}-${row.field}`;
          return (
            <li key={row.field} className={cn('grid gap-3 px-5 py-4', on && 'bg-candidate/[0.04]')}>
              <Checkbox
                id={`${inputId}-use`}
                checked={on}
                disabled={missing}
                onChange={(event) => {
                  toggle(row.field, event.target.checked);
                }}
                label={<span className="font-medium">{label}</span>}
              />
              <div className="grid gap-1.5 pl-8 font-mono text-sm">
                <p className="flex gap-3 text-text-3">
                  <span aria-hidden className="w-3 shrink-0 select-none text-fail/80">
                    −
                  </span>
                  <span className="sr-only">{t('now')}: </span>
                  <span className={cn('min-w-0 break-words', on && !missing && 'line-through')}>
                    {display(row.current) || t('empty')}
                  </span>
                </p>
                {missing ? (
                  <p className="flex gap-3 text-text-3">
                    <span aria-hidden className="w-3 shrink-0 select-none">
                      ·
                    </span>
                    <span className="font-sans italic">{t('notFound')}</span>
                  </p>
                ) : (
                  <div className="flex gap-3">
                    <span aria-hidden className="w-3 shrink-0 select-none pt-2 text-candidate">
                      +
                    </span>
                    <label htmlFor={inputId} className="sr-only">
                      {t('proposedFor', { field: label })}
                    </label>
                    {row.field === 'summary' || isListField(row.field) ? (
                      <textarea
                        id={inputId}
                        rows={
                          row.field === 'summary'
                            ? 5
                            : Math.max(2, toLines(drafts[row.field]).length)
                        }
                        value={drafts[row.field]}
                        disabled={!on}
                        onChange={(event) => {
                          setDrafts((prev) => ({ ...prev, [row.field]: event.target.value }));
                        }}
                        className={cn(DRAFT_CONTROL, 'resize-y py-2')}
                      />
                    ) : (
                      <input
                        id={inputId}
                        value={drafts[row.field]}
                        disabled={!on}
                        onChange={(event) => {
                          setDrafts((prev) => ({ ...prev, [row.field]: event.target.value }));
                        }}
                        className={cn(DRAFT_CONTROL, 'h-10')}
                      />
                    )}
                  </div>
                )}
                {isListField(row.field) && !missing ? (
                  <p className="pl-6 font-sans text-xs text-text-3">{t('onePerLine')}</p>
                ) : null}
              </div>
            </li>
          );
        })}
      </ol>

      <div className="space-y-5 border-t border-border px-5 py-5">
        <div className="space-y-3">
          <Checkbox
            id={`${uid}-cv`}
            checked={useAsCv}
            onChange={(event) => {
              setUseAsCv(event.target.checked);
            }}
            label={t('useAsCv')}
            detail={
              cvs[cvSlot] === undefined
                ? t('useAsCvNew', { slot: slotName })
                : t('useAsCvReplace', { slot: slotName })
            }
          />
          {/* El idioma solo se elige si el PDF se va a guardar como CV. */}
          {useAsCv ? (
            <div className="space-y-1.5 pl-8">
              <SegmentedControl
                name={`${uid}-cv-slot`}
                legend={t('useAsCvSlot')}
                size="sm"
                value={cvSlot}
                describedBy={`${uid}-cv-detected`}
                onChange={(value: Locale) => {
                  setCvSlot(value);
                }}
                options={CV_SLOTS.map((language) => ({
                  value: language,
                  label: tcv('languageName', { language }),
                }))}
                className="max-w-sm"
              />
              <p id={`${uid}-cv-detected`} className="text-xs text-text-3">
                {t('detectedLanguage', { language: proposal.documentLanguage })}
              </p>
            </div>
          ) : null}
        </div>
        <p className="text-xs text-text-3">{t('aiNote')}</p>
        <div className="flex flex-wrap gap-3">
          <Button onClick={apply} disabled={selected.size === 0 && !useAsCv}>
            <Icon name="check" />
            {t('apply')}
          </Button>
          <Button variant="ghost" onClick={onDiscard}>
            {t('discard')}
          </Button>
        </div>
      </div>
    </section>
  );
}

function emptyValue(value: ProposalValue): boolean {
  return Array.isArray(value) ? value.length === 0 : value.trim() === '';
}

function display(value: ProposalValue): string {
  return Array.isArray(value) ? value.join(', ') : value;
}
