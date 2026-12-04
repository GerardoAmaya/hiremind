'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { PlatformUserDetail } from '@hiremind/shared';
import { Button, Notice, PageHeader, Skeleton, StatusChip, Tag } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';
import { LoadState } from '@/features/shell/load-state';
import { useResource } from '@/features/shell/use-resource';
import { adminApi } from '@/lib/api/admin';
import { useAdminSession } from './admin-session';
import { AuditEntries } from './audit-entries';
import { orgStatusView, useAdminFormat } from './format';
import { AuthMethods, userStatusView } from './user-bits';
import { UserSuspendDialog, type UserSuspendMode } from './user-suspend-dialog';

/** Detalle de una cuenta: membresías, métodos de acceso, actividad, suspensión y bitácora. */
export function AdminUserDetail({ userId }: { userId: string }) {
  const t = useTranslations('admin.userDetail');
  const { state, reload, replace } = useResource(`admin:user:${userId}`, (signal) =>
    adminApi.getUser(userId, signal),
  );

  if (state.status === 'error' && state.code === 'not_found') {
    return (
      <div className="space-y-4">
        <Notice tone="fail">{t('notFound')}</Notice>
        <Link href="/admin/users" className="font-mono text-xs text-amber-text underline">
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
          <Skeleton className="h-40" />
          <Skeleton className="h-48" />
        </div>
      }
    >
      {(detail) => <DetailBody detail={detail} onChange={replace} />}
    </LoadState>
  );
}

