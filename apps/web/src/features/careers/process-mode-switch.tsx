'use client';

import { useId, useState, type ReactNode } from 'react';
import type { EvaluationMode } from '@hiremind/shared';
import { SegmentedControl } from '@hiremind/ui';

export interface ProcessModePanel {
  readonly mode: EvaluationMode;
  /** Etiqueta con el conteo ("Con ejercicio práctico (5)"). */
  readonly label: string;
  /** Recorrido y total ya pintados en el servidor. */
  readonly content: ReactNode;
}

/**
 * Selector del recorrido cuando la empresa tiene vacantes de los dos modos (reto y entrevista
 * técnica). Los dos recorridos llegan pintados del servidor; aquí solo se elige cuál se ve (el
 * otro queda con `hidden`). Radios nativos: flechas, Tab y lectores funcionan sin más. El HTML
 * inicial ya muestra el modo con más vacantes: sin JS, la página se lee completa.
 */
export function ProcessModeSwitch({
  legend,
  initial,
  panels,
}: {
  legend: string;
  initial: EvaluationMode;
  panels: readonly ProcessModePanel[];
}) {
  const [mode, setMode] = useState<EvaluationMode>(initial);
  const name = useId();
  return (
    <div className="space-y-6">
      <SegmentedControl
        name={name}
        legend={legend}
        orientation="responsive"
        value={mode}
        onChange={setMode}
        options={panels.map((panel) => ({ value: panel.mode, label: panel.label }))}
        // Ancho según sus etiquetas (sin tope fijo que las corte), nunca más que la columna.
        className="w-full sm:w-fit sm:max-w-full"
      />
      {panels.map((panel) => (
        <div key={panel.mode} hidden={panel.mode !== mode} data-process-mode={panel.mode}>
          {panel.content}
        </div>
      ))}
    </div>
  );
}
