'use client';

import Link from 'next/link';
import { useSelectedLayoutSegment } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type ReactNode,
} from 'react';
import { buttonVariants, cn, Icon, LevelTicks } from '@hiremind/ui';
import { APPLY_ANCHOR, JOB_TITLE_ID } from '@/lib/careers/anchors';
import { aboveLineMargin, goToPanel } from '@/lib/careers/apply-rail';

/*
 * Isla de cliente del masthead de careers (el marcado y los enlaces los pinta el servidor en
 * careers-masthead.tsx). Aquí vive solo lo que depende del scroll, siempre con IntersectionObserver
 * (nunca escuchando el evento scroll): la línea inferior al desplazarse, el índice de secciones con
 * su subrayado, el botón que aparece al pasar el héroe y el título de la vacante en la ficha.
 */

interface DetailTitle {
  readonly title: string;
  readonly level: { readonly step: number; readonly text: string };
}

const TitleContext = createContext<{
  readonly value: DetailTitle | null;
  readonly set: (value: DetailTitle | null) => void;
}>({ value: null, set: () => undefined });

/**
 * Última URL de la lista (con sus filtros) vista en esta visita. La lista escribe sus filtros con
 * history.pushState y las filas navegan en el cliente, así que document.referrer no sirve: la lista
 * la registra aquí y la flecha de la ficha vuelve a ella. Una ficha cargada en frío no tiene lista
 * registrada y vuelve a la lista sin filtros (nunca a unos viejos).
 */
const ListUrlContext = createContext<{
  readonly value: string | null;
  readonly set: (value: string | null) => void;
}>({ value: null, set: () => undefined });

/**
 * Comparte con la barra (vive en el layout) el título de la vacante (lo monta la ficha) y la última
 * URL de la lista.
 */
export function MastheadProvider({ children }: { readonly children: ReactNode }) {
  const [value, set] = useState<DetailTitle | null>(null);
  const [listUrl, setListUrl] = useState<string | null>(null);
  return (
    <TitleContext value={{ value, set }}>
      <ListUrlContext value={{ value: listUrl, set: setListUrl }}>{children}</ListUrlContext>
    </TitleContext>
  );
}

/** La lista registra su URL actual (ruta y filtros) para que la ficha vuelva a ella. */
export function useRememberListUrl(): (url: string) => void {
  return useContext(ListUrlContext).set;
}

/** La ficha lo monta para que la barra muestre su título al desplazarse. No pinta nada. */
export function MastheadTitle({ title, level }: DetailTitle) {
  const { set } = useContext(TitleContext);
  const step = level.step;
  const text = level.text;
  useEffect(() => {
    set({ title, level: { step, text } });
    return () => {
      set(null);
    };
  }, [set, title, step, text]);
  return null;
}

/** Ficha de una vacante (hay segmento bajo /careers/<slug>) o página de la empresa. */
function useDetailMode(): boolean {
  return useSelectedLayoutSegment() !== null;
}

/**
 * Observa un elemento (por selector) y avisa cuando quedó entero por encima del borde superior de
 * la ventana. La raíz se extiende hacia arriba sin límite y termina en ese borde (aboveLineMargin):
 * "intersecta del todo" equivale a "ya pasó", así un salto (Fin, ancla) también dispara el aviso.
 */
function usePassed(selector: string | null, deps: readonly unknown[] = []): boolean {
  // El estado lleva la clave de lo observado: al cambiar de vista, el valor anterior deja de
  // contar sin reiniciarlo dentro del efecto (el observador entrega la primera medida al empezar).
  const key = [selector ?? '', ...deps.map((dep) => String(dep))].join('|');
  const [state, setState] = useState<{ readonly key: string; readonly passed: boolean }>({
    key: '',
    passed: false,
  });
  useEffect(() => {
    if (selector === null || typeof IntersectionObserver === 'undefined') return;
    const target = document.querySelector(selector);
    if (target === null) return;
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry) {
          setState({ key, passed: entry.isIntersecting && entry.intersectionRatio >= 0.99 });
        }
      },
      { rootMargin: aboveLineMargin('-100%'), threshold: [0, 0.99, 1] },
    );
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [selector, key]);
  return state.key === key && state.passed;
}

