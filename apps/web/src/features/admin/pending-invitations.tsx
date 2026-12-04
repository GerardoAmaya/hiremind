'use client';

import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { localeSchema, type PlatformInvitation, type PlatformOrgDetail } from '@hiremind/shared';
import { Button, Notice, StatusChip, Tag } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { adminApi } from '@/lib/api/admin';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { InvitePersonDialog } from './invite-dialogs';

/**
 * Invitaciones pendientes de la empresa e "Invitar persona". Reenviar es invitar de nuevo al
 * mismo correo y rol (como en la empresa): el link anterior deja de servir. No hay revocar en el
 * flujo de invitaciones de la empresa, así que el panel tampoco lo inventa.
 */
export function PendingInvitations({
  detail,
  onChange,
}: {
  detail: PlatformOrgDetail;
  onChange: (detail: PlatformOrgDetail) => void;
}) {
  const t = useTranslations('admin.invite.pending');
  const tr = useTranslations('roles');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const uiLocale = useLocale();
  const org = detail.organization;
  const [open, setOpen] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ kind: 'sent' | 'resent'; email: string } | null>(null);
  const [error, setError] = useState<ApiErrorCode | null>(null);
  // Una demo es efímera y una empresa suspendida no recibe gente nueva (la API también lo exige).
  const blocked = org.isDemo ? 'demo' : org.status === 'SUSPENDED' ? 'suspended' : null;

  const resend = (invitation: PlatformInvitation) => {
    const locale = localeSchema.safeParse(uiLocale);
    setBusyId(invitation.id);
    setError(null);
    adminApi
      .invite(org.id, {
        email: invitation.email,
        role: invitation.role,
        locale: locale.success ? locale.data : 'es',
      })
      .then((next) => {
        setBusyId(null);
        setNotice({ kind: 'resent', email: invitation.email });
        onChange(next);
      })
      .catch((err: unknown) => {
        setBusyId(null);
        setError(isApiError(err) ? err.code : 'internal');
      });
  };

  return (
    <section
      aria-labelledby="admin-org-invites-title"
      data-tour="admin-org-invites"
      className="space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="admin-org-invites-title" className="label-mono text-text-3">
          {t('title')}
        </h2>
        {blocked === null ? (
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setOpen(true);
            }}
          >
            + {t('invite')}
          </Button>
        ) : (
          <span className="font-mono text-xs text-text-3">{t(`blocked.${blocked}`)}</span>
        )}
      </div>

      <div aria-live="polite" className="space-y-2">
        {notice ? (
          <Notice tone="pass">{t(`notice.${notice.kind}`, { email: notice.email })}</Notice>
        ) : null}
        {error ? <Notice tone="fail">{apiErrorText(error)}</Notice> : null}
      </div>

      {detail.pendingInvitations.length === 0 ? (
        <p className="border border-dashed border-border p-5 text-sm text-text-3">{t('empty')}</p>
      ) : (
        <ul className="divide-y divide-border border border-border bg-panel">
          {detail.pendingInvitations.map((invitation) => (
            <li
              key={invitation.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3"
            >
              <span className="min-w-0">
                <span className="block break-all font-mono text-sm">{invitation.email}</span>
                <span className="block font-mono text-xs text-text-3">
                  {invitation.status === 'EXPIRED'
                    ? t('expiredOn', { date: dates.dateTime(invitation.expiresAt) })
                    : t('expires', { date: dates.dateTime(invitation.expiresAt) })}
                </span>
              </span>
              <span className="flex flex-wrap items-center gap-2">
                <Tag>{tr(invitation.role)}</Tag>
                <StatusChip
                  tone={invitation.status === 'EXPIRED' ? 'fail' : 'amber'}
                  label={t(`statuses.${invitation.status}`)}
                />
                {blocked === null ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    loading={busyId === invitation.id}
                    disabled={busyId !== null}
                    aria-label={t('resendLabel', { email: invitation.email })}
                    onClick={() => {
                      resend(invitation);
                    }}
                  >
                    {t('resend')}
                  </Button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
      )}

      <InvitePersonDialog
        open={open}
        org={org}
        onClose={() => {
          setOpen(false);
        }}
        onDone={(next) => {
          const sent = next.pendingInvitations[0]?.email ?? '';
          setOpen(false);
          setError(null);
          setNotice({ kind: 'sent', email: sent });
          onChange(next);
        }}
      />
    </section>
  );
}
