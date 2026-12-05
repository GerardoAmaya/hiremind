'use client';

import { useTranslations } from 'next-intl';
import { useEffect, useId, useRef, useState, type MouseEvent, type RefObject } from 'react';
import { BrandMark, buttonVariants, cn, Icon, LevelTicks, type IconName } from '@hiremind/ui';
import {
  aboveLineMargin,
  BAR_PANEL_MARGIN,
  barVisible,
  goToPanel,
  heroPassed,
  panelNear,
  RAIL_GAP,
  railVisible,
} from '@/lib/careers/apply-rail';
import { useCandidateSession } from '@/lib/candidate/session';

export interface ApplyRailFact {
  readonly key: string;
  readonly icon: IconName;
  /** Nombre del dato para lectores de pantalla (Modalidad, Ubicación, Salario). */
  readonly label: string;
  readonly value: string;
  /** Cifras (salario) en mono con números tabulares. */
  readonly mono?: boolean;
}

export interface ApplyRailProps {
  /** id del contenedor del panel de aplicación (destino del salto y del foco). */
  readonly panelId: string;
  /** id del encabezado de la ficha: la barra móvil aparece cuando queda arriba. */
  readonly heroId: string;
  readonly title: string;
  readonly orgName: string;
  readonly logoSrc: string | null;
  readonly facts: readonly ApplyRailFact[];
  readonly level: { readonly step: number; readonly text: string; readonly label: string };
  /** Pista de sesión de candidato del servidor: con sesión, "Aplicar con mi perfil". */
  readonly accountHint?: boolean;
}

/**
 * Atajo para aplicar en la columna derecha (escritorio) y como barra inferior (móvil). El panel
 * completo no se toca: cuando sus campos ya subieron y el hueco de debajo queda a la vista, aparece
 * ahí una tarjeta compacta (sticky si la descripción sigue) con el puesto, los datos clave y un
 * botón que vuelve al formulario y enfoca su primer campo. Vive dentro del aside, así que nunca
 * baja más allá de la cuadrícula ni pisa el pie. En móvil, la barra aparece tras pasar el
 * encabezado y se esconde antes de que asome el panel. Cerrados quedan ocultos e inertes (fuera
 * del orden de tabulación y de los lectores de pantalla). Solo IntersectionObserver: nada de
 * escuchar el scroll.
 */
export function ApplyRail({
  panelId,
  heroId,
  title,
  orgName,
  logoSrc,
  facts,
  level,
  accountHint = false,
}: ApplyRailProps) {
  const t = useTranslations('careers.rail');
  const session = useCandidateSession(accountHint);
  const hintId = useId();
  const areaRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLSpanElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const { rail, bar } = useRailVisibility({ panelId, heroId, areaRef, sentinelRef, cardRef });
  const label = session.status === 'signed-in' ? t('applyWithProfile') : t('apply');

  const onJump = (event: MouseEvent<HTMLAnchorElement>) => {
    const panel = document.getElementById(panelId);
    if (panel === null) return;
    event.preventDefault();
    const reduced =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    goToPanel(panel, reduced);
  };

  return (
    <>
      <p id={hintId} className="sr-only">
        {t('hint')}
      </p>
      <div className="relative hidden flex-1 lg:block">
        {/* Capa absoluta: el riel no suma alto al aside (la fila la marca la columna izquierda).
            overflow-clip (no hidden) recorta sin crear un contenedor de scroll, así sticky sigue
            funcionando; el padding deja ver el anillo de foco. */}
        <div ref={areaRef} className="absolute -inset-x-3 inset-y-0 overflow-clip px-3 pb-3">
          <span ref={sentinelRef} aria-hidden className="block h-px" />
          <div
            ref={cardRef}
            role="group"
            aria-label={t('label')}
            data-state={rail ? 'open' : 'closed'}
            inert={!rail}
            className="hm-apply-rail sticky top-6 mt-4 border border-candidate/45 bg-panel"
          >
            <span
              aria-hidden
              className="hm-apply-rail-edge absolute inset-x-0 top-0 h-0.5 bg-candidate"
            />
            <div className="space-y-4 p-5">
              <div className="flex items-center gap-3">
                <BrandMark name={orgName} src={logoSrc} size="sm" decorative />
                <div className="min-w-0">
                  <p className="truncate text-xs text-text-3">{orgName}</p>
                  <p className="line-clamp-2 text-balance font-condensed text-lg font-medium leading-tight">
                    {title}
                  </p>
                </div>
              </div>
              <dl className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-sm text-text-2">
                <div className="flex items-center">
                  <dt className="sr-only">{level.label}</dt>
                  <dd>
                    <LevelTicks level={level.step} text={level.text} />
                  </dd>
                </div>
                {facts.map((fact) => (
                  <div
                    key={fact.key}
                    className={cn('flex min-w-0 items-center', fact.mono === true && 'basis-full')}
                  >
                    <dt className="sr-only">{fact.label}</dt>
                    <dd className="flex min-w-0 items-center gap-1.5">
                      <Icon name={fact.icon} size={14} className="text-text-3" />
                      <span
                        className={cn(
                          'truncate',
                          fact.mono === true && 'font-mono tabular-nums text-foreground',
                        )}
                      >
                        {fact.value}
                      </span>
                    </dd>
                  </div>
                ))}
              </dl>
              <a
                href={`#${panelId}`}
                onClick={onJump}
                aria-describedby={hintId}
                className={cn(
                  // Cian (candidato) y en contorno: lleva al formulario; "Enviar" sigue siendo la
                  // única acción ámbar, aunque las dos se vean a la vez.
                  buttonVariants({ variant: 'outline', size: 'md' }),
                  'hm-nudge w-full border-candidate/60 text-candidate hover:border-candidate hover:bg-candidate/10 hover:text-candidate',
                  '[--hm-nudge-x:0px] [--hm-nudge-y:-2px]',
                )}
              >
                <Icon name="arrowUp" />
                {label}
              </a>
            </div>
          </div>
        </div>
      </div>

      <div
        role="group"
        aria-label={t('label')}
        data-state={bar ? 'open' : 'closed'}
        inert={!bar}
        className="hm-apply-bar fixed inset-x-0 bottom-0 z-30 border-t border-candidate/45 bg-panel shadow-hm-pop lg:hidden"
      >
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-8">
          <div className="min-w-0 flex-1">
            <p className="truncate font-condensed text-base font-medium leading-tight">{title}</p>
            <p className="truncate text-xs text-text-3">{orgName}</p>
          </div>
          <a
            href={`#${panelId}`}
            onClick={onJump}
            aria-describedby={hintId}
            className={cn(
              buttonVariants({ size: 'md' }),
              'hm-nudge shrink-0 [--hm-nudge-x:0px] [--hm-nudge-y:2px]',
            )}
          >
            {label}
            <Icon name="arrowDown" />
          </a>
        </div>
      </div>
    </>
  );
}

