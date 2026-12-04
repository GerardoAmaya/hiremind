'use client';

import { useTranslations } from 'next-intl';
import {
  DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS,
  type TechnicalInterviewWeights,
} from '@hiremind/shared';
import { Button, cn, WeightDistribution } from '@hiremind/ui';
import { parseWeight } from '@/lib/hiring/weights';

const KEYS = ['behavioral', 'technical'] as const;
const SWATCH = { behavioral: 'bg-candidate', technical: 'bg-amber' } as const;

/**
 * Pesos del modo TECHNICAL_INTERVIEW: ronda conductual + entrevista técnica. Son dos partes que
 * suman 100, así que mover una ajusta la otra (nunca queda una suma inválida que corregir).
 */
export function TechnicalWeightsEditor({
  weights,
  onChange,
}: {
  weights: TechnicalInterviewWeights;
  onChange: (weights: TechnicalInterviewWeights) => void;
}) {
  const t = useTranslations('jobWizard.technicalWeights');
  const set = (key: (typeof KEYS)[number], raw: number) => {
    const value = Math.min(100, Math.max(0, raw));
    onChange(
      key === 'behavioral'
        ? { behavioral: value, technical: 100 - value }
        : { behavioral: 100 - value, technical: value },
    );
  };
  const summary = KEYS.map((key) => `${t(`parts.${key}`)} ${weights[key]} %`).join(', ');

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <WeightDistribution
          label={t('barLabel', { summary })}
          parts={KEYS.map((key) => ({
            key,
            label: t(`parts.${key}`),
            value: weights[key],
            tone: key === 'behavioral' ? 'candidate' : 'amber',
          }))}
        />
        <div className="flex justify-between font-mono text-[0.6875rem] text-text-3" aria-hidden>
          <span>0</span>
          <span>50</span>
          <span>100</span>
        </div>
      </div>

      <ul className="divide-y divide-border border border-border bg-panel">
        {KEYS.map((key, index) => {
          const id = `tw-${key}`;
          return (
            <li
              key={key}
              className="grid grid-cols-[auto_minmax(0,1fr)_5.5rem] items-center gap-x-4 gap-y-2 px-4 py-4 sm:grid-cols-[auto_minmax(0,14rem)_minmax(0,1fr)_5.5rem]"
            >
              <span aria-hidden className={cn('size-3', SWATCH[key])} />
              <div className="min-w-0">
                <label htmlFor={id} className="block text-sm font-medium">
                  <span className="mr-2 font-mono text-[0.6875rem] text-text-3">R{index + 1}</span>
                  {t(`parts.${key}`)}
                </label>
                <p id={`${id}-detail`} className="text-xs text-text-3">
                  {t(`details.${key}`)}
                </p>
              </div>
              <input
                type="range"
                min={0}
                max={100}
                step={1}
                value={weights[key]}
                aria-label={t('sliderLabel', { part: t(`parts.${key}`) })}
                aria-describedby={`${id}-detail`}
                onChange={(event) => {
                  set(key, Number(event.target.value));
                }}
                className="col-span-3 h-6 w-full cursor-pointer accent-amber sm:col-span-1"
              />
              <div className="col-start-3 row-start-1 flex items-center border border-control bg-inset focus-within:border-ring sm:col-start-4">
                <input
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={1}
                  value={weights[key]}
                  aria-describedby={`${id}-detail tw-total`}
                  onChange={(event) => {
                    set(key, parseWeight(event.target.value));
                  }}
                  className="h-10 w-full min-w-0 bg-transparent px-2 text-right font-mono text-sm tabular-nums text-inset-foreground focus:outline-none"
                />
                <span aria-hidden className="pr-2 font-mono text-xs text-text-3">
                  %
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p id="tw-total" className="font-mono text-xs text-text-2">
          {t('linked')}
        </p>
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            onChange(DEFAULT_TECHNICAL_INTERVIEW_WEIGHTS);
          }}
        >
          {t('reset')}
        </Button>
      </div>
    </div>
  );
}
