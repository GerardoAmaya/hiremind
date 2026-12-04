'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { PlatformAuditEntry } from '@hiremind/shared';
import { Tag, type TagProps } from '@hiremind/ui';
import { useDateFormat } from '@/features/shell/format';

type AuditValue = string | number | boolean | null;

const ACTION_TONE: Record<PlatformAuditEntry['action'], NonNullable<TagProps['tone']>> = {
  'platform.org.suspended': 'fail',
  'platform.org.unsuspended': 'pass',
  'platform.org.quotas_updated': 'candidate',
  'platform.user.suspended': 'fail',
  'platform.user.reactivated': 'pass',
  'platform.org.created': 'pass',
  'platform.invitation.created': 'candidate',
  'org.ai_budget.warning': 'amber',
  'org.ai_budget.exceeded': 'fail',
  'org.interview_quota.exceeded': 'amber',
};

type ActionKey<S extends string> = S extends `${infer A}.${infer B}` ? `${A}_${ActionKey<B>}` : S;

/** Clave de traducción de una acción: next-intl no admite "." dentro de una clave. */
export function actionKey<A extends PlatformAuditEntry['action']>(action: A): ActionKey<A> {
  return action.replaceAll('.', '_') as ActionKey<A>;
}

/** Cambios campo a campo: solo las claves que difieren entre antes y después. */
export function auditDiff(
  before: Record<string, AuditValue> | null,
  after: Record<string, AuditValue> | null,
): { key: string; from: AuditValue | undefined; to: AuditValue | undefined }[] {
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after ?? {})]);
  return [...keys]
    .sort()
    .map((key) => ({ key, from: before?.[key], to: after?.[key] }))
    .filter((d) => d.from !== d.to);
}

function show(value: AuditValue | undefined, none: string): string {
  return value === undefined || value === null ? none : String(value);
}

/** Sobre qué se actuó: la empresa o, en Personas, la cuenta (con enlace a su detalle). */
function AuditTarget({ entry }: { entry: PlatformAuditEntry }) {
  const t = useTranslations('admin.audit');
  if (entry.organization) {
    return (
      <Link
        href={`/admin/orgs/${encodeURIComponent(entry.organization.id)}`}
        className="hover:text-amber-text"
      >
        {entry.organization.name}
      </Link>
    );
  }
  if (entry.targetUser) {
    return (
      <Link
        href={`/admin/users/${encodeURIComponent(entry.targetUser.id)}`}
        className="block hover:text-amber-text"
      >
        <span className="block">{entry.targetUser.name}</span>
        <span className="block font-mono text-xs text-text-3">{entry.targetUser.email}</span>
      </Link>
    );
  }
  return <span className="font-mono text-xs text-text-3">{t('none')}</span>;
}

/** Lista de entradas de la bitácora de la plataforma (tabla densa). */
export function AuditEntries({
  entries,
  showOrg,
  empty,
  tour,
}: {
  entries: readonly PlatformAuditEntry[];
  showOrg: boolean;
  empty: string;
  tour?: string;
}) {
  const t = useTranslations('admin.audit');
  const dates = useDateFormat();
  const none = t('none');
  const th = 'label-mono whitespace-nowrap px-4 py-2.5 font-normal text-text-3';
  return (
    <div
      role="region"
      aria-label={t('tableCaption')}
      tabIndex={0}
      data-tour={tour}
      className="relative overflow-x-auto border border-border bg-panel"
    >
      <table className="w-full border-collapse text-left text-sm">
        <caption className="sr-only">{t('tableCaption')}</caption>
        <thead>
          <tr className="border-b border-border bg-inset">
            <th scope="col" className={th}>
              {t('columns.when')}
            </th>
            <th scope="col" className={th}>
              {t('columns.action')}
            </th>
            {showOrg ? (
              <th scope="col" className={th}>
                {t('columns.org')}
              </th>
            ) : null}
            <th scope="col" className={th}>
              {t('columns.actor')}
            </th>
            <th scope="col" className={th}>
              {t('columns.detail')}
            </th>
          </tr>
        </thead>
        <tbody>
          {entries.length === 0 ? (
            <tr>
              <td colSpan={showOrg ? 5 : 4} className="px-4 py-10 text-center text-text-3">
                {empty}
              </td>
            </tr>
          ) : (
            entries.map((entry) => {
              const diff = auditDiff(entry.before, entry.after);
              return (
                <tr key={entry.id} className="border-b border-border align-top last:border-b-0">
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-xs text-text-3">
                    {dates.dateTime(entry.createdAt)}
                  </td>
                  <td className="px-4 py-3">
                    <Tag tone={ACTION_TONE[entry.action]}>
                      {t(`actions.${actionKey(entry.action)}`)}
                    </Tag>
                  </td>
                  {showOrg ? (
                    <td className="px-4 py-3">
                      <AuditTarget entry={entry} />
                    </td>
                  ) : null}
                  <td className="px-4 py-3 text-sm">
                    {entry.actor ? (
                      <span className="block">
                        <span className="block">{entry.actor.name}</span>
                        <span className="block font-mono text-xs text-text-3">
                          {entry.actor.email}
                        </span>
                      </span>
                    ) : (
                      <span className="font-mono text-xs text-text-3">{t('system')}</span>
                    )}
                  </td>
                  <td className="space-y-1.5 px-4 py-3">
                    {entry.reason ? <p className="text-sm text-text-2">“{entry.reason}”</p> : null}
                    {diff.length > 0 ? (
                      <ul className="space-y-0.5 font-mono text-xs">
                        {diff.map((d) => (
                          <li key={d.key}>
                            <span className="text-text-3">{d.key}:</span>{' '}
                            <span className="text-fail line-through decoration-1">
                              {show(d.from, none)}
                            </span>{' '}
                            <span aria-hidden className="text-text-3">
                              →
                            </span>
                            <span className="sr-only">{t('to')}</span>{' '}
                            <span className="text-pass">{show(d.to, none)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}
