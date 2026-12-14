'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { githubUsernameSchema } from '@hiremind/shared';
import {
  Button,
  buttonVariants,
  cn,
  ConfirmDialog,
  CountdownClock,
  EventTimeline,
  HudFrame,
  MonoLabel,
  Notice,
  Skeleton,
  TextField,
} from '@hiremind/ui';
import {
  challengeApi,
  challengeErrorKind,
  type CandidateChallenge,
  type ChallengeErrorKind,
} from '@/lib/api/challenge';
import {
  CANDIDATE_POLL_MS,
  invitationUrl,
  safeGithubRepoUrl,
  secondsUntil,
  shortSha,
  sortPushes,
} from '@/lib/challenge/challenge';
import { CANDIDATE_HOME } from '@/lib/candidate/token';
import { ChallengeBrief } from './challenge-brief';
import { useLocalTime, useNow } from './use-clock';

type Load =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; kind: ChallengeErrorKind }
  /** 404 (sin ronda de reto todavía) se muestra igual que LOCKED. */
  | { status: 'ready'; challenge: CandidateChallenge | null };

/** Desde aquí el reloj se pone ámbar con aviso visible. */
const WARN_SECONDS = 5 * 60;

/**
 * Reto técnico del candidato (cookie hm_cs): reglas y usuario de GitHub -> reloj, repo y pushes en
 * vivo -> entrega. Durante el reto se consulta cada 10 s; al llegar el reloj a cero se vuelve a
 * pedir el estado de inmediato (el cierre real lo hace la API con `close-challenge`).
 */
export function CandidateChallengeView() {
  const t = useTranslations('candidateChallenge');
  const [load, setLoad] = useState<Load>({ status: 'loading' });
  const [nonce, setNonce] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    challengeApi
      .current(controller.signal)
      .then((challenge) => {
        setLoad({ status: 'ready', challenge });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        const kind = challengeErrorKind(error);
        if (kind === 'session' || kind === 'forbidden') {
          setLoad({ status: 'invalid' });
          return;
        }
        if (kind === 'not_found') {
          setLoad({ status: 'ready', challenge: null });
          return;
        }
        // Un fallo durante el sondeo no tumba la pantalla: se reintenta en el siguiente ciclo.
        setLoad((prev) => (prev.status === 'ready' ? { ...prev } : { status: 'error', kind }));
      });
    return () => {
      controller.abort();
    };
  }, [nonce]);

  const challenge = load.status === 'ready' ? load.challenge : null;
  const inProgress = challenge?.status === 'IN_PROGRESS';

  // Sondeo de pushes durante el reto.
  useEffect(() => {
    if (load.status !== 'ready' || load.challenge?.status !== 'IN_PROGRESS') return;
    const id = setTimeout(() => {
      setNonce((n) => n + 1);
    }, CANDIDATE_POLL_MS);
    return () => {
      clearTimeout(id);
    };
  }, [load]);

  const now = useNow(inProgress);
  const seconds = inProgress ? secondsUntil(challenge.deadlineAt, now) : null;

  // Al vencer: un refetch inmediato por cada deadline (no uno por segundo).
  const expiredFor = useRef<string | null>(null);
  useEffect(() => {
    if (seconds !== 0 || !challenge?.deadlineAt) return;
    if (expiredFor.current === challenge.deadlineAt) return;
    expiredFor.current = challenge.deadlineAt;
    setNonce((n) => n + 1);
  }, [seconds, challenge?.deadlineAt]);

  // Al cambiar de etapa, el foco va al título nuevo (lectores de pantalla y teclado).
  const lastStatus = useRef<string | null>(null);
  const viewKey = challenge?.status ?? (load.status === 'ready' ? 'LOCKED' : null);
  useEffect(() => {
    if (!viewKey) return;
    if (lastStatus.current && lastStatus.current !== viewKey) {
      document.getElementById('challenge-title')?.focus();
    }
    lastStatus.current = viewKey;
  }, [viewKey]);

  if (load.status === 'loading') {
    return (
      <div className="space-y-6" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-64" />
      </div>
    );
  }
  if (load.status === 'invalid') {
    return (
      <Header label={t('invalid.label')} title={t('invalid.title')} tone="fail">
        <p className="text-text-2">{t('invalid.body')}</p>
      </Header>
    );
  }
  if (load.status === 'error') {
    return (
      <div className="space-y-4">
        <Notice tone="fail">{t(`errors.${load.kind}`)}</Notice>
        <Button
          variant="outline"
          onClick={() => {
            setLoad({ status: 'loading' });
            setNonce((n) => n + 1);
          }}
        >
          {t('retry')}
        </Button>
      </div>
    );
  }

  const update = (next: CandidateChallenge) => {
    setLoad({ status: 'ready', challenge: next });
  };
  const onActionError = (kind: ChallengeErrorKind) => {
    if (kind === 'session') setLoad({ status: 'invalid' });
    // 409: el estado cambió (p. ej. el reto ya se inició en otra pestaña): se pide el real.
    if (kind === 'conflict') setNonce((n) => n + 1);
  };

  if (!challenge || challenge.status === 'LOCKED') {
    return (
      <Header label={t('locked.label')} title={t('locked.title')}>
        <p className="text-lg text-text-2">{t('locked.body')}</p>
        <BackHome />
      </Header>
    );
  }
  if (challenge.status === 'READY') {
    return <ReadyView challenge={challenge} onUpdate={update} onError={onActionError} />;
  }
  if (challenge.status === 'IN_PROGRESS') {
    return (
      <InProgressView
        challenge={challenge}
        seconds={seconds}
        onUpdate={update}
        onError={onActionError}
      />
    );
  }
  return <SubmittedView challenge={challenge} />;
}

