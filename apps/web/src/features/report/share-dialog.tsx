'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useState } from 'react';
import {
  REPORT_SHARE_DEFAULT_TTL_DAYS,
  REPORT_SHARE_TTL_DAYS,
  type ReportShare,
  type ReportShareTtl,
} from '@hiremind/shared';
import {
  Button,
  Checkbox,
  CopyBlock,
  Modal,
  Notice,
  SegmentedControl,
  Skeleton,
  Tag,
} from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { useDateFormat } from '@/features/shell/format';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';
import { reportShareApi, shareUrl } from '@/lib/api/report-share';

type ShareApi = Pick<typeof reportShareApi, 'create' | 'list' | 'revoke'>;

type ListState =
  | { status: 'loading' }
  | { status: 'ready'; items: ReportShare[] }
  | { status: 'error'; code: ApiErrorCode };

type TtlValue = `${ReportShareTtl}`;
const TTL_VALUES = REPORT_SHARE_TTL_DAYS.map((d) => `${d}` as TtlValue);
const toTtl = (value: TtlValue): ReportShareTtl =>
  REPORT_SHARE_TTL_DAYS.find((d) => `${d}` === value) ?? REPORT_SHARE_DEFAULT_TTL_DAYS;

/**
 * Compartir el informe con alguien sin cuenta: crea un enlace de solo lectura que vence (1, 7 o
 * 30 días), lo muestra UNA vez para copiarlo (la base solo guarda su hash), lista los enlaces
 * con su vencimiento y visitas, y permite revocarlos con confirmación en línea. Mostrar la
 * decisión de contratación es opcional por enlace (desmarcado por defecto).
 */
