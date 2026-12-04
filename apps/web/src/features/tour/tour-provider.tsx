'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { Tour, type TourStep } from '@hiremind/ui';
import { hasSeenTour, markTour, resetTours, type TourOutcome } from '@/lib/tour/storage';
import { primaryTourFor, toursFor, type TourDef, type TourId } from '@/lib/tour/tours';

interface TourContextValue {
  /** Recorrido "de esta sección" (para el botón y la paleta); null si la ruta no tiene. */
  readonly primary: TourDef | null;
  /** Todos los recorridos que aplican a la ruta actual. */
  readonly available: readonly TourDef[];
  readonly activeId: TourId | null;
  readonly start: (id: TourId) => void;
  /** Borra las marcas del usuario: los recorridos vuelven a arrancar solos. */
  readonly reset: () => void;
}

const TourContext = createContext<TourContextValue | null>(null);

/** Cada cuánto se revisa si toca arrancar un recorrido (página lista, sin diálogos abiertos). */
const CHECK_MS = 700;
/** Espera mínima en la página antes de arrancar solo (que la persona vea dónde está). */
const SETTLE_MS = 900;
const NAVIGATION_TIMEOUT_MS = 6000;
const STEP_TIMEOUT_MS = 900;

function routeOf(href: string): string {
  return href.split('#')[0]?.split('?')[0] ?? href;
}

/** Un diálogo modal abierto (paleta, confirmación, ajuste de nota) bloquea el arranque solo. */
function modalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null;
}

function exists(selector: string | null): boolean {
  if (!selector) return false;
  try {
    return Array.from(document.querySelectorAll(selector)).some(
      (el) => el.getClientRects().length > 0,
    );
  } catch {
    return false;
  }
}

function inViewport(selector: string): boolean {
  try {
    return Array.from(document.querySelectorAll(selector)).some((el) => {
      const rect = el.getBoundingClientRect();
      return rect.height > 0 && rect.top < window.innerHeight * 0.75 && rect.bottom > 0;
    });
  } catch {
    return false;
  }
}

/**
 * Recorridos guiados de primera visita. Arranca solo el de la sección la primera vez (por usuario
 * y versión, en localStorage), uno a la vez y nunca encima de un diálogo. Expone `start` para
 * repetirlo desde el botón "Ver tour" o la paleta.
 */
export function TourProvider({
  userId,
  tours,
  children,
  autoStart = true,
}: {
  userId: string;
  tours: readonly TourDef[];
  children: ReactNode;
  autoStart?: boolean;
}) {
  const t = useTranslations('tours');
  const pathname = usePathname();
  const router = useRouter();
  const [active, setActive] = useState<{ id: TourId; index: number } | null>(null);
  // Recorridos ya ofrecidos en esta carga (por si localStorage no está disponible).
  const offered = useRef(new Set<TourId>());

  const available = useMemo(() => toursFor(tours, pathname), [tours, pathname]);
  const primary = useMemo(() => primaryTourFor(tours, pathname), [tours, pathname]);
  const activeTour = active ? (tours.find((x) => x.id === active.id) ?? null) : null;

  const start = useCallback(
    (id: TourId) => {
      const def = tours.find((x) => x.id === id);
      if (!def) return;
      offered.current.add(id);
      setActive({ id, index: 0 });
      const first = def.steps[0];
      if (first?.route && routeOf(first.route) !== window.location.pathname) {
        router.push(first.route);
      }
    },
    [tours, router],
  );

  const close = useCallback(
    (outcome: TourOutcome) => {
      if (!activeTour) return;
      markTour(userId, activeTour.id, activeTour.version, outcome);
      for (const covered of activeTour.covers ?? []) {
        const def = tours.find((x) => x.id === covered);
        if (def) markTour(userId, def.id, def.version, outcome);
        offered.current.add(covered);
      }
      setActive(null);
    },
    [activeTour, tours, userId],
  );

  const reset = useCallback(() => {
    resetTours(userId);
    offered.current.clear();
  }, [userId]);

  // Arranque automático: primera visita a la ruta o primera vez que la sección se ve.
  useEffect(() => {
    if (!autoStart || active) return;
    const pending = available.filter(
      (def) => !offered.current.has(def.id) && !hasSeenTour(userId, def.id, def.version),
    );
    if (pending.length === 0) return;
    const enteredAt = Date.now();
    const timer = setInterval(() => {
      if (document.visibilityState === 'hidden' || modalOpen()) return;
      if (Date.now() - enteredAt < SETTLE_MS) return;
      const next = pending.find((def) => {
        if (offered.current.has(def.id)) return false;
        if (def.trigger.kind === 'visible') return inViewport(def.trigger.selector);
        // Por ruta: cuando la página ya pintó al menos un objetivo de esta ruta (no un skeleton).
        const here = def.steps.filter((s) => !s.route || routeOf(s.route) === pathname);
        return here.length === 0 || here.some((s) => s.target === null || exists(s.target));
      });
      if (next) {
        clearInterval(timer);
        start(next.id);
      }
    }, CHECK_MS);
    return () => {
      clearInterval(timer);
    };
  }, [autoStart, active, available, userId, pathname, start]);

  const onIndexChange = useCallback(
    (index: number) => {
      setActive((current) => (current ? { ...current, index } : current));
      const step = activeTour?.steps[index];
      if (step?.route && routeOf(step.route) !== window.location.pathname) {
        router.push(step.route);
      }
    },
    [activeTour, router],
  );

  const steps = useMemo<TourStep[]>(() => {
    if (!activeTour) return [];
    // Clave armada con el id del recorrido y del paso: el tipo de next-intl no puede seguirla.
    // tours.test.ts comprueba que cada paso del catálogo tenga título y cuerpo en es y en.
    const text = (key: string) => t(key as Parameters<typeof t>[0]);
    return activeTour.steps.map((step) => ({
      id: step.id,
      target: step.target,
      title: text(`${activeTour.id}.steps.${step.id}.title`),
      body: text(`${activeTour.id}.steps.${step.id}.body`),
    }));
  }, [activeTour, t]);

  const currentStep = activeTour && active ? activeTour.steps[active.index] : undefined;
  const timeout = currentStep?.route ? NAVIGATION_TIMEOUT_MS : STEP_TIMEOUT_MS;

  const value = useMemo<TourContextValue>(
    () => ({ primary, available, activeId: active?.id ?? null, start, reset }),
    [primary, available, active?.id, start, reset],
  );

  return (
    <TourContext.Provider value={value}>
      {children}
      <Tour
        open={activeTour !== null}
        steps={steps}
        index={active?.index ?? 0}
        onIndexChange={onIndexChange}
        onFinish={() => {
          close('done');
        }}
        onSkip={() => {
          close('skipped');
        }}
        targetTimeoutMs={timeout}
        labels={{
          next: t('ui.next'),
          back: t('ui.back'),
          skip: t('ui.skip'),
          done: t('ui.done'),
          progress: (current, total) => t('ui.progress', { current, total }),
          keyboardHint: t('ui.keyboardHint'),
        }}
      />
    </TourContext.Provider>
  );
}

/** Acceso a los recorridos; fuera del proveedor devuelve una versión inerte (p. ej. en tests). */
export function useTours(): TourContextValue {
  return (
    useContext(TourContext) ?? {
      primary: null,
      available: [],
      activeId: null,
      start: () => undefined,
      reset: () => undefined,
    }
  );
}
