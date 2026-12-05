'use client';

import { useTranslations } from 'next-intl';
import {
  useEffect,
  useId,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
  type RefObject,
} from 'react';
import { BrandMark, buttonVariants, cn, Icon, LevelTicks, type IconName } from '@hiremind/ui';
import {
  aboveLineMargin,
  BAR_PANEL_MARGIN,
  barVisible,
  goToPanel,
  heroPassed,
  panelAwaitsApplication,
  panelNear,
  RAIL_GAP,
  railCtaReady,
  railVisible,
} from '@/lib/careers/apply-rail';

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
}

/**
 * Atajo para aplicar en la columna derecha (escritorio) y como barra inferior (móvil). El panel
 * completo no se toca: cuando sus campos ya subieron y el hueco de debajo queda a la vista, aparece
 * ahí una tarjeta compacta (sticky si la descripción sigue) con el puesto y los datos clave. Mientras
 * el "Enviar" del panel siga a la vista, la tarjeta solo indica que el formulario está arriba; el
 * botón "Ir al formulario" aparece cuando el panel entero ya subió (nunca dos llamados a aplicar a
 * la vez). Los textos son neutros ("Aplicar", "Ir al formulario"): valen con o sin cuenta y en
 * cualquier modo del panel. Tras enviar, el panel ya no tiene formulario y el atajo se esconde. Vive dentro del aside, así que nunca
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
}: ApplyRailProps) {
  const t = useTranslations('careers.rail');
  const hintId = useId();
  const barHintId = useId();
  const areaRef = useRef<HTMLDivElement>(null);
  const sentinelRef = useRef<HTMLSpanElement>(null);
  const cardRef = useRef<HTMLDivElement>(null);
  const visibility = useRailVisibility({ panelId, heroId, areaRef, sentinelRef, cardRef });
  // Con el foco dentro, el riel (o la barra) no se cierra ni cambia su botón: inert soltaría el
  // foco al <body> y el siguiente Tab saltaría al pie (WCAG 2.4.3). Se cierra al salir el foco.
  const railFocus = useFocusWithin();
  const barFocus = useFocusWithin();
  const rail = visibility.rail || railFocus.inside;
  const cta = visibility.cta || railFocus.inside;
  const bar = visibility.bar || barFocus.inside;
  const salaryFact = facts.find((fact) => fact.key === 'salary');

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
      <p id={barHintId} className="sr-only">
        {t('hintBar')}
      </p>
      <div className="relative hidden flex-1 lg:block">
        {/* Capa absoluta: el riel no suma alto al aside (la fila la marca la columna izquierda).
            overflow-clip (no hidden) recorta sin crear un contenedor de scroll, así sticky sigue
            funcionando; el padding deja ver el anillo de foco. */}
        <div ref={areaRef} className="absolute -inset-x-3 inset-y-0 overflow-clip px-3 pb-3">
          <span ref={sentinelRef} aria-hidden className="block h-px" />
          <div
            ref={cardRef}
            data-apply-rail
            role="group"
            aria-label={t('label')}
            data-state={rail ? 'open' : 'closed'}
            inert={!rail}
            onFocus={railFocus.onFocus}
            onBlur={railFocus.onBlur}
            className="hm-apply-rail sticky top-[calc(var(--hm-careers-nav-h)+1.5rem)] mt-4 border border-candidate/45 bg-panel"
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
              {cta ? (
                <a
                  href={`#${panelId}`}
                  onClick={onJump}
                  aria-describedby={hintId}
                  className={cn(
                    // Cian (candidato) y en contorno: lleva al formulario, no envía; "Enviar" sigue
                    // siendo la única acción ámbar.
                    buttonVariants({ variant: 'outline', size: 'md' }),
                    'hm-nudge w-full border-candidate/60 text-candidate hover:border-candidate hover:bg-candidate/10 hover:text-candidate',
                    '[--hm-nudge-x:0px] [--hm-nudge-y:-2px]',
                  )}
                >
                  <Icon name="arrowUp" />
                  {t('goToForm')}
                </a>
              ) : (
                // Mismo alto que el botón (h-10): la tarjeta no cambia de tamaño al alternar.
                <p className="flex h-10 items-center gap-2 border-t border-border text-sm text-text-3">
                  <Icon name="arrowUp" size={14} />
                  {t('formAbove')}
                </p>
              )}
            </div>
          </div>
        </div>
      </div>

      <div
        role="group"
        aria-label={t('label')}
        data-state={bar ? 'open' : 'closed'}
        inert={!bar}
        onFocus={barFocus.onFocus}
        onBlur={barFocus.onBlur}
        className="hm-apply-bar fixed inset-x-0 bottom-0 z-40 border-t border-candidate/45 bg-panel shadow-hm-pop lg:hidden"
      >
        <div className="mx-auto flex max-w-6xl items-center gap-3 px-4 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3 sm:px-8">
          <div className="min-w-0 flex-1">
            <p className="truncate font-condensed text-base font-medium leading-tight">{title}</p>
            {salaryFact !== undefined ? (
              // Con salario publicado, la barra lo dice (es lo que más pesa al decidir).
              <p className="truncate font-mono text-xs tabular-nums text-foreground">
                <span className="sr-only">{salaryFact.label}: </span>
                {salaryFact.value}
              </p>
            ) : (
              <p className="truncate text-xs text-text-3">{orgName}</p>
            )}
          </div>
          <a
            href={`#${panelId}`}
            onClick={onJump}
            aria-describedby={barHintId}
            className={cn(
              buttonVariants({ variant: 'brand', size: 'md' }),
              'hm-nudge shrink-0 [--hm-nudge-x:0px] [--hm-nudge-y:2px]',
            )}
          >
            {t('apply')}
            <Icon name="arrowDown" />
          </a>
        </div>
      </div>
    </>
  );
}

