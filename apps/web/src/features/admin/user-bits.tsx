'use client';

import { useTranslations } from 'next-intl';
import type { PlatformUserListItem, UserStatus } from '@hiremind/shared';
import { Tag, type StatusChipTone } from '@hiremind/ui';

/** Estado visible de una cuenta (texto + tono; el color nunca comunica solo). */
export function userStatusView(user: { status: UserStatus }): {
  key: UserStatus;
  tone: StatusChipTone;
} {
  return user.status === 'SUSPENDED'
    ? { key: 'SUSPENDED', tone: 'fail' }
    : { key: 'ACTIVE', tone: 'pass' };
}

/** Cómo entra la cuenta: contraseña y proveedores vinculados. Sin ninguno = solo por invitación. */
export function AuthMethods({ methods }: { methods: PlatformUserListItem['authMethods'] }) {
  const t = useTranslations('admin.users.methods');
  if (!methods.password && methods.providers.length === 0) {
    return <span className="font-mono text-xs text-text-3">{t('none')}</span>;
  }
  return (
    <span className="flex flex-wrap gap-1.5">
      {methods.password ? <Tag>{t('password')}</Tag> : null}
      {methods.providers.map((p) => (
        <Tag key={p} tone="candidate">
          {t(p)}
        </Tag>
      ))}
    </span>
  );
}