function DetailBody({
  detail,
  onChange,
}: {
  detail: PlatformUserDetail;
  onChange: (detail: PlatformUserDetail) => void;
}) {
  const t = useTranslations('admin.userDetail');
  const tu = useTranslations('admin.users');
  const tr = useTranslations('roles');
  const to = useTranslations('admin.orgs.statuses');
  const f = useAdminFormat();
  const dates = useDateFormat();
  const session = useAdminSession();
  const user = detail.user;
  const status = userStatusView(user);
  const [dialog, setDialog] = useState<UserSuspendMode | null>(null);
  const [notice, setNotice] = useState<'suspended' | 'reactivated' | null>(null);
  const isSelf = session?.user.id === user.id;
  // Las reglas las aplica la API; la UI solo evita ofrecer lo que se rechazaría.
  const locked = isSelf ? 'self' : user.isPlatformAdmin ? 'admin' : null;

  return (
    <div className="space-y-10">
      <div>
        <Link href="/admin/users" className="font-mono text-xs text-amber-text hover:underline">
          ← {t('back')}
        </Link>
      </div>
      <PageHeader
        eyebrow={t('eyebrow')}
        title={user.name}
        lede={t('lede', {
          email: user.email,
          date: dates.date(user.createdAt),
          orgs: user.memberships.length,
        })}
        actions={
          <div data-tour="admin-user-suspend" className="flex flex-wrap items-center gap-3">
            <StatusChip tone={status.tone} label={tu(`statuses.${status.key}`)} />
            {user.isPlatformAdmin ? <Tag tone="amber">{tu('adminTag')}</Tag> : null}
            {locked !== null ? (
              <span className="font-mono text-xs text-text-3">{t(`locked.${locked}`)}</span>
            ) : user.status === 'SUSPENDED' ? (
              <Button
                variant="outline"
                onClick={() => {
                  setDialog('reactivate');
                }}
              >
                {t('reactivate')}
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

      <div aria-live="polite" className="space-y-3">
        {notice ? (
          <Notice tone={notice === 'suspended' ? 'warn' : 'pass'}>{t(`notice.${notice}`)}</Notice>
        ) : null}
        {user.status === 'SUSPENDED' && user.suspendedAt ? (
          <Notice tone="warn">
            {t('suspendedSince', { at: dates.dateTime(user.suspendedAt) })}
            {user.suspendedReason ? (
              <span className="mt-1 block text-text-2">“{user.suspendedReason}”</span>
            ) : null}
          </Notice>
        ) : null}
      </div>

      <section
        aria-labelledby="admin-user-access-title"
        data-tour="admin-user-access"
        className="space-y-3"
      >
        <h2 id="admin-user-access-title" className="label-mono text-text-3">
          {t('access.title')}
        </h2>
        <dl className="grid grid-cols-1 gap-px border border-border bg-border md:grid-cols-3">
          <div className="space-y-3 bg-panel p-5">
            <dt className="label-mono text-text-3">{t('access.methods')}</dt>
            <dd>
              <AuthMethods methods={user.authMethods} />
            </dd>
          </div>
          <div className="space-y-2 bg-panel p-5">
            <dt className="label-mono text-text-3">{t('access.lastActive')}</dt>
            <dd>
              {user.lastActiveAt === null ? (
                <span className="font-condensed text-2xl font-semibold text-text-3">
                  {tu('never')}
                </span>
              ) : (
                <>
                  <time
                    dateTime={user.lastActiveAt}
                    className="block font-condensed text-2xl font-semibold"
                  >
                    {dates.relative(user.lastActiveAt)}
                  </time>
                  <span className="block font-mono text-xs text-text-3">
                    {dates.dateTime(user.lastActiveAt)}
                  </span>
                </>
              )}
            </dd>
          </div>
          <div className="space-y-2 bg-panel p-5">
            <dt className="label-mono text-text-3">{t('access.sessions')}</dt>
            <dd>
              <span className="block font-condensed text-2xl font-semibold tabular-nums">
                {f.int(user.activeSessions)}
              </span>
              <span className="block font-mono text-xs text-text-3">
                {t('access.sessionsDetail')}
              </span>
            </dd>
          </div>
        </dl>
      </section>

      <section
        aria-labelledby="admin-user-orgs-title"
        data-tour="admin-user-orgs"
        className="space-y-3"
      >
        <h2 id="admin-user-orgs-title" className="label-mono text-text-3">
          {t('orgs.title')}
        </h2>
        {user.memberships.length === 0 ? (
          <p className="border border-dashed border-border p-5 text-sm text-text-3">
            {t('orgs.empty')}
          </p>
        ) : (
          <ul className="divide-y divide-border border border-border bg-panel">
            {user.memberships.map((m) => {
              const orgStatus = orgStatusView({
                status: m.organization.status,
                isDemo: m.organization.isDemo,
              });
              return (
                <li
                  key={m.organization.id}
                  className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
                >
                  <span className="min-w-0">
                    <Link
                      href={`/admin/orgs/${encodeURIComponent(m.organization.id)}`}
                      className="block font-medium hover:text-amber-text"
                    >
                      {m.organization.name}
                    </Link>
                    <span className="block font-mono text-xs text-text-3">
                      {t('orgs.since', { date: dates.date(m.createdAt) })}
                    </span>
                  </span>
                  <span className="flex flex-wrap items-center gap-2">
                    <Tag>{tr(m.role)}</Tag>
                    <StatusChip tone={orgStatus.tone} label={to(orgStatus.key)} />
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section aria-labelledby="admin-user-audit" className="space-y-3">
        <div className="flex flex-wrap items-baseline justify-between gap-3">
          <h2 id="admin-user-audit" className="label-mono text-text-3">
            {t('audit.title')}
          </h2>
          <Link
            href={`/admin/audit?userId=${encodeURIComponent(user.id)}`}
            className="font-mono text-xs text-amber-text hover:underline"
          >
            {t('audit.all')} →
          </Link>
        </div>
        <AuditEntries entries={detail.platformAudit} showOrg={false} empty={t('audit.empty')} />
      </section>

      <UserSuspendDialog
        mode={dialog ?? 'suspend'}
        open={dialog !== null}
        user={user}
        onClose={() => {
          setDialog(null);
        }}
        onDone={(next) => {
          setNotice(dialog === 'reactivate' ? 'reactivated' : 'suspended');
          setDialog(null);
          onChange(next);
        }}
      />
    </div>
  );
}
