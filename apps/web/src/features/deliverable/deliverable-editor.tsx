'use client';

import { useTranslations } from 'next-intl';
import { useState, type DragEvent } from 'react';
import {
  Button,
  cn,
  ReorderControls,
  SegmentedControl,
  TextArea,
  TextField,
  ToggleChips,
} from '@hiremind/ui';
import {
  addStory,
  emptyCriterion,
  ESTIMATES,
  moveStory,
  moveStoryTo,
  removeStory,
  STORY_LIMITS,
  updateStory,
  type DeliverableErrors,
  type DeliverableIssue,
  type EditorState,
  type EditorStory,
  type Estimate,
} from '@/lib/deliverable/deliverable';

export interface BacklogOption {
  readonly id: string;
  readonly text: string;
}

/** Traduce un error de campo del entregable. */
export function useIssueText() {
  const t = useTranslations('deliverable.issues');
  return (issue: DeliverableIssue | undefined): string | undefined => {
    if (!issue) return undefined;
    switch (issue.kind) {
      case 'tooShort':
        return t('tooShort', { min: issue.min });
      case 'tooLong':
        return t('tooLong', { max: issue.max });
      case 'tooFewStories':
        return t('tooFewStories', { min: issue.min });
      case 'tooMany':
        return t('tooMany', { max: issue.max });
      case 'tooFew':
        return t('tooFew', { min: issue.min });
      case 'minValue':
        return t('minValue', { min: issue.min });
      case 'maxValue':
        return t('maxValue', { max: issue.max });
      case 'weightsSum':
        return t('weightsSum', { total: issue.total });
      default:
        return t(issue.kind);
    }
  };
}

/** Lleva el foco a un campo por id cuando aparece (tras agregar o mover). */
function focusSoon(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

/**
 * Editor del entregable PRODUCT: historias priorizadas (el orden es la prioridad) con criterios
 * Gherkin, referencias al backlog y estimación; luego MVP, justificación, fuera de alcance, riesgos
 * y preguntas. Reordenar: arrastrando el asa o con los botones ↑ ↓ (y Alt+flechas en el asa).
 */
export function DeliverableEditor({
  state,
  onChange,
  errors,
  backlog,
  readOnly,
}: {
  state: EditorState;
  onChange: (next: EditorState) => void;
  errors: DeliverableErrors;
  backlog: readonly BacklogOption[];
  readOnly: boolean;
}) {
  const t = useTranslations('deliverable.editor');
  const issue = useIssueText();
  const [armed, setArmed] = useState<number | null>(null);
  const [dragFrom, setDragFrom] = useState<number | null>(null);
  const [dragOver, setDragOver] = useState<number | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const count = state.stories.length;

  const move = (index: number, delta: -1 | 1) => {
    const story = state.stories[index];
    if (!story) return;
    onChange(moveStory(state, index, delta));
    const to = index + delta;
    setAnnouncement(t('moved', { title: story.title || t('untitled'), n: to + 1, total: count }));
    // El foco sigue al botón que se usó, en la nueva posición (o al otro si quedó en un extremo).
    const atEdge = (delta < 0 && to === 0) || (delta > 0 && to === count - 1);
    const button = delta < 0 ? (atEdge ? 'down' : 'up') : atEdge ? 'up' : 'down';
    focusSoon(`story-${story.id}-${button}`);
  };

  const onDrop = (event: DragEvent<HTMLLIElement>, index: number) => {
    event.preventDefault();
    if (dragFrom !== null && dragFrom !== index) {
      const story = state.stories[dragFrom];
      onChange(moveStoryTo(state, dragFrom, index));
      if (story) {
        setAnnouncement(
          t('moved', { title: story.title || t('untitled'), n: index + 1, total: count }),
        );
      }
    }
    setDragFrom(null);
    setDragOver(null);
    setArmed(null);
  };

  const add = () => {
    const next = addStory(state);
    onChange(next);
    const created = next.stories[next.stories.length - 1];
    if (created && next !== state) focusSoon(`story-${created.id}-title`);
  };

  return (
    <fieldset disabled={readOnly} className="min-w-0 space-y-10 disabled:opacity-90">
      <legend className="sr-only">{t('legend')}</legend>
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      <section aria-labelledby="stories-title" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="stories-title" className="label-mono text-text-3">
            {t('stories')}{' '}
            <span className="text-amber-text">
              {count}/{STORY_LIMITS.max}
            </span>
          </h2>
          <p className="text-xs text-text-3">{t('storiesHint', { min: STORY_LIMITS.min })}</p>
        </div>
        {errors.stories ? (
          <p id="err-stories" className="font-mono text-xs text-fail">
            <span className="mr-2 font-medium">ERR</span>
            {issue(errors.stories)}
          </p>
        ) : null}
        <ol className="space-y-3">
          {state.stories.map((story, index) => (
            <li
              key={story.id}
              draggable={!readOnly && armed === index}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = 'move';
                event.dataTransfer.setData('text/plain', String(index));
                setDragFrom(index);
              }}
              onDragOver={(event) => {
                if (dragFrom === null) return;
                event.preventDefault();
                setDragOver(index);
              }}
              onDragLeave={() => {
                setDragOver((current) => (current === index ? null : current));
              }}
              onDrop={(event) => {
                onDrop(event, index);
              }}
              onDragEnd={() => {
                setDragFrom(null);
                setDragOver(null);
                setArmed(null);
              }}
              className={cn(
                'relative border bg-panel transition-[border-color,opacity] duration-150 ease-hm-out',
                dragFrom === index ? 'opacity-50' : 'opacity-100',
                dragOver === index && dragFrom !== index ? 'border-candidate' : 'border-border',
              )}
            >
              <StoryCard
                story={story}
                index={index}
                count={count}
                errors={errors}
                backlog={backlog}
                readOnly={readOnly}
                onArm={(on) => {
                  setArmed(on ? index : null);
                }}
                onMove={(delta) => {
                  move(index, delta);
                }}
                onRemove={() => {
                  const title = story.title || t('untitled');
                  onChange(removeStory(state, index));
                  setAnnouncement(t('removed', { title }));
                  focusSoon('add-story');
                }}
                onPatch={(patch) => {
                  onChange(updateStory(state, index, patch));
                }}
              />
            </li>
          ))}
        </ol>
        <Button
          id="add-story"
          variant="outline"
          onClick={add}
          disabled={readOnly || count >= STORY_LIMITS.max}
        >
          + {t('addStory')}
        </Button>
      </section>

      <section aria-labelledby="plan-title" className="space-y-5">
        <h2 id="plan-title" className="label-mono text-text-3">
          {t('plan')}
        </h2>
        <TextArea
          id="field-mvp"
          label={t('mvp')}
          hint={t('mvpHint')}
          rows={4}
          maxLength={2000}
          value={state.mvp}
          error={issue(errors.mvp)}
          onChange={(event) => {
            onChange({ ...state, mvp: event.target.value });
          }}
        />
        <TextArea
          id="field-prioritizationRationale"
          label={t('rationale')}
          hint={t('rationaleHint')}
          rows={6}
          maxLength={4000}
          value={state.prioritizationRationale}
          error={issue(errors.prioritizationRationale)}
          onChange={(event) => {
            onChange({ ...state, prioritizationRationale: event.target.value });
          }}
        />
        {(['outOfScope', 'risks', 'questionsForStakeholder'] as const).map((field) => (
          <LineList
            key={field}
            id={`field-${field}`}
            label={t(field)}
            value={state[field]}
            error={issue(errors[field])}
            onChange={(value) => {
              onChange({ ...state, [field]: value });
            }}
          />
        ))}
      </section>
    </fieldset>
  );
}

