'use client';

import { AnimatePresence, motion, useReducedMotion } from 'motion/react';
import { useFormatter, useTranslations } from 'next-intl';
import { useState, type FormEvent } from 'react';
import {
  createInvitationRequestSchema,
  type InvitationResponse,
  type Role,
} from '@hiremind/shared';
import { Button, Notice, SegmentedControl, TextField } from '@hiremind/ui';
import { useApiErrorText, useForm } from '@/features/auth/use-form';
import { authApi } from '@/lib/api/auth';

/** Formulario OWNER: invita a una persona a la organización (POST /orgs/:orgId/invitations). */
export function InviteMemberForm({ orgId }: { orgId: string }) {
  const t = useTranslations('app.invite');
  const tr = useTranslations('roles');
  const format = useFormatter();
  const apiErrorText = useApiErrorText();
  const reduce = useReducedMotion() ?? false;
  const form = useForm({ email: '' });
  const [role, setRole] = useState<Role>('RECRUITER');
  const [sent, setSent] = useState<InvitationResponse | null>(null);

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setSent(null);
    const result = form.validate(createInvitationRequestSchema, event.currentTarget, { role });
    if (!result.ok) return;
    void form.run(async () => {
      const invitation = await authApi.createInvitation(orgId, result.data);
      setSent(invitation);
      form.reset('email');
      form.setSubmitting(false);
    });
  };

  return (
    <form
      noValidate
      onSubmit={onSubmit}
      aria-labelledby="invite-member-title"
      className="space-y-5"
    >
      <div className="space-y-1">
        <h2 id="invite-member-title" className="font-condensed text-2xl font-semibold">
          {t('title')}
        </h2>
        <p className="text-sm text-text-2">{t('lede')}</p>
      </div>

      <TextField
        {...form.field('email')}
        id="invite-member-email"
        label={t('email')}
        type="email"
        autoComplete="off"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        maxLength={254}
      />

      <SegmentedControl
        name="invite-role"
        legend={t('role')}
        value={role}
        onChange={setRole}
        options={[
          { value: 'RECRUITER', label: tr('RECRUITER'), detail: tr('recruiterDetail') },
          { value: 'OWNER', label: tr('OWNER'), detail: tr('ownerDetail') },
        ]}
      />

      <Button type="submit" loading={form.submitting}>
        {form.submitting ? t('submitting') : t('submit')}
      </Button>

      <div aria-live="polite">
        <AnimatePresence initial={false} mode="popLayout">
          {form.apiError ? (
            <motion.div
              key="error"
              initial={reduce ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0 }}
            >
              <Notice id={form.noticeId} tone="fail">
                {apiErrorText(form.apiError)}
              </Notice>
            </motion.div>
          ) : sent ? (
            <motion.div
              key={sent.id}
              initial={reduce ? false : { opacity: 0, y: -4 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0 }}
            >
              <Notice tone="pass">
                {t('sent', {
                  email: sent.email,
                  role: tr(sent.role),
                  expiresAt: `${format.dateTime(new Date(sent.expiresAt), {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })} UTC`,
                })}
                {sent.devOnlyToken ? (
                  <span className="mt-2 block break-all font-mono text-xs">
                    {t('devLink')}{' '}
                    <a href={`/invite/${sent.devOnlyToken}`}>/invite/{sent.devOnlyToken}</a>
                  </span>
                ) : null}
              </Notice>
            </motion.div>
          ) : null}
        </AnimatePresence>
      </div>
    </form>
  );
}
