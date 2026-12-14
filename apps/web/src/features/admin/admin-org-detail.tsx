'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { interviewStatusSchema, type PlatformOrgDetail } from '@hiremind/shared';
import {
  Button,
  cn,
  DataTable,
  Notice,
  PageHeader,
  SegmentedMeter,
  Skeleton,
  SkeletonRows,
  StatusChip,
  type DataColumn,
} from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { ListLoadMore } from '@/features/shell/list-load-more';
import { LoadState } from '@/features/shell/load-state';
import { useCursorList } from '@/features/shell/use-cursor-list';
import { useResource } from '@/features/shell/use-resource';
import { adminApi } from '@/lib/api/admin';
import { AuditEntries } from './audit-entries';
import { PendingInvitations } from './pending-invitations';
import { BudgetPanel } from './admin-overview';
import { orgStatusView, useAdminFormat } from './format';
import { QuotaForm } from './quota-form';
import { SuspendDialog } from './suspend-dialog';
import { AiUsageTable } from './usage-table';

/** Detalle de una empresa: uso, gasto de IA, cuotas, suspensión y bitácora (sin datos de candidatos). */
export function AdminOrgDetail({ orgId, created = false }: { orgId: string; created?: boolean }) {
  const t = useTranslations('admin.detail');
  const { state, reload, replace } = useResource(`admin:org:${orgId}`, (signal) =>
    adminApi.getOrg(orgId, signal),
  );

  if (state.status === 'error' && state.code === 'not_found') {
    return (
      <div className="space-y-4">
        <Notice tone="fail">{t('notFound')}</Notice>
        <Link href="/admin/orgs" className="font-mono text-xs text-amber-text underline">
          {t('back')}
        </Link>
      </div>
    );
  }

  return (
    <LoadState
      resource={state}
      onRetry={reload}
      loadingLabel={t('loading')}
      skeleton={
        <div className="space-y-4">
          <Skeleton className="h-24" />
          <Skeleton className="h-64" />
        </div>
      }
    >
      {(detail) => <DetailBody detail={detail} created={created} onChange={replace} />}
    </LoadState>
  );
}

