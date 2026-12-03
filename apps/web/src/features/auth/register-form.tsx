'use client';

import Link from 'next/link';
import { useLocale, useTranslations } from 'next-intl';
import { useRouter } from 'next/navigation';
import type { FormEvent } from 'react';
import { registerRequestSchema } from '@hiremind/shared';
import { Button, Notice, TextField } from '@hiremind/ui';
import { authApi } from '@/lib/api/auth';
import { DEFAULT_AFTER_LOGIN } from '@/lib/auth/redirect';
import { GoogleSignIn } from './google-sign-in';
import { PasswordField } from './password-field';
import { useApiErrorText, useForm } from './use-form';

export function RegisterForm() {
  const t = useTranslations('register');
  const locale = useLocale();
  const apiErrorText = useApiErrorText();
  const router = useRouter();
  const form = useForm({ organizationName: '', name: '', email: '', password: '' });

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    // El idioma de la cuenta es el que está usando la interfaz.
    const result = form.validate(registerRequestSchema, event.currentTarget, { locale });
    if (!result.ok) return;
    void form.run(async () => {
      await authApi.register(result.data);
      router.replace(DEFAULT_AFTER_LOGIN);
    });
  };

  return (
    <form noValidate onSubmit={onSubmit} aria-labelledby="register-title" className="space-y-6">
      <h2 id="register-title" className="font-condensed text-2xl font-semibold">
        {t('title')}
      </h2>

      {form.apiError ? (
        <Notice id={form.noticeId} tone="fail">
          {apiErrorText(form.apiError)}
        </Notice>
      ) : null}

      <GoogleSignIn intent="register" />

      <div className="space-y-4">
        <TextField
          {...form.field('organizationName')}
          id="register-org"
          label={t('organizationName')}
          hint={t('organizationHint')}
          autoComplete="organization"
          required
          maxLength={100}
        />
        <TextField
          {...form.field('name')}
          id="register-name"
          label={t('name')}
          autoComplete="name"
          required
          maxLength={100}
        />
        <TextField
          {...form.field('email')}
          id="register-email"
          label={t('email')}
          type="email"
          autoComplete="email"
          inputMode="email"
          autoCapitalize="none"
          spellCheck={false}
          required
          maxLength={254}
        />
        <PasswordField
          {...form.field('password')}
          id="register-password"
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

      <p className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-4 text-sm text-text-2">
        <span>{t('hasAccount')}</span>
        <Link
          href="/login"
          className="font-mono text-xs uppercase tracking-[0.12em] text-amber-text underline-offset-4 hover:underline"
        >
          {t('toLogin')} →
        </Link>
      </p>
    </form>
  );
}
