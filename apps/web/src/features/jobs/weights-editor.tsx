'use client';

import { useTranslations } from 'next-intl';
import type { RoundWeights } from '@hiremind/shared';
import { Button, cn, WeightDistribution, type DistributionTone } from '@hiremind/ui';
import {
  balanceWeights,
  checkWeights,
  DEFAULT_WEIGHTS,
  parseWeight,
  ROUND_KEYS,
  setWeight,
  type RoundKey,
} from '@/lib/hiring/weights';

const TONES: Record<RoundKey, DistributionTone> = {
  behavioral: 'candidate',
  tests: 'amber',
  review: 'text',
  defense: 'muted',
};

const SWATCH: Record<RoundKey, string> = {
  behavioral: 'bg-candidate',
  tests: 'bg-amber',
  review: 'bg-foreground/80',
  defense: 'bg-text-3',
};

/**
 * Pesos de las 4 rondas: barra de 100 celdas + una fila por ronda con deslizador y número.
 * La suma se valida al instante (aria-live) y nunca se corrige a escondidas: hay un botón
 * "Cuadrar" explícito y otro para volver a 20/30/25/25.
 */
export function WeightsEditor({
  weights,
  onChange,
  lastEdited,
  onEdit,
}: {
  weights: RoundWeights;
  onChange: (weights: RoundWeights) => void;
  lastEdited: RoundKey;
  onEdit: (key: RoundKey) => void;
}) {
  const t = useTranslations('jobWizard.weights');
  const check = checkWeights(weights);
  const balanced = check.ok ? null : balanceWeights(weights, lastEdited);
  const summary = ROUND_KEYS.map((key) => `${t(`rounds.${key}`)} ${weights[key]} %`).join(', ');

  const update = (key: RoundKey, value: number) => {
    onEdit(key);
    onChange(setWeight(weights, key, value));
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <WeightDistribution
          label={t('barLabel', { summary, total: check.total })}
          parts={ROUND_KEYS.map((key) => ({
            key,
            label: t(`rounds.${key}`),
            value: weights[key],
            tone: TONES[key],
          }))}
        />
        <div className="flex justify-between font-mono text-[0.6875rem] text-text-3" aria-hidden>
          <span>0</span>
          <span>50</span>
          <span>100</span>
        </div>
      </div>

      <ul className="divide-y divide-border border border-border bg-panel">
        {ROUND_KEYS.map((key, index) => {
          const id = `weight-${key}`;
          return (
            <li
              key={key}
              className="grid grid-cols-[auto_minmax(0,1fr)_5.5rem] items-center gap-x-4 gap-y-2 px-4 py-4 sm:grid-cols-[auto_minmax(0,14rem)_minmax(0,1fr)_5.5rem]"
            >
              <span aria-hidden className={cn('size-3', SWATCH[key])} />
              <div className="min-w-0">
                <label htmlFor={id} className="block text-sm font-medium">
                  <span className="mr-2 font-mono text-[0.6875rem] text-text-3">R{index + 1}</span>
                  {t(`rounds.${key}`)}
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
                aria-label={t('sliderLabel', { round: t(`rounds.${key}`) })}
                aria-describedby={`${id}-detail`}
                onChange={(event) => {
                  update(key, Number(event.target.value));
                }}
                className="col-span-3 h-6 w-full cursor-pointer accent-amber sm:col-span-1"
              />
              <div className="col-start-3 row-start-1 flex items-center border border-border bg-code focus-within:border-amber sm:col-start-4">
                <input
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100}
                  step={1}
                  value={weights[key]}
                  aria-describedby={`${id}-detail weights-total`}
                  onChange={(event) => {
                    update(key, parseWeight(event.target.value));
                  }}
                  className="h-10 w-full min-w-0 bg-transparent px-2 text-right font-mono text-sm tabular-nums text-code-foreground focus:outline-none"
                />
                <span aria-hidden className="pr-2 font-mono text-xs text-code-foreground/60">
                  %
                </span>
              </div>
            </li>
          );
        })}
      </ul>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p
          id="weights-total"
          role="status"
          aria-live="polite"
          className={cn('font-mono text-sm', check.ok ? 'text-pass' : 'text-fail')}
        >
          <span className="font-medium">{check.ok ? '✓ OK' : '✗ ERR'}</span>{' '}
          {t('total', { total: check.total })}
          {check.ok
            ? null
            : ` · ${
                check.reason === 'under'
                  ? t('under', { n: 100 - check.total })
                  : check.reason === 'over'
                    ? t('over', { n: check.total - 100 })
                    : t('invalid')
              }`}
        </p>
        <div className="flex flex-wrap gap-2">
          {balanced ? (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                onChange(balanced);
              }}
            >
              {t('balance')}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onChange(DEFAULT_WEIGHTS);
            }}
          >
            {t('reset')}
          </Button>
        </div>
      </div>
    </div>
  );
}