function DetailBody({
  detail,
  created,
  onChange,
}: {
  detail: PlatformOrgDetail;
  created: boolean;
  onChange: (detail: PlatformOrgDetail) => void;
}) {
  const t = useTranslations('admin.detail');
  const ts = useTranslations('admin.orgs.statuses');
  const ti = useTranslations('interviews.statuses');
  const f = useAdminFormat();
  const dates = useDateFormat();
  const org = detail.organization;
  const status = orgStatusView(org);
  const [dialog, setDialog] = useState<'suspend' | 'unsuspend' | null>(null);
  const [notice, setNotice] = useState<'suspended' | 'unsuspended' | null>(null);
  const quota = org.quotas.effective.interviewsPerDay;
  const quotaRatio = quota > 0 ? org.interviewsToday / quota : org.interviewsToday > 0 ? 1 : 0;

  const taskColumns: DataColumn<PlatformOrgDetail['aiByTask'][number]>[] = [
    {
      id: 'task',
      header: t('tasks.task'),
      rowHeader: true,
      cell: (r) => <code className="font-mono text-xs">{r.task}</code>,
    },
    { id: 'calls', header: t('tasks.calls'), className: 'text-right', cell: (r) => f.int(r.calls) },
    { id: 'cost', header: t('tasks.cost'), className: 'text-right', cell: (r) => f.usd(r.costUsd) },
  ];

  const byStatus = interviewStatusSchema.options
    .map((s) => ({ status: s, n: detail.interviewsByStatus[s] ?? 0 }))
    .filter((x) => x.n > 0);

  return (
    <div className="space-y-10">
      <PageHeader
        eyebrow={t('eyebrow', { slug: org.slug })}
        title={org.name}
        lede={t('lede', { date: dates.date(org.createdAt), members: org.members, jobs: org.jobs })}
        actions={
          <div data-tour="admin-org-suspend" className="flex flex-wrap items-center gap-3">
            <StatusChip tone={status.tone} label={ts(status.key)} />
            {org.status === 'SUSPENDED' ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog('unsuspend');
                }}
              >
                {t('unsuspend')}
              </Button>
            ) : (
              <Button
                variant="danger"
                onClick={() => {
                  setDialog('suspend');
                }}
              >
                {t('suspend')}
              </Button>
            )}
          </div>
        }
      />

      <div aria-live="polite">
        {created && notice === null ? (
          <Notice tone="pass" className="mb-3">
            {t('notice.created')}
          </Notice>
        ) : null}
        {notice ? (
          <Notice tone={notice === 'suspended' ? 'warn' : 'pass'}>{t(`notice.${notice}`)}</Notice>
        ) : null}
        {org.status === 'SUSPENDED' && org.suspendedAt ? (
          <Notice tone="warn" className="mt-3">
            {t('suspendedSince', { at: dates.dateTime(org.suspendedAt) })}
          </Notice>
        ) : null}
        {org.isDemo && org.demoExpiresAt ? (
          <Notice tone="info" className="mt-3">
            {t('demo', { at: dates.dateTime(org.demoExpiresAt) })}
          </Notice>
        ) : null}
      </div>

      <section
        aria-labelledby="admin-org-usage-title"
        data-tour="admin-org-usage"
        className="space-y-3"
      >
        <h2 id="admin-org-usage-title" className="label-mono text-text-3">
          {t('usage.title')}
        </h2>
        <div className="grid grid-cols-1 gap-px border border-border bg-border lg:grid-cols-3">
          <div className="space-y-3 bg-panel p-5">
            <p className="label-mono text-text-3">{t('usage.interviewsToday')}</p>
            <p className="font-condensed text-3xl font-semibold tabular-nums">
              {f.int(org.interviewsToday)}{' '}
              <span className="font-mono text-sm font-normal text-text-3">/ {f.int(quota)}</span>
            </p>
            <SegmentedMeter
              value={quotaRatio}
              tone={quotaRatio >= 1 ? 'fail' : quotaRatio >= 0.8 ? 'amber' : 'candidate'}
              label={t('usage.quotaMeter', { n: org.interviewsToday, quota })}
            />
            <p className="font-mono text-xs text-text-3">
              {t('usage.interviewsTotal', { n: org.interviews })}
            </p>
          </div>
          <div className="bg-panel">
            <BudgetPanel budget={org.budget} tour="admin-org-budget" />
          </div>
          <div className="space-y-2 bg-panel p-5">
            <p className="label-mono text-text-3">{t('usage.voice')}</p>
            <p className="font-condensed text-3xl font-semibold tabular-nums">
              {f.minutes(detail.voiceThisMonth.minutes)}{' '}
              <span className="font-mono text-sm font-normal text-text-3">{t('usage.min')}</span>
            </p>
            <p className="font-mono text-xs text-text-3">
              {t('usage.voiceDetail', {
                sessions: detail.voiceThisMonth.sessions,
                p50: f.ms(detail.voiceThisMonth.latencyP50Ms),
                p95: f.ms(detail.voiceThisMonth.latencyP95Ms),
              })}
            </p>
          </div>
        </div>
        <p>
          <Link
            href={`/admin/ai-spend?groupBy=job&orgId=${encodeURIComponent(org.id)}`}
            className="font-mono text-sm text-amber-text hover:underline"
          >
            {t('spendLink')} →
          </Link>
        </p>
      </section>

      <section
        aria-labelledby="admin-org-models-title"
        data-tour="admin-org-models"
        className="space-y-3"
      >
        <h2 id="admin-org-models-title" className="label-mono text-text-3">
          {t('models.title')}
        </h2>
        <AiUsageTable
          caption={t('models.caption')}
          firstHeader={t('models.model')}
          rows={detail.aiByModel.map((m) => ({
            ...m,
            key: `${m.provider}:${m.model}`,
            label: m.model,
            sub: m.provider,
          }))}
        />
      </section>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-2">
        <section aria-labelledby="admin-org-tasks" className="space-y-3">
          <h2 id="admin-org-tasks" className="label-mono text-text-3">
            {t('tasks.title')}
          </h2>
          <DataTable
            caption={t('tasks.title')}
            columns={taskColumns}
            rows={detail.aiByTask}
            rowKey={(r) => r.task}
            empty={t('tasks.empty')}
          />
        </section>
        <section aria-labelledby="admin-org-statuses" className="space-y-3">
          <h2 id="admin-org-statuses" className="label-mono text-text-3">
            {t('statuses.title')}
          </h2>
          {byStatus.length === 0 ? (
            <p className="border border-dashed border-border p-5 text-sm text-text-3">
              {t('statuses.empty')}
            </p>
          ) : (
            <dl className="divide-y divide-border border border-border bg-panel">
              {byStatus.map((x) => (
                <div key={x.status} className="flex items-center justify-between px-4 py-2.5">
                  <dt className="text-sm">{ti(x.status)}</dt>
                  <dd className="font-mono text-sm tabular-nums">{f.int(x.n)}</dd>
                </div>
              ))}
            </dl>
          )}
        </section>
      </div>

      <PendingInvitations detail={detail} onChange={onChange} />

      <QuotaForm
        key={JSON.stringify(org.quotas.configured)}
        orgId={org.id}
        quotas={org.quotas}
        onSaved={onChange}
      />

      <section aria-labelledby="admin-org-audit" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="admin-org-audit" className="label-mono text-text-3">
            {t('audit.title')}
          </h2>
          <Link
            href={`/admin/audit?orgId=${encodeURIComponent(org.id)}`}
            className="font-mono text-xs text-amber-text hover:underline"
          >
            {t('audit.all')} →
          </Link>
        </div>
        <AuditEntries entries={detail.platformAudit} showOrg={false} empty={t('audit.empty')} />
      </section>

      <OrgActivity orgId={org.id} />

      <SuspendDialog
        mode={dialog ?? 'suspend'}
        open={dialog !== null}
        org={org}
        onClose={() => {
          setDialog(null);
        }}
        onDone={(next) => {
          setNotice(dialog === 'unsuspend' ? 'unsuspended' : 'suspended');
          setDialog(null);
          onChange(next);
        }}
      />
    </div>
  );
}