/** Línea inferior de la barra al desplazarse (data-scrolled), con un centinela de 1px. */
export function MastheadScrollState() {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const sentinel = ref.current;
    const header = document.querySelector('[data-careers-masthead]');
    if (sentinel === null || header === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      header.toggleAttribute('data-scrolled', entry !== undefined && !entry.isIntersecting);
    });
    observer.observe(sentinel);
    return () => {
      observer.disconnect();
    };
  }, []);
  return (
    <span
      ref={ref}
      aria-hidden
      data-masthead-sentinel
      className="pointer-events-none absolute inset-x-0 top-0 h-px"
    />
  );
}

/**
 * Identidad de la barra (marca + nombre, pintados en el servidor como `children`). En la ficha
 * suma una flecha y vuelve a la lista conservando sus filtros si de ahí se llegó en esta visita
 * (ListUrlContext).
 */
export function MastheadIdentity({
  href,
  label,
  backLabel,
  children,
}: {
  readonly href: string;
  /** Texto solo para lectores antes y después del nombre visible (lista y ficha). */
  readonly label: { readonly before: string; readonly after: string };
  readonly backLabel: { readonly before: string; readonly after: string };
  readonly children: ReactNode;
}) {
  const detail = useDetailMode();
  const sr = detail ? backLabel : label;
  const listUrl = useContext(ListUrlContext).value;
  // Solo la lista de esta misma empresa (ruta exacta, con o sin query).
  const sameList = listUrl !== null && (listUrl === href || listUrl.startsWith(`${href}?`));
  const target = detail && sameList ? listUrl : href;
  return (
    <Link href={target} className="group flex min-w-0 items-center gap-2.5 sm:gap-3">
      {sr.before !== '' ? <span className="sr-only">{sr.before}</span> : null}
      {detail ? (
        <Icon
          name="arrowLeft"
          size={16}
          className="shrink-0 text-text-2 transition-transform duration-150 ease-hm-out group-hover:-translate-x-0.5"
        />
      ) : null}
      {children}
      {sr.after !== '' ? <span className="sr-only">{sr.after}</span> : null}
    </Link>
  );
}

export interface MastheadSection {
  readonly id: string;
  readonly label: string;
  /** Conteo opcional en mono (vacantes). */
  readonly count?: string | undefined;
}

/**
 * Centro de la barra: en la página de la empresa (lg+), el índice de las secciones que existen con
 * un subrayado que sigue a la sección a la vista; en la ficha, el nivel y el título de la vacante
 * cuando su h1 ya subió bajo la barra.
 */
export function MastheadCenter({
  sections,
  navLabel,
}: {
  readonly sections: readonly MastheadSection[];
  readonly navLabel: string;
}) {
  const detail = useDetailMode();
  return detail ? <DetailTitleSlot /> : <SectionIndex sections={sections} navLabel={navLabel} />;
}