function LineList({
  id,
  label,
  value,
  error,
  onChange,
}: {
  id: string;
  label: string;
  value: string;
  error: string | undefined;
  onChange: (value: string) => void;
}) {
  const t = useTranslations('deliverable.editor');
  const items = value.split(/\r?\n/).filter((line) => line.trim() !== '').length;
  return (
    <TextArea
      id={id}
      label={label}
      hint={t('onePerLine')}
      rows={3}
      value={value}
      error={error}
      aside={<span className="font-mono text-xs text-text-3">{t('items', { n: items })}</span>}
      onChange={(event) => {
        onChange(event.target.value);
      }}
    />
  );
}

function StoryCard({
  story,
  index,
  count,
  errors,
  backlog,
  readOnly,
  onArm,
  onMove,
  onRemove,
  onPatch,
}: {
  story: EditorStory;
  index: number;
  count: number;
  errors: DeliverableErrors;
  backlog: readonly BacklogOption[];
  readOnly: boolean;
  onArm: (armed: boolean) => void;
  onMove: (delta: -1 | 1) => void;
  onRemove: () => void;
  onPatch: (patch: Partial<Omit<EditorStory, 'id'>>) => void;
}) {
  const t = useTranslations('deliverable.editor');
  const tg = useTranslations('challenge.gherkin');
  const issue = useIssueText();
  const err = (path: string) => issue(errors[`stories.${index}.${path}`]);
  const base = `story-${story.id}`;
  const name = story.title.trim() || t('storyN', { n: index + 1 });

  return (
    <div className="space-y-4 p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex items-baseline gap-3">
          <span className="font-mono text-2xl font-medium leading-none tabular-nums text-amber-text">
            P{index + 1}
          </span>
          <span className="label-mono text-text-3">
            {index === 0 ? t('topPriority') : t('priority', { n: index + 1 })}
          </span>
        </p>
        <div className="flex items-center gap-2">
          {/* El asa arma el arrastre solo mientras se presiona: el texto sigue seleccionable. */}
          <span
            onPointerDown={() => {
              onArm(true);
            }}
            onPointerUp={() => {
              onArm(false);
            }}
          >
            <ReorderControls
              index={index}
              count={count}
              disabled={readOnly}
              onMove={onMove}
              upLabel={t('moveUp', { name })}
              downLabel={t('moveDown', { name })}
              handleLabel={t('handle', { name })}
              upId={`${base}-up`}
              downId={`${base}-down`}
            />
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={onRemove}
            disabled={readOnly || count <= 1}
            aria-label={t('removeStory', { name })}
          >
            ✕
          </Button>
        </div>
      </div>

      <TextField
        id={`${base}-title`}
        label={t('title')}
        maxLength={120}
        value={story.title}
        error={err('title')}
        onChange={(event) => {
          onPatch({ title: event.target.value });
        }}
      />
      <div className="space-y-1.5">
        <TextArea
          id={`${base}-narrative`}
          label={t('narrative')}
          hint={t('narrativeHint')}
          rows={3}
          maxLength={600}
          value={story.narrative}
          error={err('narrative')}
          onChange={(event) => {
            onPatch({ narrative: event.target.value });
          }}
        />
        {story.narrative.trim() === '' && !readOnly ? (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              onPatch({ narrative: t('narrativeTemplate') });
              focusSoon(`${base}-narrative`);
            }}
          >
            {t('useTemplate')}
          </Button>
        ) : null}
      </div>

      <fieldset className="space-y-2">
        <legend className="label-mono mb-1 text-text-2">{t('criteria')}</legend>
        {errors[`stories.${index}.criteria`] ? (
          <p className="font-mono text-xs text-fail">
            <span className="mr-2 font-medium">ERR</span>
            {err('criteria')}
          </p>
        ) : null}
        <ol className="space-y-3">
          {story.criteria.map((criterion, ci) => (
            <li
              key={criterion.id}
              className="grid grid-cols-1 gap-2 border-l border-border pl-3 sm:grid-cols-[minmax(0,1fr)_auto]"
            >
              <div className="grid gap-2">
                {(['given', 'when', 'then'] as const).map((step) => (
                  <TextField
                    key={step}
                    id={`${base}-c${ci}-${step}`}
                    label={`AC-${ci + 1} · ${tg(step)}`}
                    maxLength={400}
                    value={criterion[step]}
                    error={err(`criteria.${ci}.${step}`)}
                    onChange={(event) => {
                      onPatch({
                        criteria: story.criteria.map((c, i) =>
                          i === ci ? { ...c, [step]: event.target.value } : c,
                        ),
                      });
                    }}
                  />
                ))}
              </div>
              <Button
                variant="ghost"
                size="sm"
                className="self-start sm:mt-6"
                disabled={readOnly || story.criteria.length <= 1}
                aria-label={t('removeCriterion', { n: ci + 1, name })}
                onClick={() => {
                  onPatch({ criteria: story.criteria.filter((_, i) => i !== ci) });
                }}
              >
                ✕
              </Button>
            </li>
          ))}
        </ol>
        <Button
          variant="ghost"
          size="sm"
          disabled={readOnly || story.criteria.length >= STORY_LIMITS.criteriaMax}
          onClick={() => {
            onPatch({ criteria: [...story.criteria, emptyCriterion()] });
            focusSoon(`${base}-c${story.criteria.length}-given`);
          }}
        >
          + {t('addCriterion')}
        </Button>
      </fieldset>

      {backlog.length > 0 ? (
        <div className="space-y-1.5">
          <p className="label-mono text-text-2" id={`${base}-refs`}>
            {t('backlogRefs')}
          </p>
          <ToggleChips
            label={t('backlogRefsFor', { name })}
            disabled={readOnly}
            values={story.backlogRefs}
            onChange={(backlogRefs) => {
              onPatch({ backlogRefs });
            }}
            options={backlog.map((item) => ({
              value: item.id,
              label: item.id,
              description: item.text,
            }))}
          />
        </div>
      ) : null}

      <SegmentedControl
        name={`${base}-estimate`}
        legend={t('estimate')}
        size="sm"
        disabled={readOnly}
        value={story.estimate ?? 'NONE'}
        onChange={(value) => {
          onPatch({ estimate: value === 'NONE' ? null : (value as Estimate) });
        }}
        options={[
          { value: 'NONE', label: t('noEstimate') },
          ...ESTIMATES.map((value) => ({ value, label: value })),
        ]}
      />
    </div>
  );
}