/** Códigos de acción en lista blanca para buscar su texto (a.b_c -> a__b_c en los mensajes). */
const ACTION_CODE = /^[a-z_]+(\.[a-z_]+)*$/;

/**
 * Actividad de la empresa (AuditLog), paginada por cursor con "Cargar más". Cada acción conocida
 * se lee en lenguaje natural y el código queda debajo en mono; una desconocida muestra el código.
 */
function OrgActivity({ orgId }: { orgId: string }) {
  const t = useTranslations('admin.detail.activity');
  const dates = useDateFormat();
  const list = useCursorList(`admin:org-activity:${orgId}`, (cursor, signal) =>
    adminApi.orgActivity(orgId, { cursor }, signal),
  );
  const label = (action: string): string | null => {
    if (!ACTION_CODE.test(action)) return null;
    // Clave dinámica: el código viene de la API; t.has evita mostrar una clave inexistente.
    const key = `actions.${action.replaceAll('.', '__')}` as Parameters<typeof t>[0];
    return t.has(key) ? t(key) : null;
  };
  return (
    <section aria-labelledby="admin-org-activity" className="space-y-3">
      <h2 id="admin-org-activity" className="label-mono text-text-3">
        {t('title')}
      </h2>
      <LoadState
        resource={list.resource}
        onRetry={list.reload}
        loadingLabel={t('title')}
        skeleton={<SkeletonRows rows={4} className="border-y" />}
      >
        {(items) =>
          items.length === 0 ? (
            <p className="border border-dashed border-border p-5 text-sm text-text-3">
              {t('empty')}
            </p>
          ) : (
            <div>
              <ol
                aria-label={t('caption')}
                className="divide-y divide-border border border-border bg-panel"
              >
                {items.map((a) => {
                  const text = label(a.action);
                  return (
                    <li
                      key={a.id}
                      data-row-key={a.id}
                      tabIndex={-1}
                      className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring"
                    >
                      <span className="min-w-0 space-y-0.5">
                        {text ? <span className="block text-sm">{text}</span> : null}
                        <span className="flex flex-wrap items-center gap-2">
                          <code
                            className={cn(
                              'font-mono text-xs',
                              text ? 'text-text-3' : 'text-foreground',
                            )}
                          >
                            {text ? <span className="sr-only">{t('code')}: </span> : null}
                            {a.action}
                          </code>
                          {a.targetType ? (
                            <span className="font-mono text-xs text-text-3">{a.targetType}</span>
                          ) : null}
                        </span>
                      </span>
                      <span className="flex items-center gap-3 font-mono text-xs text-text-3">
                        <span>{t(`actor.${a.actorKind}`)}</span>
                        <time dateTime={a.createdAt}>{dates.dateTime(a.createdAt)}</time>
                      </span>
                    </li>
                  );
                })}
              </ol>
              {list.loadingMore ? <SkeletonRows rows={3} className="border-b" /> : null}
              <ListLoadMore list={list} />
            </div>
          )
        }
      </LoadState>
    </section>
  );
}
