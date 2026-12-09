'use client';

import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { loginRequestSchema, type GoogleErrorCode } from '@hiremind/shared';
import { Button, Notice, TextField } from '@hiremind/ui';
import { authApi } from '@/lib/api/auth';
import { GoogleSignIn } from './google-sign-in';
import { PasswordField } from './password-field';
import { useApiErrorText, useForm } from './use-form';

interface LoginFormProps {
  /** Destino tras entrar, ya saneado en servidor (ruta relativa del mismo origen). */
  readonly next: string;
  /** Si vino del guardián de /app, intentamos reanudar la sesión con el refresh antes de pedir datos. */
  readonly tryResume: boolean;
  readonly expired: boolean;
  /** Motivo por el que la entrada con Google volvió al login (?error=...). */
  readonly googleError: GoogleErrorCode | null;
}

export function LoginForm({ next, tryResume, expired, googleError }: LoginFormProps) {
  const t = useTranslations('login');
  const tg = useTranslations('google');
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const form = useForm({ email: '', password: '' });
  const [resuming, setResuming] = useState(tryResume);

  // La cookie de refresh solo viaja a /api/v1/auth, así que el proxy no la ve en /app.
  // Si el access token caducó, un refresh silencioso evita pedir la contraseña otra vez.
  useEffect(() => {
    if (!tryResume) return;
    let active = true;
    authApi
      .refresh()
      .then(() => {
        if (active) router.replace(next);
      })
      .catch(() => {
        if (active) setResuming(false);
      });
    return () => {
      active = false;
    };
  }, [tryResume, next, router]);

  const busy = resuming || form.submitting;

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // Un segundo envío (Enter repetido, doble clic) mientras el primero sigue en curso se ignora.
    if (busy) return;
    const result = form.validate(loginRequestSchema, event.currentTarget);
    if (!result.ok) return;
    void form.run(async () => {
      await authApi.login(result.data);
      router.replace(next);
    });
  };

  return (
    <form noValidate onSubmit={onSubmit} aria-labelledby="login-title" className="space-y-6">
      <h2 id="login-title" className="font-condensed text-2xl font-semibold">
        {t('title')}
      </h2>

      {expired && !form.apiError ? <Notice tone="warn">{t('expired')}</Notice> : null}
      {googleError && !form.apiError ? (
        <Notice tone={googleError === 'google_cancelled' ? 'warn' : 'fail'}>
          {tg(`errors.${googleError}`)}
        </Notice>
      ) : null}

      <GoogleSignIn intent="login" returnTo={next} />
      {form.apiError ? (
        <Notice id={form.noticeId} tone="fail">
          {apiErrorText(form.apiError)}
        </Notice>
      ) : null}

      <div className="space-y-4">
        <TextField
          {...form.field('email')}
          id="login-email"
          label={t('email')}
          type="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
          disabled={resuming}
        />
        <PasswordField
          {...form.field('password')}
          id="login-password"
          label={t('password')}
          autoComplete="current-password"
          required
          maxLength={128}
          disabled={resuming}
        />
      </div>

      <Button type="submit" size="lg" className="w-full" loading={busy}>
        {resuming ? t('resuming') : form.submitting ? t('submitting') : t('submit')}
      </Button>

      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-sm text-text-2">
        <span>{t('noAccount')}</span>
        <Link
          href="/register"
          className="font-mono text-xs uppercase tracking-[0.12em] text-amber-text underline-offset-4 hover:underline"
        >
          {t('toRegister')} →
        </Link>
      </p>
    </form>
  );
}
