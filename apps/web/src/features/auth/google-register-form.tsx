'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { googleCompleteRequestSchema, type GooglePendingResponse } from '@hiremind/shared';
import { Button, buttonVariants, Notice, Skeleton, TextField } from '@hiremind/ui';
import { authApi } from '@/lib/api/auth';
import { DEFAULT_AFTER_LOGIN } from '@/lib/auth/redirect';
import { useApiErrorText, useForm } from './use-form';

type PendingState =
  | { status: 'loading' }
  | { status: 'expired' }
  | { status: 'ready'; profile: GooglePendingResponse };

/**
 * Alta con Google, paso 2: Google ya verificó a la persona (cookie firmada hm_gp); solo falta el
 * nombre de la organización. Nada se crea hasta enviar este formulario.
 */
export function GoogleRegisterForm() {
  const t = useTranslations('google.register');
  const [state, setState] = useState<PendingState>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    authApi
      .googlePending(controller.signal)
      .then((profile) => setState({ status: 'ready', profile }))
      .catch(() => {
        // 401 (cookie vencida, ausente o ya usada) o cualquier fallo: se vuelve a empezar.
        if (!controller.signal.aborted) setState({ status: 'expired' });
      });
    return () => controller.abort();
  }, []);

  if (state.status === 'loading') {
    return (
      <div className="space-y-5" aria-busy="true">
        <p role="status" className="label-mono text-text-3">
          {t('loading')}
        </p>
        <Skeleton className="h-8 w-3/4" />
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-11 w-full" />
      </div>
    );
  }

  if (state.status === 'expired') {
    return (
      <div className="space-y-6">
        <h2 className="font-condensed text-2xl font-semibold">{t('expiredTitle')}</h2>
        <Notice tone="warn">{t('expired')}</Notice>
        <Link href="/register" className={buttonVariants({ variant: 'outline', size: 'lg' })}>
          {t('toRegister')}
        </Link>
      </div>
    );
  }

  return <CompleteForm profile={state.profile} />;
}

function CompleteForm({ profile }: { profile: GooglePendingResponse }) {
  const t = useTranslations('google.register');
  const tr = useTranslations('register');
  const locale = useLocale();
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const form = useForm({ organizationName: '' });

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const result = form.validate(googleCompleteRequestSchema, event.currentTarget, { locale });
    if (!result.ok) return;
    void form.run(async () => {
      await authApi.googleComplete(result.data);
      router.replace(DEFAULT_AFTER_LOGIN);
    });
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-labelledby="google-register-title"
      className="space-y-6"
    >
      <h2 id="google-register-title" className="font-condensed text-2xl font-semibold">
        {t('title')}
      </h2>

      {/* Identidad confirmada por Google: solo lectura */}
      <dl className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-2 border border-border bg-code p-4 font-mono text-xs text-code-foreground">
        <dt className="label-mono text-code-foreground/60">{t('name')}</dt>
        <dd className="truncate">{profile.name}</dd>
        <dt className="label-mono text-code-foreground/60">{t('email')}</dt>
        <dd className="truncate text-candidate">{profile.email}</dd>
      </dl>

      {form.apiError ? (
        <Notice id={form.noticeId} tone="fail">
          {apiErrorText(form.apiError)}
        </Notice>
      ) : null}

      <TextField
        {...form.field('organizationName')}
        id="google-register-org"
        label={tr('organizationName')}
        hint={tr('organizationHint')}
        autoComplete="organization"
        required
        maxLength={100}
      />

      <Button type="submit" size="lg" className="w-full" loading={form.submitting}>
        {form.submitting ? t('submitting') : t('submit')}
      </Button>
    </form>
  );
}
