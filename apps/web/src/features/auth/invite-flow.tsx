'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { acceptInvitationRequestSchema, type InvitationPreview } from '@hiremind/shared';
import { Button, buttonVariants, Notice, Skeleton, Tag, TextField } from '@hiremind/ui';
import { authApi } from '@/lib/api/auth';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { DEFAULT_AFTER_LOGIN } from '@/lib/auth/redirect';
import { GoogleSignIn } from './google-sign-in';
import { PasswordField } from './password-field';
import { useApiErrorText, useForm } from './use-form';

type PreviewState =
  | { status: 'loading' }
  | { status: 'invalid' }
  | { status: 'error'; code: ApiErrorCode }
  | { status: 'ready'; preview: InvitationPreview };

// Mismo rango que acceptInvitationRequestSchema.token: evita llamar a la API con basura.
const tokenShape = acceptInvitationRequestSchema.shape.token;

export function InviteFlow({ token }: { token: string }) {
  const t = useTranslations('invite');
  const [state, setState] = useState<PreviewState>(() =>
    tokenShape.safeParse(token).success ? { status: 'loading' } : { status: 'invalid' },
  );

  useEffect(() => {
    if (!tokenShape.safeParse(token).success) return;
    const controller = new AbortController();
    authApi
      .previewInvitation(token, controller.signal)
      .then((preview) => setState({ status: 'ready', preview }))
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        if (isApiError(error) && (error.code === 'not_found' || error.code === 'bad_request')) {
          setState({ status: 'invalid' });
        } else {
          setState({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
        }
      });
    return () => controller.abort();
  }, [token]);

  if (state.status === 'loading') {
    return (
      <div className="space-y-5" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-11 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    );
  }

  if (state.status === 'invalid' || state.status === 'error') {
    return <InvalidInvitation code={state.status === 'error' ? state.code : null} />;
  }

  return <AcceptForm token={token} preview={state.preview} />;
}

function InvalidInvitation({ code }: { code: ApiErrorCode | null }) {
  const t = useTranslations('invite');
  const apiErrorText = useApiErrorText();
  return (
    <div className="space-y-6">
      <h2 className="font-condensed text-2xl font-semibold">{t('invalidTitle')}</h2>
      <Notice tone="fail">{code ? apiErrorText(code) : t('invalid')}</Notice>
      <Link href="/login" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
        {t('toLogin')}
      </Link>
    </div>
  );
}

function AcceptForm({ token, preview }: { token: string; preview: InvitationPreview }) {
  const t = useTranslations('invite');
  const tr = useTranslations('roles');
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const form = useForm({ name: '', password: '' });

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = form.validate(acceptInvitationRequestSchema, event.currentTarget, { token });
    if (!result.ok) return;
    void form.run(async () => {
      await authApi.acceptInvitation(result.data);
      router.replace(DEFAULT_AFTER_LOGIN);
    });
  };

  return (
    <form noValidate onSubmit={onSubmit} aria-labelledby="invite-title" className="space-y-6">
      <h2 id="invite-title" className="text-balance font-condensed text-2xl font-semibold">
        {t('headlineOrg', { organization: preview.organizationName })}
      </h2>

      {/* Datos fijados por quien invita: solo lectura */}
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 border border-border bg-code p-4 font-mono text-xs text-code-foreground">
        <dt className="label-mono text-code-foreground/60">{t('organization')}</dt>
        <dd className="truncate">{preview.organizationName}</dd>
        <dt className="label-mono text-code-foreground/60">{t('email')}</dt>
        <dd className="truncate text-candidate">{preview.email}</dd>
        <dt className="label-mono text-code-foreground/60">{t('role')}</dt>
        <dd>
          <Tag tone="amber">{tr(preview.role)}</Tag>
        </dd>
      </dl>

      {form.apiError ? (
        <Notice id={form.noticeId} tone="fail">
          {form.apiError === 'not_found' ? t('invalid') : apiErrorText(form.apiError)}
        </Notice>
      ) : null}

      {/* Con Google: la invitación se acepta si el correo verificado coincide con el invitado */}
      <GoogleSignIn intent="invite" invite={token} />

      <div className="space-y-4">
        {/* Campo oculto para que el gestor de contraseñas asocie la cuenta al correo invitado */}
        <input type="hidden" name="username" autoComplete="username" value={preview.email} />
        <TextField
          {...form.field('name')}
          id="invite-name"
          label={t('name')}
          autoComplete="name"
          required
          maxLength={100}
        />
        <PasswordField
          {...form.field('password')}
          id="invite-password"
          label={t('password')}
          hint={t('passwordHint')}
          autoComplete="new-password"
          required
          minLength={12}
          maxLength={128}
        />
      </div>

      <Button type="submit" size="lg" className="w-full" loading={form.submitting}>
        {form.submitting ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}
