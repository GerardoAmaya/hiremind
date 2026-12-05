'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { isTerminalStatus, type InterviewStatus } from '@hiremind/shared';
import {
  cn,
  CountUp,
  HudFrame,
  Kbd,
  MonoLabel,
  Notice,
  PageHeader,
  SegmentedMeter,
  Skeleton,
  StatusChip,
} from '@hiremind/ui';
import { DemoLockNotice } from '@/features/demo/demo-banner';
import { useDemo } from '@/features/demo/demo-context';
import { useDateFormat } from '@/features/shell/format';
import { TourPreferences } from '@/features/tour/tour-preferences';
import { LoadState } from '@/features/shell/load-state';
import { useSession } from '@/features/shell/session-context';
import { useResource } from '@/features/shell/use-resource';
import { hiringApi } from '@/lib/api/hiring';
import { interviewTone, isLiveStatus } from '@/lib/hiring/status';
import { GradingSettingsForm } from './grading-settings';
import { PrivacySettingsForm } from './privacy-settings';
import { InviteMemberForm } from './invite-member-form';

/** Entrevistas recientes que muestra el panel. */
const RECENT_INTERVIEWS = 6;

/** Panel: lecturas de la operación (vacantes, candidatos, entrevistas) y accesos rápidos. */
export function Dashboard() {
  const t = useTranslations('dashboard');
  const tr = useTranslations('app');
  const ts = useTranslations('interviews.statuses');
  const troles = useTranslations('roles');
  const session = useSession();
  const dates = useDateFormat();
  const demo = useDemo();
  const orgId = session.organization.id;
  // Conteos agregados en la API y solo las 6 entrevistas recientes (nada de bajar listas enteras).
  const { state, reload } = useResource(`dashboard:${orgId}`, async (signal) => {
    const [jobs, candidates, summary, recent] = await Promise.all([
      hiringApi.jobSummary(orgId, signal),
      hiringApi.candidateSummary(orgId, signal),
      hiringApi.interviewSummary(orgId, signal),
      hiringApi.listInterviews(orgId, signal, { limit: RECENT_INTERVIEWS }),
    ]);
    return { jobs, candidates, summary, recent: recent.items };
  });

  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow={t('eyebrow')}
        title={tr('greeting', { name: session.user.name, role: troles(session.role) })}
        lede={t('lede', { organization: session.organization.name })}
      />

      <LoadState
        resource={state}
        onRetry={reload}
        loadingLabel={t('loading')}
        skeleton={
          <div className="grid grid-cols-2 gap-px lg:grid-cols-4">
            {Array.from({ length: 4 }, (_, i) => (
              <Skeleton key={i} className="h-32" />
            ))}
          </div>
        }
      >
        {({ jobs, candidates, summary, recent }) => {
          const open = jobs.open;
          const ready = candidates.ready;
          const sum = (keep: (status: InterviewStatus) => boolean) =>
            summary.counts.filter((c) => keep(c.status)).reduce((n, c) => n + c.count, 0);
          const interviewTotal = sum(() => true);
          const active = sum((status) => !isTerminalStatus(status));
          const invited = sum((status) => status === 'INVITED');
          return (
            <div className="space-y-10">
              <dl
                data-tour="stats"
                className="hm-stagger grid grid-cols-2 gap-px border border-border bg-border lg:grid-cols-4"
              >
                <Stat
                  href="/app/jobs"
                  label={t('stats.openJobs')}
                  value={open}
                  detail={t('stats.ofTotal', { n: jobs.total })}
                  meter={jobs.total ? open / jobs.total : 0}
                />
                <Stat
                  href="/app/candidates"
                  label={t('stats.candidates')}
                  value={candidates.total}
                  detail={t('stats.profilesReady', { n: ready })}
                  meter={candidates.total ? ready / candidates.total : 0}
                  tone="candidate"
                />
                <Stat
                  href="/app/interviews"
                  label={t('stats.active')}
                  value={active}
                  detail={t('stats.ofTotal', { n: interviewTotal })}
                  meter={interviewTotal ? active / interviewTotal : 0}
                  tone="candidate"
                />
                <Stat
                  href="/app/interviews"
                  label={t('stats.awaiting')}
                  value={invited}
                  detail={t('stats.awaitingDetail')}
                  meter={interviewTotal ? invited / interviewTotal : 0}
                />
              </dl>

              <div className="hm-stagger grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,7fr)_minmax(0,5fr)]">
                <section aria-labelledby="recent-title" data-tour="recent" className="space-y-3">
                  <div className="flex items-baseline justify-between">
                    <h2 id="recent-title" className="label-mono text-text-3">
                      {t('recent')}
                    </h2>
                    <Link
                      href="/app/interviews"
                      className="font-mono text-xs text-amber-text hover:underline"
                    >
                      {t('seeAll')} →
                    </Link>
                  </div>
                  {recent.length === 0 ? (
                    <div className="border border-dashed border-border p-6 text-sm text-text-2">
                      {t('noInterviews')}
                    </div>
                  ) : (
                    <ol className="hm-stagger divide-y divide-border border border-border bg-panel">
                      {recent.map((i) => (
                        <li
                          key={i.id}
                          className="flex items-center justify-between gap-4 px-4 py-3"
                        >
                          <div className="min-w-0">
                            <p className="truncate font-medium">{i.candidateName}</p>
                            <p className="truncate font-mono text-xs text-text-3">
                              {i.jobTitle} · {dates.date(i.createdAt)}
                            </p>
                          </div>
                          <StatusChip
                            tone={interviewTone(i.status)}
                            label={ts(i.status)}
                            live={isLiveStatus(i.status)}
                          />
                        </li>
                      ))}
                    </ol>
                  )}
                </section>

                <QuickActions />
              </div>
            </div>
          );
        }}
      </LoadState>

      <section data-tour="settings" className="border border-border bg-panel p-6">
        {session.role === 'OWNER' ? (
          <div className="grid grid-cols-1 gap-8 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
            <div data-tour="settings-invite">
              {demo ? (
                // Demo: invitar correos reales está bloqueado por la API (demo_feature_disabled).
                <div className="space-y-3">
                  <h2 className="font-condensed text-2xl font-semibold">{tr('invite.title')}</h2>
                  <DemoLockNotice feature="invites" />
                </div>
              ) : (
                <InviteMemberForm orgId={orgId} />
              )}
            </div>
            <div className="space-y-8 border-t border-border pt-6 lg:border-l lg:border-t-0 lg:pl-8 lg:pt-0">
              <div data-tour="settings-grading">
                <GradingSettingsForm orgId={orgId} />
              </div>
              <div data-tour="settings-privacy" className="border-t border-border pt-6">
                <PrivacySettingsForm orgId={orgId} />
              </div>
            </div>
          </div>
        ) : (
          <Notice tone="info">{tr('invite.ownerOnly')}</Notice>
        )}
        <div className="mt-8 border-t border-border pt-6">
          <TourPreferences />
        </div>
      </section>
    </div>
  );
}