function Header({
  label,
  title,
  tone = 'amber',
  children,
}: {
  label: string;
  title: string;
  tone?: 'amber' | 'fail' | 'pass' | 'candidate';
  children?: ReactNode;
}) {
  const toneClass = {
    amber: 'text-amber-text',
    fail: 'text-fail',
    pass: 'text-pass',
    candidate: 'text-candidate',
  }[tone];
  return (
    <div className="space-y-4">
      <MonoLabel className={cn('block', toneClass)}>{label}</MonoLabel>
      <h1
        id="challenge-title"
        tabIndex={-1}
        className="text-balance font-condensed text-3xl font-semibold leading-tight focus:outline-none sm:text-5xl"
      >
        {title}
      </h1>
      {children}
    </div>
  );
}

function BackHome() {
  const t = useTranslations('candidateChallenge');
  return (
    <Link href={CANDIDATE_HOME} className={buttonVariants({ variant: 'outline' })}>
      ← {t('back')}
    </Link>
  );
}

function ActionError({ kind }: { kind: ChallengeErrorKind | null }) {
  const t = useTranslations('candidateChallenge.errors');
  return <div aria-live="polite">{kind ? <Notice tone="fail">{t(kind)}</Notice> : null}</div>;
}

function ReadyView({
  challenge,
  onUpdate,
  onError,
}: {
  challenge: CandidateChallenge;
  onUpdate: (next: CandidateChallenge) => void;
  onError: (kind: ChallengeErrorKind) => void;
}) {
  const t = useTranslations('candidateChallenge.ready');
  const minutes = challenge.durationMinutes;
  const [confirming, setConfirming] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<ChallengeErrorKind | null>(null);

  // QA (F4.5): mismo flujo de repo y reloj, pero la tarea es encontrar fallas con tests.
  const qa = challenge.template === 'QA';
  const rules = [
    t('rules.timer', { minutes }),
    challenge.aiAllowed ? t('rules.aiYes') : t('rules.aiNo'),
    t('rules.pushes'),
    t('rules.deadline'),
    ...(qa ? [t('rules.qaTests'), t('rules.qaBugs')] : [t('rules.tests')]),
  ];

  const start = async () => {
    setStarting(true);
    setError(null);
    try {
      onUpdate(await challengeApi.start());
    } catch (e) {
      const kind = challengeErrorKind(e);
      setError(kind);
      onError(kind);
    } finally {
      setStarting(false);
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-10">
      <Header label={t('label')} title={challenge.title ?? t('title')}>
        <p className="text-lg text-text-2">
          {qa ? t('qaLede', { minutes }) : t('lede', { minutes })}
        </p>
      </Header>

      <section aria-labelledby="rules-title" className="space-y-3">
        <h2 id="rules-title" className="label-mono text-text-3">
          {t('rulesTitle')}
        </h2>
        <ol className="divide-y divide-border border border-border bg-panel">
          {rules.map((rule, index) => (
            <li key={index} className="grid grid-cols-[2.5rem_minmax(0,1fr)] gap-2 px-5 py-3.5">
              <span className="font-mono text-xs leading-6 text-amber-text">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="text-sm leading-6 text-text-2">{rule}</span>
            </li>
          ))}
        </ol>
      </section>

      <GithubForm challenge={challenge} onUpdate={onUpdate} onError={onError} />

      <div className="space-y-4 border-t border-border pt-6">
        <ActionError kind={error} />
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
          <Button
            size="lg"
            className="w-full sm:w-auto"
            disabled={!challenge.githubUsername}
            loading={starting}
            onClick={() => {
              setConfirming(true);
            }}
          >
            {starting ? t('starting') : t('start')} →
          </Button>
          {challenge.githubUsername ? null : (
            <p className="text-sm text-text-3">{t('startHint')}</p>
          )}
        </div>
      </div>

      <ConfirmDialog
        open={confirming}
        title={t('confirm.title')}
        confirmLabel={t('confirm.confirm')}
        cancelLabel={t('confirm.cancel')}
        busy={starting}
        onConfirm={() => void start()}
        onCancel={() => {
          setConfirming(false);
        }}
      >
        {t('confirm.body', { minutes, username: challenge.githubUsername ?? '' })}
      </ConfirmDialog>
    </div>
  );
}

function GithubForm({
  challenge,
  onUpdate,
  onError,
}: {
  challenge: CandidateChallenge;
  onUpdate: (next: CandidateChallenge) => void;
  onError: (kind: ChallengeErrorKind) => void;
}) {
  const t = useTranslations('candidateChallenge.ready');
  const [editing, setEditing] = useState(!challenge.githubUsername);
  const [value, setValue] = useState(challenge.githubUsername ?? '');
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<ChallengeErrorKind | null>(null);
  const [saving, setSaving] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const onSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const parsed = githubUsernameSchema.safeParse(value);
    if (!parsed.success) {
      setFieldError(t('githubInvalid'));
      inputRef.current?.focus();
      return;
    }
    setSaving(true);
    setFieldError(null);
    setError(null);
    try {
      const next = await challengeApi.registerGithub(parsed.data);
      setEditing(false);
      onUpdate(next);
    } catch (e) {
      const kind = challengeErrorKind(e);
      if (kind === 'github_not_found') {
        setFieldError(t('githubNotFound'));
        inputRef.current?.focus();
      } else {
        setError(kind);
        onError(kind);
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="github-title" className="space-y-3">
      <h2 id="github-title" className="label-mono text-text-3">
        {t('githubTitle')}
      </h2>
      {!editing && challenge.githubUsername ? (
        <HudFrame className="flex flex-wrap items-center justify-between gap-3 p-4">
          <p className="flex items-center gap-2">
            <span aria-hidden className="font-mono text-pass">
              ✓
            </span>
            <span className="font-mono text-sm">
              {t('githubLinked', { username: challenge.githubUsername })}
            </span>
          </p>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setEditing(true);
              requestAnimationFrame(() => inputRef.current?.focus());
            }}
          >
            {t('githubChange')}
          </Button>
        </HudFrame>
      ) : (
        <form
          noValidate
          onSubmit={(e) => void onSubmit(e)}
          className="space-y-4 border border-border bg-panel p-5"
        >
          <p className="text-sm text-text-2">{t('githubBody')}</p>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
            <TextField
              ref={inputRef}
              id="github-username"
              label={t('githubLabel')}
              className="flex-1"
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              maxLength={39}
              value={value}
              disabled={saving}
              error={fieldError ?? undefined}
              onChange={(event) => {
                setValue(event.target.value);
                if (fieldError) setFieldError(null);
              }}
            />
            <Button type="submit" variant="outline" loading={saving} className="sm:mt-6">
              {saving ? t('githubSaving') : t('githubSave')}
            </Button>
          </div>
          <ActionError kind={error} />
        </form>
      )}
    </section>
  );
}