function SectionIndex({
  sections,
  navLabel,
}: {
  readonly sections: readonly MastheadSection[];
  readonly navLabel: string;
}) {
  const [active, setActive] = useState<string | null>(null);
  const navRef = useRef<HTMLElement>(null);
  const lineRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const targets = sections
      .map((section) => document.getElementById(section.id))
      .filter((element): element is HTMLElement => element !== null);
    // La sección activa es la que cruza una franja en torno al 40-45 % de la ventana.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActive(entry.target.id);
        }
      },
      { rootMargin: '-40% 0px -55% 0px' },
    );
    for (const target of targets) observer.observe(target);
    // Arriba del todo (héroe), ninguna sección está activa.
    const top = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) setActive(null);
    });
    const sentinel = document.querySelector('[data-masthead-sentinel]');
    if (sentinel !== null) top.observe(sentinel);
    return () => {
      observer.disconnect();
      top.disconnect();
    };
  }, [sections]);

  // El subrayado se mide y se mueve por CSSOM (variables CSS): sin atributos style en el HTML.
  useLayoutEffect(() => {
    const nav = navRef.current;
    const line = lineRef.current;
    if (nav === null || line === null) return;
    const link = active === null ? null : nav.querySelector<HTMLElement>(`a[href="#${active}"]`);
    line.style.opacity = link === null ? '0' : '1';
    if (link !== null) {
      line.style.setProperty('--hm-index-x', `${String(link.offsetLeft)}px`);
      line.style.setProperty('--hm-index-w', `${String(link.offsetWidth)}px`);
    }
  }, [active]);

  return (
    <nav ref={navRef} aria-label={navLabel} className="relative hidden h-full lg:block">
      <ul className="flex h-full items-center gap-1">
        {sections.map((section) => (
          <li key={section.id} className="h-full">
            <a
              href={`#${section.id}`}
              aria-current={active === section.id ? 'location' : undefined}
              className="flex h-full items-center gap-2 px-3 text-sm text-text-2 transition-colors duration-150 hover:text-foreground aria-[current=location]:text-foreground"
            >
              {section.label}
              {section.count !== undefined ? (
                <span className="font-mono text-[0.6875rem] tabular-nums text-text-2">
                  {section.count}
                </span>
              ) : null}
            </a>
          </li>
        ))}
      </ul>
      <span
        ref={lineRef}
        aria-hidden
        className="hm-index-underline pointer-events-none absolute bottom-0 left-0 h-0.5 bg-brand-mark opacity-0"
      />
    </nav>
  );
}

function DetailTitleSlot() {
  const { value } = useContext(TitleContext);
  const passed = usePassed(value === null ? null : `#${JOB_TITLE_ID}`, [value?.title]);
  if (value === null) return null;
  const shown = passed;
  // El título es decorativo para lectores (el h1 sigue en la página): aria-hidden siempre.
  return (
    <p
      aria-hidden
      data-state={shown ? 'shown' : 'hidden'}
      className="hm-masthead-reveal hidden min-w-0 max-w-[28rem] items-center gap-3 text-sm md:flex"
    >
      <LevelTicks level={value.level.step} text={value.level.text} />
      <span className="truncate font-medium text-foreground">{value.title}</span>
    </p>
  );
}

/**
 * Botón de la derecha. En la página de la empresa, "Ver vacantes (n)" lleva a #vacantes y aparece
 * cuando el héroe ya subió; en la ficha (lg+), "Aplicar" lleva al formulario y se esconde mientras
 * el botón del héroe, el formulario o la tarjeta del riel están a la vista (nunca dos llamados a
 * aplicar a la vez); vuelve cuando el formulario ya subió y el riel quedó atrás. En
 * móvil, la ficha tiene su propia barra inferior para aplicar.
 */
