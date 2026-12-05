'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';
import { candidateTokenRequestSchema, sanitizeCandidateReturnTo } from '@hiremind/shared';
import { Button, Icon, Notice, SignalLock, Skeleton } from '@hiremind/ui';
import { candidateAccountApi } from '@/lib/api/candidate-account';
import { isApiError } from '@/lib/api/errors';
import { setCandidateSession } from '@/lib/candidate/session';
import { CANDIDATE_SIGN_IN_PATH } from '@/lib/candidate/paths';
import { useHashToken } from '@/lib/careers/hash-token';

/** Token del link mágico (va en el fragmento #, nunca llega a servidores ni logs). */
export function parseCandidateHashToken(hash: string): string | null {
  const raw = hash.startsWith('#') ? hash.slice(1) : hash;
  const parsed = candidateTokenRequestSchema.shape.token.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

type Phase = 'ready' | 'working' | 'invalid' | 'failed';

/**
 * Canje del link mágico. No se canjea solo al abrir la página: los escáneres de correo abren
 * links y gastarían el único uso. Pide un clic, guarda la sesión y vuelve a donde estaba.
 */
export function CandidateVerify() {
  const t = useTranslations('candidateAccount.verify');
  const token = useHashToken(parseCandidateHashToken);
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>('ready');
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (phase === 'invalid' || phase === 'failed') heading.current?.focus();
  }, [phase]);

  if (token === undefined) {
    return (
      <div className="space-y-4" aria-busy>
        <Skeleton className="h-10 w-2/3" />
        <Skeleton className="h-5 w-full" />
      </div>
    );
  }

  const run = async () => {
    if (!token) return;
    setPhase('working');
    try {
      const verified = await candidateAccountApi.verifyMagicLink(token);
      setCandidateSession({ account: verified.account });
      router.replace(sanitizeCandidateReturnTo(verified.returnTo) ?? '/candidate/profile');
    } catch (error) {
      setPhase(isApiError(error) && error.status === 400 ? 'invalid' : 'failed');
    }
  };

  if (token === null || phase === 'invalid') {
    return (
      <div className="space-y-5">
        <span className="inline-flex size-12 items-center justify-center border border-fail/60 text-fail">
          <Icon name="warning" size={22} />
        </span>
        <h1
          ref={heading}
          tabIndex={-1}
          className="font-condensed text-4xl font-semibold focus:outline-none"
        >
          {t('invalidTitle')}
        </h1>
        <p className="max-w-[52ch] text-text-2">{t('invalidBody')}</p>
        <Link
          href={CANDIDATE_SIGN_IN_PATH}
          className="inline-flex h-10 items-center gap-2 border border-candidate/60 px-4 text-sm text-candidate hover:bg-candidate/10"
        >
          <Icon name="send" />
          {t('retry')}
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <SignalLock tone="candidate" />
      <h1
        ref={heading}
        tabIndex={-1}
        className="font-condensed text-4xl font-semibold focus:outline-none sm:text-5xl"
      >
        {t('title')}
      </h1>
      <p className="max-w-[52ch] text-lg text-text-2">{t('body')}</p>
      {phase === 'failed' ? (
        <Notice tone="fail" role="alert">
          {t('failed')}
        </Notice>
      ) : null}
      <Button size="lg" loading={phase === 'working'} onClick={() => void run()}>
        <Icon name="userCheck" />
        {phase === 'working' ? t('working') : t('action')}
      </Button>
    </div>
  );
}