/** Si el foco está dentro de un grupo (focusin/focusout de React, que burbujean). */
function useFocusWithin() {
  const [inside, setInside] = useState(false);
  return {
    inside,
    onFocus: () => {
      setInside(true);
    },
    onBlur: (event: FocusEvent<HTMLElement>) => {
      const next = event.relatedTarget;
      if (next instanceof Node && event.currentTarget.contains(next)) return;
      setInside(false);
    },
  };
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
  const [cta, setCta] = useState(false);
  const [awaiting, setAwaiting] = useState(true);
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
        const panelTop = panel.getBoundingClientRect().top;
        const sentinelTop = sentinel.getBoundingClientRect().top;
        setRail(
          railVisible({
            panelTop,
            sentinelTop,
            railNeed,
            areaHeight: areaRef.current?.clientHeight ?? 0,
            viewportHeight,
          }),
        );
        setCta(railCtaReady(sentinelTop));
        setNear(panelNear(panelTop, viewportHeight));
        setAwaiting(panelAwaitsApplication(panel));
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
    // El final del panel contra el borde superior: el botón del riel ya no duplica "Enviar".
    watch(sentinel, aboveLineMargin('-100%'));

    // El panel cambia de alto sin scroll (errores, modo con/sin cuenta, "revisa tu correo"): se
    // vuelve a medir para no dejar el riel abierto con datos viejos.
    let resize: ResizeObserver | null = null;
    if (panel !== null && typeof ResizeObserver !== 'undefined') {
      resize = new ResizeObserver(update);
      resize.observe(panel);
    }

    return () => {
      for (const observer of observers) observer.disconnect();
      resize?.disconnect();
    };
    // `wide`: al pasar de móvil a escritorio (o al revés) el riel se vuelve a medir.
  }, [panelId, heroId, areaRef, sentinelRef, cardRef, wide]);

  const bar = awaiting && barVisible(passed, near);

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

  return { rail: awaiting && rail, cta, bar };
}