export function MastheadCta({ count }: { readonly count: number }) {
  // El segmento identifica la vacante: al pasar de una ficha a otra (Más vacantes) la barra sigue
  // montada en el layout y debe observar el panel y el riel nuevos, no los de la ficha anterior.
  const segment = useSelectedLayoutSegment();
  const detail = segment !== null;
  const t = useTranslations('careers.masthead');
  const heroPassed = usePassed(detail ? '[data-apply-cta]' : '[data-hero-end]', [segment]);
  // Estados con la clave de la vista (como usePassed): el valor de otra ficha deja de contar.
  const [near, setNear] = useState<{ readonly key: string | null; readonly on: boolean }>({
    key: null,
    on: false,
  });
  const [rail, setRail] = useState<{ readonly key: string | null; readonly on: boolean }>({
    key: null,
    on: false,
  });
  const applyNear = near.key === segment && near.on;
  const railOpen = rail.key === segment && rail.on;

  useEffect(() => {
    if (segment === null || typeof IntersectionObserver === 'undefined') return;
    const panel = document.getElementById(APPLY_ANCHOR);
    if (panel === null) return;
    // "Cerca": al menos un cuarto del panel a la vista (o, si es muy alto, ocupa buena parte de la
    // ventana). Ya por encima no cuenta: el botón vuelve cuando el formulario subió.
    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry === undefined) return;
        setNear({
          key: segment,
          on:
            entry.intersectionRatio >= 0.25 ||
            (entry.isIntersecting && entry.intersectionRect.height >= window.innerHeight * 0.4),
        });
      },
      { threshold: [0, 0.25, 0.5] },
    );
    observer.observe(panel);
    return () => {
      observer.disconnect();
    };
  }, [segment]);

  // La tarjeta del riel (ApplyRail, escritorio) ya es un llamado a aplicar: mientras está abierta y
  // a la vista, la barra no muestra el suyo. Abierta se lee de su data-state (lo cambia el propio
  // riel); a la vista, con IO (al terminar la cuadrícula el riel se recorta y deja de verse, y la
  // barra vuelve a ofrecer "Aplicar" sobre la tarjeta de la empresa y "Más vacantes"). Al montar
  // está cerrada, así que basta con escuchar sus cambios.
  useEffect(() => {
    if (
      segment === null ||
      typeof MutationObserver === 'undefined' ||
      typeof IntersectionObserver === 'undefined'
    ) {
      return;
    }
    const card = document.querySelector('[data-apply-rail]');
    if (card === null) return;
    let open = false;
    let inView = false;
    const update = () => {
      setRail({ key: segment, on: open && inView });
    };
    const mutations = new MutationObserver(() => {
      open = card.getAttribute('data-state') === 'open';
      update();
    });
    mutations.observe(card, { attributes: true, attributeFilter: ['data-state'] });
    const visibility = new IntersectionObserver(
      ([entry]) => {
        if (entry === undefined) return;
        inView = entry.isIntersecting && entry.intersectionRatio >= 0.25;
        update();
      },
      { threshold: [0, 0.25, 0.5] },
    );
    visibility.observe(card);
    return () => {
      mutations.disconnect();
      visibility.disconnect();
    };
  }, [segment]);

  const shown = detail ? heroPassed && !applyNear && !railOpen : heroPassed && count > 0;

  const onApply = (event: MouseEvent<HTMLAnchorElement>) => {
    const panel = document.getElementById(APPLY_ANCHOR);
    if (panel === null) return;
    event.preventDefault();
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    goToPanel(panel, reduced);
  };

  if (!detail && count === 0) return null;
  return (
    <a
      href={detail ? `#${APPLY_ANCHOR}` : '#vacantes'}
      onClick={detail ? onApply : undefined}
      aria-hidden={!shown}
      tabIndex={shown ? undefined : -1}
      data-state={shown ? 'shown' : 'hidden'}
      className={cn(
        buttonVariants({ variant: 'brand', size: 'sm' }),
        'hm-masthead-reveal h-9 shrink-0 px-3',
        // En móvil, oculto no guarda su hueco: el nombre de la empresa usa ese ancho. Solo cambia
        // cuánto se recorta el nombre (nada se mueve: sin CLS).
        'max-sm:data-[state=hidden]:hidden',
        detail && 'max-lg:hidden',
      )}
    >
      {detail ? (
        t('apply')
      ) : (
        <>
          <span className="sm:hidden">{t('ctaShort', { count })}</span>
          <span className="max-sm:hidden">{t('cta', { count })}</span>
        </>
      )}
    </a>
  );
}

/** Muestra su contenido (pintado en el servidor) solo en la página de la empresa, no en la ficha. */
export function OnListPage({ children }: { readonly children: ReactNode }) {
  return useDetailMode() ? null : children;
}