/** Escritorio (lg) o no; cambia solo al cruzar el punto de quiebre (evento de matchMedia). */
function useWideLayout(): boolean {
  const [wide, setWide] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const query = window.matchMedia('(min-width: 64rem)');
    const sync = () => {
      setWide(query.matches);
    };
    sync();
    query.addEventListener('change', sync);
    return () => {
      query.removeEventListener('change', sync);
    };
  }, []);
  return wide;
}

interface VisibilityRefs {
  readonly panelId: string;
  readonly heroId: string;
  readonly areaRef: RefObject<HTMLDivElement | null>;
  readonly sentinelRef: RefObject<HTMLSpanElement | null>;
  readonly cardRef: RefObject<HTMLDivElement | null>;
}

/**
 * Observadores que solo avisan al cruzar su línea (el inicio del panel contra el borde superior,
 * el final del panel contra la altura donde cabe el riel, el encabezado contra el borde superior y
 * el panel contra el borde inferior más un margen). En cada aviso se mide una vez y deciden las
 * funciones puras de lib/careers/apply-rail.
 */
function useRailVisibility({ panelId, heroId, areaRef, sentinelRef, cardRef }: VisibilityRefs) {
  const [rail, setRail] = useState(false);
  const [passed, setPassed] = useState(false);
  const [near, setNear] = useState(true);
  const wide = useWideLayout();

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const panel = document.getElementById(panelId);
    const hero = document.getElementById(heroId);
    const sentinel = sentinelRef.current;
    const card = cardRef.current;
    const railNeed = card === null ? 0 : card.offsetHeight + RAIL_GAP;

    const update = () => {
      const viewportHeight = window.innerHeight;
      if (panel !== null && sentinel !== null) {
        setRail(
          railVisible({
            panelTop: panel.getBoundingClientRect().top,
            sentinelTop: sentinel.getBoundingClientRect().top,
            railNeed,
            areaHeight: areaRef.current?.clientHeight ?? 0,
            viewportHeight,
          }),
        );
        setNear(panelNear(panel.getBoundingClientRect().top, viewportHeight));
      }
      if (hero !== null) setPassed(heroPassed(hero.getBoundingClientRect().bottom));
    };

    const observers: IntersectionObserver[] = [];
    const watch = (target: Element | null, rootMargin: string) => {
      if (target === null) return;
      const observer = new IntersectionObserver(update, { rootMargin });
      observer.observe(target);
      observers.push(observer);
    };
    watch(panel, aboveLineMargin('-100%'));
    watch(sentinel, aboveLineMargin(`-${String(railNeed)}px`));
    watch(hero, '0px');
    watch(panel, aboveLineMargin(`${String(BAR_PANEL_MARGIN)}px`));

    return () => {
      for (const observer of observers) observer.disconnect();
    };
    // `wide`: al pasar de móvil a escritorio (o al revés) el riel se vuelve a medir.
  }, [panelId, heroId, areaRef, sentinelRef, cardRef, wide]);

  const bar = barVisible(passed, near);

  // Con la barra fija abajo, el navegador deja aire al llevar el foco a un elemento (WCAG 2.4.11):
  // nada enfocado queda tapado por ella.
  useEffect(() => {
    const root = document.documentElement;
    const mobile =
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(max-width: 63.999rem)').matches;
    root.style.scrollPaddingBottom = bar && mobile ? '5.5rem' : '';
    return () => {
      root.style.scrollPaddingBottom = '';
    };
  }, [bar]);

  return { rail, bar };
}
