'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useState, type FormEvent, type ReactNode } from 'react';
import {
  emailSchema,
  localeSchema,
  personNameSchema,
  platformCreateOrgRequestSchema,
  platformInviteRequestSchema,
  platformOrgNameSchema,
  roleSchema,
  PLATFORM_PAGE_SIZE_MAX,
  type Locale,
  type PlatformOrgDetail,
  type Role,
} from '@hiremind/shared';
import { Button, Modal, Notice, SelectField, TextField } from '@hiremind/ui';
import { useApiErrorText } from '@/features/auth/use-form';
import { adminApi } from '@/lib/api/admin';
import { isApiError, type ApiErrorCode } from '@/lib/api/errors';

/** Marco común: título, texto, campos, error de la API y botones. */
function InviteFrame({
  open,
  busy,
  title,
  body,
  submit,
  error,
  onClose,
  onSubmit,
  children,
}: {
  open: boolean;
  busy: boolean;
  title: string;
  body: string;
  submit: string;
  error: string | null;
  onClose: () => void;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  children: ReactNode;
}) {
  const tc = useTranslations('admin.invite');
  const titleId = useId();
  const bodyId = useId();
  return (
    <Modal open={open} onClose={onClose} labelledBy={titleId} describedBy={bodyId} className="p-6">
      <form onSubmit={onSubmit} noValidate className="space-y-5">
        <div className="space-y-2">
          <h2 id={titleId} className="break-words font-condensed text-2xl font-semibold">
            {title}
          </h2>
          <p id={bodyId} className="text-sm text-text-2">
            {body}
          </p>
        </div>
        {children}
        {error ? <Notice tone="fail">{error}</Notice> : null}
        <div className="flex flex-wrap justify-end gap-3">
          <Button variant="ghost" onClick={onClose} disabled={busy}>
            {tc('cancel')}
          </Button>
          <Button type="submit" loading={busy}>
            {submit}
          </Button>
        </div>
      </form>
    </Modal>
  );
}

/** Campos de la persona invitada (nombre, correo, idioma del correo). */
function PersonFields({
  prefix,
  name,
  email,
  locale,
  showErrors,
  onChange,
}: {
  prefix: string;
  name: string;
  email: string;
  locale: Locale;
  showErrors: boolean;
  onChange: (patch: { name?: string; email?: string; locale?: Locale }) => void;
}) {
  const t = useTranslations('admin.invite');
  return (
    <>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <TextField
          id={`${prefix}-name`}
          label={t('name')}
          autoComplete="off"
          maxLength={100}
          value={name}
          error={
            showErrors && !personNameSchema.safeParse(name).success ? t('nameError') : undefined
          }
          onChange={(event) => {
            onChange({ name: event.target.value });
          }}
        />
        <TextField
          id={`${prefix}-email`}
          type="email"
          label={t('email')}
          autoComplete="off"
          spellCheck={false}
          maxLength={254}
          value={email}
          error={showErrors && !emailSchema.safeParse(email).success ? t('emailError') : undefined}
          onChange={(event) => {
            onChange({ email: event.target.value });
          }}
        />
      </div>
      <SelectField
        id={`${prefix}-locale`}
        label={t('locale')}
        hint={t('localeHint')}
        value={locale}
        onChange={(event) => {
          const parsed = localeSchema.safeParse(event.target.value);
          if (parsed.success) onChange({ locale: parsed.data });
        }}
      >
        <option value="es">{t('locales.es')}</option>
        <option value="en">{t('locales.en')}</option>
      </SelectField>
    </>
  );
}

function useSubmitState() {
  const apiErrorText = useApiErrorText();
  const [busy, setBusy] = useState(false);
  const [showErrors, setShowErrors] = useState(false);
  const [code, setCode] = useState<ApiErrorCode | null>(null);
  return {
    busy,
    showErrors,
    code,
    errorText: (conflict: string) =>
      code === null ? null : code === 'conflict' ? conflict : apiErrorText(code),
    reset: () => {
      setBusy(false);
      setShowErrors(false);
      setCode(null);
    },
    run: (call: () => Promise<void>) => {
      setBusy(true);
      setCode(null);
      call()
        .then(() => {
          setBusy(false);
        })
        .catch((err: unknown) => {
          setBusy(false);
          setCode(isApiError(err) ? err.code : 'internal');
        });
    },
    setShowErrors,
  };
}

/**
 * Nueva empresa: nombre + la persona que será OWNER. La API crea la empresa y le manda la
 * invitación de siempre; la persona crea su acceso al aceptar (contraseña o Google).
 */