function InProgressView({
  challenge,
  seconds,
  onUpdate,
  onError,
}: {
  challenge: CandidateChallenge;
  seconds: number | null;
  onUpdate: (next: CandidateChallenge) => void;
  onError: (kind: ChallengeErrorKind) => void;
}) {
  const t = useTranslations('candidateChallenge.progress');
  const tb = useTranslations('challenge');
  const local = useLocalTime();
  const [confirming, setConfirming] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<ChallengeErrorKind | null>(null);
  const repoUrl = safeGithubRepoUrl(challenge.repoUrl);
  const pushes = sortPushes(challenge.pushes);
  const latestOnTime = pushes.find((p) => !p.late) ?? null;
  const expired = seconds === 0;

  const submit = async () => {
    setSubmitting(true);
    setError(null);
    try {
      onUpdate(await challengeApi.submit());
    } catch (e) {
      const kind = challengeErrorKind(e);
      setError(kind);
      onError(kind);
    } finally {
      setSubmitting(false);
      setConfirming(false);
    }
  };

  return (
    <div className="space-y-8">
      <Header label={t('label')} title={challenge.title ?? tb('untitled')} tone="candidate" />

      {/* Barra de misión: reloj y entrega siempre a la vista mientras se leen las HUs. */}
      <HudFrame className="z-10 grid gap-4 bg-panel p-5 md:sticky md:top-0 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
        {expired ? (
          <div className="space-y-2">
            <p className="font-condensed text-2xl font-semibold text-amber-text">
              {t('expired.title')}
            </p>
            <p className="text-sm text-text-2">{t('expired.body')}</p>
          </div>
        ) : (
          <div className="space-y-2">
            <CountdownClock
              seconds={seconds}
              size="xl"
              warnAt={WARN_SECONDS}
              label={t('timeLeft')}
              warnLabel={t('lastMinutes')}
            />
            {challenge.deadlineAt ? (
              <p className="font-mono text-xs text-text-3">
                {t('deadline', { time: local.time(challenge.deadlineAt) })}
              </p>
            ) : null}
          </div>
        )}
        {expired ? null : (
          <div className="space-y-2 sm:max-w-[15rem] sm:text-right">
            <Button
              variant="outline"
              className="w-full"
              loading={submitting}
              onClick={() => {
                setConfirming(true);
              }}
            >
              {submitting ? t('submitting') : t('submit')}
            </Button>
            <p className="text-xs text-text-3">{t('submitHint')}</p>
          </div>
        )}
      </HudFrame>
      <ActionError kind={error} />

      {challenge.template === 'QA' ? <QaMission /> : null}

      <div className="grid grid-cols-1 gap-6 sm:grid-cols-2">
        <section
          aria-labelledby="repo-title"
          className="space-y-3 border border-border bg-panel p-5"
        >
          <h2 id="repo-title" className="label-mono text-text-3">
            {t('repoTitle')}
          </h2>
          {repoUrl ? (
            <>
              {/* Primero la invitación: sin aceptarla, GitHub responde 404 al abrir el repo. */}
              <ol className="space-y-4">
                <li className="space-y-2">
                  <p className="label-mono text-amber-text">{t('stepAccept')}</p>
                  <a
                    href={invitationUrl(repoUrl)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({ size: 'sm' })}
                  >
                    {t('invitationLink')} ↗
                  </a>
                  <p className="text-xs text-text-3">{t('invitation')}</p>
                </li>
                <li className="space-y-2">
                  <p className="label-mono text-amber-text">{t('stepOpen')}</p>
                  <a
                    href={repoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="block break-all font-mono text-sm text-candidate underline-offset-4 hover:underline"
                  >
                    {repoUrl.replace('https://', '')} ↗
                  </a>
                  <p className="text-xs text-text-3">
                    {challenge.githubUsername
                      ? t('repoNotFoundAs', { username: challenge.githubUsername })
                      : t('repoNotFound')}
                  </p>
                </li>
              </ol>
              {challenge.deliveryBranch ? (
                <p
                  className="border-l-2 border-candidate pl-3 text-sm text-text-2"
                  data-testid="delivery-branch"
                >
                  {t('deliveryBranch', { branch: challenge.deliveryBranch })}
                </p>
              ) : null}
            </>
          ) : (
            <p className="text-sm text-text-3">{t('repoPending')}</p>
          )}
        </section>

        <section
          aria-labelledby="pushes-title"
          className="space-y-3 border border-border bg-panel p-5"
        >
          <div className="space-y-1">
            <h2 id="pushes-title" className="label-mono text-text-3">
              {t('pushesTitle')}
            </h2>
            <p className="text-xs text-text-3">{t('pushesHint')}</p>
          </div>
          <EventTimeline
            label={t('pushesTitle')}
            emptyText={t('pushesEmpty')}
            events={pushes.map((push) => ({
              id: `${push.sha}-${push.receivedAt}`,
              time: local.timeWithSeconds(push.receivedAt),
              dateTime: push.receivedAt,
              title: (
                <span className="font-mono text-sm text-foreground">{shortSha(push.sha)}</span>
              ),
              detail: t('commits', { n: push.commitCount }),
              tone: push.late ? 'fail' : push === latestOnTime ? 'candidate' : 'neutral',
              flag: push.late ? t('late') : push === latestOnTime ? t('latest') : undefined,
            }))}
          />
        </section>
      </div>

      <ChallengeBrief
        businessContext={challenge.businessContext}
        stories={challenge.stories}
        contract={challenge.contract}
      />

      <ConfirmDialog
        open={confirming}
        title={t('confirm.title')}
        confirmLabel={t('confirm.confirm')}
        cancelLabel={t('confirm.cancel')}
        busy={submitting}
        onConfirm={() => void submit()}
        onCancel={() => {
          setConfirming(false);
        }}
      >
        {latestOnTime
          ? t('confirm.body', { sha: shortSha(latestOnTime.sha) })
          : t('confirm.bodyNoPush')}
      </ConfirmDialog>
    </div>
  );
}

/** Misión de un reto QA: qué se entrega y dónde (tests/ y BUGS.md en el repo). */
function QaMission() {
  const t = useTranslations('candidateChallenge.qa');
  const steps = ['tests', 'bugs', 'scope'] as const;
  return (
    <section
      aria-labelledby="qa-mission"
      className="space-y-3 border border-candidate/40 bg-panel p-5"
    >
      <h2 id="qa-mission" className="label-mono text-candidate">
        {t('title')}
      </h2>
      <p className="text-text-2">{t('lede')}</p>
      <ol className="space-y-2">
        {steps.map((step, index) => (
          <li key={step} className="grid grid-cols-[2rem_minmax(0,1fr)] gap-2 text-sm">
            <span className="font-mono text-xs leading-6 text-candidate">
              {String(index + 1).padStart(2, '0')}
            </span>
            <span className="leading-6 text-text-2">
              {t.rich(`steps.${step}`, {
                code: (chunks) => (
                  <code className="bg-code px-1 font-mono text-xs text-code-foreground">
                    {chunks}
                  </code>
                ),
              })}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function SubmittedView({ challenge }: { challenge: CandidateChallenge }) {
  const t = useTranslations('candidateChallenge.submitted');
  const local = useLocalTime();
  const repoUrl = safeGithubRepoUrl(challenge.repoUrl);
  return (
    <Header label={`✓ ${t('label')}`} title={t('title')} tone="pass">
      <p className="text-lg text-text-2">{t('body')}</p>
      <HudFrame className="grid grid-cols-1 gap-4 p-5 sm:grid-cols-2">
        <div className="space-y-1">
          <MonoLabel className="block">{t('sha')}</MonoLabel>
          {challenge.submittedSha ? (
            <p className="font-mono text-2xl text-candidate">{shortSha(challenge.submittedSha)}</p>
          ) : (
            <p className="text-sm text-text-2">{t('noSha')}</p>
          )}
        </div>
        {challenge.submittedAt ? (
          <div className="space-y-1">
            <MonoLabel className="block">{t('label')}</MonoLabel>
            <p className="font-mono text-sm text-text-2">
              {t('at', { date: local.dateTime(challenge.submittedAt) })}
            </p>
          </div>
        ) : null}
      </HudFrame>
      <div className="flex flex-wrap gap-3">
        <BackHome />
        {repoUrl ? (
          <a
            href={repoUrl}
            target="_blank"
            rel="noopener noreferrer"
            className={buttonVariants({ variant: 'ghost' })}
          >
            {t('repo')} ↗
          </a>
        ) : null}
      </div>
    </Header>
  );
}