function Stat({
  href,
  label,
  value,
  detail,
  meter,
  tone = 'amber',
}: {
  href: string;
  label: string;
  value: number;
  detail: string;
  meter: number;
  tone?: 'amber' | 'candidate';
}) {
  return (
    <div className="group relative bg-panel p-5 transition-colors hover:bg-panel-raised">
      <dt className="label-mono text-text-3">
        <Link
          href={href}
          className="after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-ring"
        >
          {label}
        </Link>
      </dt>
      <dd className="mt-3 space-y-3">
        <CountUp
          value={value}
          className="block font-condensed text-5xl font-semibold leading-none"
        />
        <SegmentedMeter
          value={meter}
          segments={16}
          tone={tone}
          label={`${label}: ${detail}`}
          animate
        />
        <span className="block font-mono text-xs text-text-3">{detail}</span>
      </dd>
      {/* Línea de acento que se dibuja al pasar el mouse o enfocar: marca a dónde lleva el clic. */}
      <span
        aria-hidden
        className={cn(
          'absolute inset-x-0 top-0 h-0.5 origin-left scale-x-0 transition-transform duration-300 ease-out',
          'group-focus-within:scale-x-100 group-hover:scale-x-100 motion-reduce:transition-none',
          tone === 'candidate' ? 'bg-candidate' : 'bg-amber-mark',
        )}
      />
      <span
        aria-hidden
        className={cn(
          'absolute right-4 top-4 font-mono text-xs text-text-3 transition-transform duration-150',
          'group-hover:translate-x-0.5 group-hover:text-amber-text',
        )}
      >
        →
      </span>
    </div>
  );
}

function QuickActions() {
  const t = useTranslations('dashboard');
  const actions = [
    { href: '/app/jobs/new', label: t('actions.newJob'), detail: t('actions.newJobDetail') },
    {
      href: '/app/candidates/new',
      label: t('actions.upload'),
      detail: t('actions.uploadDetail'),
    },
    {
      href: '/app/interviews/new',
      label: t('actions.invite'),
      detail: t('actions.inviteDetail'),
    },
  ];
  return (
    <HudFrame data-tour="quick" className="self-start p-5">
      <div className="mb-4 flex items-center justify-between gap-3">
        <MonoLabel>{t('quick')}</MonoLabel>
        <span className="flex items-center gap-1.5 text-xs text-text-3">
          {t('paletteHint')} <Kbd>⌘K</Kbd>
        </span>
      </div>
      <ul className="space-y-1">
        {actions.map((a, index) => (
          <li key={a.href}>
            <Link
              href={a.href}
              className="group flex items-start gap-3 px-2 py-2.5 transition-colors hover:bg-panel-raised"
            >
              <span className="pt-0.5 font-mono text-xs text-amber-text">
                {String(index + 1).padStart(2, '0')}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block font-medium group-hover:text-amber-text">{a.label}</span>
                <span className="block text-sm text-text-3">{a.detail}</span>
              </span>
              <span
                aria-hidden
                className="text-text-3 transition-transform duration-150 group-hover:translate-x-1 group-hover:text-amber-text motion-reduce:transition-none"
              >
                →
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </HudFrame>
  );
}