export function CreateOrgDialog({
  open,
  onClose,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  onDone: (detail: PlatformOrgDetail) => void;
}) {
  const t = useTranslations('admin.invite.createOrg');
  const ti = useTranslations('admin.invite');
  const state = useSubmitState();
  const [organizationName, setOrganizationName] = useState('');
  const [person, setPerson] = useState({ name: '', email: '', locale: 'es' as Locale });

  const close = () => {
    if (state.busy) return;
    setOrganizationName('');
    setPerson({ name: '', email: '', locale: 'es' });
    state.reset();
    onClose();
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    state.setShowErrors(true);
    const parsed = platformCreateOrgRequestSchema.safeParse({ organizationName, owner: person });
    if (!parsed.success) return;
    state.run(async () => {
      const detail = await adminApi.createOrg(parsed.data);
      setOrganizationName('');
      setPerson({ name: '', email: '', locale: 'es' });
      state.reset();
      onDone(detail);
    });
  };

  return (
    <InviteFrame
      open={open}
      busy={state.busy}
      title={t('title')}
      body={t('body')}
      submit={t('submit')}
      error={state.errorText(t('conflict'))}
      onClose={close}
      onSubmit={onSubmit}
    >
      <TextField
        id="admin-create-org-name"
        label={t('organizationName')}
        autoComplete="off"
        maxLength={100}
        value={organizationName}
        error={
          state.showErrors && !platformOrgNameSchema.safeParse(organizationName).success
            ? t('organizationNameError')
            : undefined
        }
        onChange={(event) => {
          setOrganizationName(event.target.value);
        }}
      />
      <fieldset className="space-y-4 border-t border-border pt-4">
        <legend className="label-mono pr-2 text-text-3">{ti('ownerLegend')}</legend>
        <PersonFields
          prefix="admin-create-org-owner"
          {...person}
          showErrors={state.showErrors}
          onChange={(patch) => {
            setPerson((current) => ({ ...current, ...patch }));
          }}
        />
      </fieldset>
    </InviteFrame>
  );
}

type OrgOption = { id: string; name: string };

/**
 * Empresas a las que se puede invitar (activas y no demo), por nombre. Solo se piden al abrir el
 * diálogo sin empresa fija (desde Personas).
 */
function useInvitableOrgs(enabled: boolean) {
  const [orgs, setOrgs] = useState<{ items: OrgOption[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    adminApi
      .listOrgs(
        { status: 'ACTIVE', sort: 'name', order: 'asc', pageSize: PLATFORM_PAGE_SIZE_MAX },
        controller.signal,
      )
      .then((list) => {
        setFailed(false);
        setOrgs({
          items: list.items.map((o) => ({ id: o.id, name: o.name })),
          more: list.total > list.items.length,
        });
      })
      .catch(() => {
        if (!controller.signal.aborted) setFailed(true);
      });
    return () => {
      controller.abort();
    };
  }, [enabled]);
  return { orgs, failed };
}

/**
 * Invitar a una persona a una empresa existente (OWNER o RECRUITER). Con `org` la empresa viene
 * fija (detalle de empresa); con null se elige en el propio diálogo (Personas).
 */
export function InvitePersonDialog({
  open,
  org,
  onClose,
  onDone,
}: {
  open: boolean;
  org: OrgOption | null;
  onClose: () => void;
  /** `email` = correo invitado (la lista de pendientes no garantiza orden). */
  onDone: (detail: PlatformOrgDetail, email: string) => void;
}) {
  const t = useTranslations('admin.invite.person');
  const tr = useTranslations('roles');
  const state = useSubmitState();
  const [person, setPerson] = useState({ name: '', email: '', locale: 'es' as Locale });
  const [role, setRole] = useState<Role>('RECRUITER');
  const [pickedOrg, setPickedOrg] = useState('');
  const { orgs, failed } = useInvitableOrgs(open && org === null);
  const target = org ?? orgs?.items.find((o) => o.id === pickedOrg) ?? null;

  const close = () => {
    if (state.busy) return;
    setPerson({ name: '', email: '', locale: 'es' });
    setRole('RECRUITER');
    setPickedOrg('');
    state.reset();
    onClose();
  };

  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    state.setShowErrors(true);
    if (target === null) return;
    // El nombre es obligatorio en el formulario (la API lo acepta opcional solo para reenviar).
    if (!personNameSchema.safeParse(person.name).success) return;
    const parsed = platformInviteRequestSchema.safeParse({ ...person, role });
    if (!parsed.success) return;
    state.run(async () => {
      const detail = await adminApi.invite(target.id, parsed.data);
      setPerson({ name: '', email: '', locale: 'es' });
      setPickedOrg('');
      state.reset();
      onDone(detail, parsed.data.email);
    });
  };

  return (
    <InviteFrame
      open={open}
      busy={state.busy}
      title={org ? t('title', { name: org.name }) : t('titleAny')}
      body={t('body')}
      submit={t('submit')}
      error={state.errorText(t('conflict'))}
      onClose={close}
      onSubmit={onSubmit}
    >
      {org === null ? (
        <div className="space-y-1.5">
          <SelectField
            id="admin-invite-person-org"
            label={t('org')}
            value={pickedOrg}
            required
            disabled={orgs === null}
            error={state.showErrors && target === null ? t('orgRequired') : undefined}
            onChange={(event) => {
              setPickedOrg(event.target.value);
            }}
          >
            <option value="">{orgs === null ? t('orgLoading') : t('orgPlaceholder')}</option>
            {orgs?.items.map((o) => (
              <option key={o.id} value={o.id}>
                {o.name}
              </option>
            ))}
          </SelectField>
          {failed ? <Notice tone="fail">{t('orgFailed')}</Notice> : null}
          {orgs?.more ? <p className="text-xs text-text-3">{t('orgMore')}</p> : null}
        </div>
      ) : null}
      <PersonFields
        prefix="admin-invite-person"
        {...person}
        showErrors={state.showErrors}
        onChange={(patch) => {
          setPerson((current) => ({ ...current, ...patch }));
        }}
      />
      <SelectField
        id="admin-invite-person-role"
        label={t('role')}
        value={role}
        onChange={(event) => {
          const parsed = roleSchema.safeParse(event.target.value);
          if (parsed.success) setRole(parsed.data);
        }}
      >
        <option value="OWNER">{tr('OWNER')}</option>
        <option value="RECRUITER">{tr('RECRUITER')}</option>
      </SelectField>
    </InviteFrame>
  );
}