export function ShareDialog({
  open,
  onClose,
  orgId,
  interviewId,
  api = reportShareApi,
}: {
  open: boolean;
  onClose: () => void;
  orgId: string;
  interviewId: string;
  /** Inyectable para pruebas. */
  api?: ShareApi;
}) {
  const t = useTranslations('share');
  const apiErrorText = useApiErrorText();
  const dates = useDateFormat();
  const titleId = useId();
  const [ttl, setTtl] = useState<TtlValue>(`${REPORT_SHARE_DEFAULT_TTL_DAYS}`);
  const [includeDecision, setIncludeDecision] = useState(false);
  const [list, setList] = useState<ListState>({ status: 'loading' });
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<ApiErrorCode | null>(null);
  const [created, setCreated] = useState<{ url: string; expiresAt: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokeError, setRevokeError] = useState<ApiErrorCode | null>(null);

  /** Recarga la lista tras revocar (el estado de cada enlace lo deriva la API). */
  const reloadList = async () => {
    try {
      const res = await api.list(orgId, interviewId);
      setList({ status: 'ready', items: res.items });
    } catch (error) {
      setList({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
    }
  };

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    api
      .list(orgId, interviewId, controller.signal)
      .then((res) => {
        setList({ status: 'ready', items: res.items });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        setList({ status: 'error', code: isApiError(error) ? error.code : 'internal' });
      });
    return () => {
      controller.abort();
    };
  }, [open, api, orgId, interviewId]);

  // Al cerrar se olvida el enlace recién creado: el token no queda en memoria más de lo necesario.
  const close = () => {
    setCreated(null);
    setCreateError(null);
    setConfirming(null);
    setRevokeError(null);
    setIncludeDecision(false);
    onClose();
  };

  const create = async () => {
    setCreating(true);
    setCreateError(null);
    try {
      const share = await api.create(orgId, interviewId, toTtl(ttl), { includeDecision });
      setCreated({
        url: shareUrl(window.location.origin, share.token),
        expiresAt: share.expiresAt,
      });
      // El token no entra en la lista: solo la fila sin secreto.
      const row: ReportShare = {
        id: share.id,
        status: share.status,
        createdAt: share.createdAt,
        expiresAt: share.expiresAt,
        revokedAt: share.revokedAt,
        lastViewedAt: share.lastViewedAt,
        viewCount: share.viewCount,
        includeDecision: share.includeDecision,
      };
      setList((l) => (l.status === 'ready' ? { status: 'ready', items: [row, ...l.items] } : l));
    } catch (error) {
      setCreateError(isApiError(error) ? error.code : 'internal');
    } finally {
      setCreating(false);
    }
  };

  const revoke = async (shareId: string) => {
    setRevoking(shareId);
    setRevokeError(null);
    try {
      await api.revoke(orgId, interviewId, shareId);
      setConfirming(null);
      await reloadList();
    } catch (error) {
      setRevokeError(isApiError(error) ? error.code : 'internal');
    } finally {
      setRevoking(null);
    }
  };

  const createErrorText =
    createError === null
      ? null
      : createError === 'rate_limited'
        ? t('errors.rateLimited')
        : createError === 'conflict'
          ? t('errors.conflict')
          : apiErrorText(createError);

  const items = list.status === 'ready' ? list.items : [];
  const active = items.filter((s) => s.status === 'active');
  const past = items.filter((s) => s.status !== 'active');

  return (
    <Modal open={open} onClose={close} labelledBy={titleId} className="max-w-2xl">
      <div className="space-y-1 border-b border-border px-6 py-4">
        <p className="label-mono text-amber-text">{t('eyebrow')}</p>
        <h2 id={titleId} className="font-condensed text-2xl font-semibold">
          {t('title')}
        </h2>
        <p className="max-w-prose text-sm text-text-2">{t('lead')}</p>
      </div>

      <div className="max-h-[70vh] space-y-6 overflow-y-auto px-6 py-5">
        <div className="flex flex-wrap items-end gap-3">
          <SegmentedControl
            name="share-ttl"
            legend={t('ttl.legend')}
            size="sm"
            options={TTL_VALUES.map((v) => ({
              value: v,
              label: t('ttl.days', { days: Number(v) }),
            }))}
            value={ttl}
            onChange={setTtl}
            disabled={creating}
          />
          <Button size="sm" onClick={() => void create()} loading={creating} disabled={creating}>
            {t('create')}
          </Button>
        </div>
        <Checkbox
          id={`${titleId}-decision`}
          label={t('includeDecision.label')}
          detail={t('includeDecision.detail')}
          checked={includeDecision}
          disabled={creating}
          onChange={(event) => {
            setIncludeDecision(event.target.checked);
          }}
        />

        {createErrorText ? <Notice tone="fail">{createErrorText}</Notice> : null}

        {created ? (
          <div className="space-y-2">
            <p role="status" className="sr-only">
              {t('created.announce')}
            </p>
            <CopyBlock
              title={t('created.title', { date: dates.dateTime(created.expiresAt) })}
              label={t('created.label')}
              code={created.url}
              copyLabel={t('created.copy')}
              copiedLabel={t('created.copied')}
              failedLabel={t('created.failed')}
            />
            <p className="text-xs leading-5 text-text-2">{t('created.once')}</p>
          </div>
        ) : null}

        <section aria-labelledby="share-active" className="space-y-2">
          <h3 id="share-active" className="label-mono flex items-center gap-2 text-text-3">
            {t('active.title')}
            <span className="tabular-nums">{active.length}</span>
          </h3>
          {list.status === 'loading' ? (
            <div aria-busy="true" className="space-y-2">
              <span className="sr-only" role="status">
                {t('loading')}
              </span>
              <Skeleton className="h-12" />
              <Skeleton className="h-12" />
            </div>
          ) : list.status === 'error' ? (
            <Notice tone="fail">{apiErrorText(list.code)}</Notice>
          ) : active.length === 0 ? (
            <p className="border border-dashed border-border px-4 py-4 text-sm text-text-3">
              {t('active.empty')}
            </p>
          ) : (
            <ul className="divide-y divide-border border border-border bg-panel">
              {active.map((share) => (
                <li
                  key={share.id}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3"
                >
                  <div className="min-w-0 flex-1 space-y-0.5 text-sm">
                    <p className="flex flex-wrap items-center gap-2">
                      {t('active.expires', { date: dates.dateTime(share.expiresAt) })}
                      {share.includeDecision ? (
                        <Tag tone="neutral">{t('includeDecision.tag')}</Tag>
                      ) : null}
                    </p>
                    <p className="font-mono text-xs text-text-3">
                      {t('active.created', { date: dates.dateTime(share.createdAt) })}
                      {' · '}
                      {share.lastViewedAt
                        ? t('active.views', {
                            count: share.viewCount,
                            date: dates.dateTime(share.lastViewedAt),
                          })
                        : t('active.noViews')}
                    </p>
                  </div>
                  {confirming === share.id ? (
                    <div
                      role="group"
                      aria-label={t('revoke.confirmLabel')}
                      className="flex flex-wrap items-center gap-2"
                    >
                      <span className="text-xs text-text-2">{t('revoke.confirm')}</span>
                      <Button
                        variant="danger"
                        size="sm"
                        onClick={() => void revoke(share.id)}
                        loading={revoking === share.id}
                        disabled={revoking !== null}
                      >
                        {t('revoke.yes')}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setConfirming(null);
                        }}
                        disabled={revoking !== null}
                      >
                        {t('revoke.no')}
                      </Button>
                    </div>
                  ) : (
                    <Button
                      variant="outline"
                      size="sm"
                      onClick={() => {
                        setConfirming(share.id);
                        setRevokeError(null);
                      }}
                    >
                      {t('revoke.action')}
                    </Button>
                  )}
                </li>
              ))}
            </ul>
          )}
          {revokeError ? <Notice tone="fail">{apiErrorText(revokeError)}</Notice> : null}
        </section>

        {past.length > 0 ? (
          <details className="group border border-border">
            <summary className="label-mono cursor-pointer px-4 py-2.5 text-text-2 hover:text-foreground">
              {t('past.title', { count: past.length })}
            </summary>
            <ul className="divide-y divide-border border-t border-border">
              {past.map((share) => (
                <li
                  key={share.id}
                  className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-xs"
                >
                  <Tag tone={share.status === 'revoked' ? 'fail' : 'neutral'}>
                    {t(`past.${share.status === 'revoked' ? 'revoked' : 'expired'}`)}
                  </Tag>
                  <span className="font-mono text-text-3">
                    {t('active.created', { date: dates.dateTime(share.createdAt) })}
                    {' · '}
                    {t('past.viewCount', { count: share.viewCount })}
                  </span>
                </li>
              ))}
            </ul>
          </details>
        ) : null}
      </div>

      <div className="flex justify-end border-t border-border px-6 py-3">
        <Button variant="ghost" size="sm" onClick={close}>
          {t('close')}
        </Button>
      </div>
    </Modal>
  );
}
