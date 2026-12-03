import { useEffect, useId, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react';
import { cn } from '../cn';
import { Kbd } from './kbd';
import { Modal } from './modal';

export interface Command {
  readonly id: string;
  readonly label: string;
  /** Grupo visible (Navegación, Acciones...). */
  readonly group: string;
  /** Texto secundario a la derecha (ruta, descripción corta). */
  readonly hint?: string | undefined;
  /** Sinónimos para la búsqueda (en ambos idiomas si aplica). */
  readonly keywords?: readonly string[] | undefined;
  /** Atajo que se muestra como referencia, p. ej. ['G', 'J']. */
  readonly shortcut?: readonly string[] | undefined;
  readonly onSelect: () => void;
}

export interface CommandPaletteProps {
  readonly commands: readonly Command[];
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Nombre accesible del diálogo y del combobox. */
  readonly label: string;
  readonly placeholder: string;
  readonly emptyText: string;
  /** Pie con ayuda de teclado (ya traducida). */
  readonly footer?: ReactNode;
}

// Sin acentos y en minúsculas: "vacante" encuentra "Vacánte" y viceversa.
function normalize(value: string): string {
  return value
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();
}

/**
 * Filtra comandos: cada palabra de la búsqueda debe aparecer en la etiqueta, el grupo o los
 * sinónimos. Los que empiezan por la búsqueda suben; el resto conserva su orden.
 */
export function filterCommands(commands: readonly Command[], query: string): Command[] {
  const terms = normalize(query).split(/\s+/).filter(Boolean);
  if (terms.length === 0) return [...commands];
  const q = terms.join(' ');
  const scored = commands
    .map((command, index) => {
      const label = normalize(command.label);
      const haystack = [
        label,
        normalize(command.group),
        ...(command.keywords ?? []).map(normalize),
      ].join(' ');
      if (!terms.every((term) => haystack.includes(term))) return null;
      return { command, index, rank: label.startsWith(q) ? 0 : label.includes(q) ? 1 : 2 };
    })
    .filter((entry): entry is { command: Command; index: number; rank: number } => entry !== null);
  scored.sort((a, b) => a.rank - b.rank || a.index - b.index);
  return scored.map((entry) => entry.command);
}

/** Atajo global Cmd+K (macOS) o Ctrl+K: abre y cierra la paleta. */
export function useCommandPaletteHotkey(onToggle: () => void): void {
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && !event.altKey && event.key.toLowerCase() === 'k') {
        event.preventDefault();
        onToggle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [onToggle]);
}

/**
 * Paleta de comandos con el patrón combobox + listbox de WAI-ARIA: el foco se queda en el campo y
 * la opción activa se indica con aria-activedescendant. Flechas, Inicio/Fin, Enter y Esc.
 */
export function CommandPalette(props: CommandPaletteProps) {
  const { open, onOpenChange, label } = props;
  return (
    <Modal
      open={open}
      onClose={() => {
        onOpenChange(false);
      }}
      label={label}
      className="max-w-xl"
    >
      {/* Se monta de nuevo en cada apertura: la búsqueda empieza vacía. */}
      <PaletteBody {...props} />
    </Modal>
  );
}

function PaletteBody({
  commands,
  onOpenChange,
  label,
  placeholder,
  emptyText,
  footer,
}: CommandPaletteProps) {
  const baseId = useId();
  const listId = `${baseId}-list`;
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const results = useMemo(() => filterCommands(commands, query), [commands, query]);
  const activeIndex = results.length === 0 ? -1 : Math.min(active, results.length - 1);
  const activeCommand = activeIndex >= 0 ? results[activeIndex] : undefined;
  const optionId = (command: Command) => `${baseId}-opt-${command.id}`;

  // Mantener visible la opción activa al moverse con el teclado.
  const activeOptionId = activeCommand ? optionId(activeCommand) : undefined;
  useEffect(() => {
    if (!activeOptionId) return;
    const element = document.getElementById(activeOptionId);
    // jsdom no implementa scrollIntoView.
    if (element && typeof element.scrollIntoView === 'function') {
      element.scrollIntoView({ block: 'nearest' });
    }
  }, [activeOptionId]);

  const run = (command: Command) => {
    onOpenChange(false);
    command.onSelect();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const count = results.length;
    switch (event.key) {
      case 'ArrowDown':
        event.preventDefault();
        if (count) setActive((activeIndex + 1) % count);
        break;
      case 'ArrowUp':
        event.preventDefault();
        if (count) setActive((activeIndex - 1 + count) % count);
        break;
      case 'Home':
        event.preventDefault();
        setActive(0);
        break;
      case 'End':
        event.preventDefault();
        setActive(Math.max(0, count - 1));
        break;
      case 'Enter':
        event.preventDefault();
        if (activeCommand) run(activeCommand);
        break;
      default:
        break;
    }
  };

  // Agrupar conservando el orden de los resultados.
  const groups: { name: string; items: { command: Command; index: number }[] }[] = [];
  results.forEach((command, index) => {
    let group = groups.find((g) => g.name === command.group);
    if (!group) {
      group = { name: command.group, items: [] };
      groups.push(group);
    }
    group.items.push({ command, index });
  });

  return (
    <div>
      <div className="flex items-center gap-3 border-b border-border bg-code px-4">
        <span aria-hidden className="font-mono text-sm text-amber">
          &gt;
        </span>
        <input
          role="combobox"
          aria-label={label}
          aria-expanded="true"
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeOptionId}
          autoComplete="off"
          spellCheck={false}
          value={query}
          placeholder={placeholder}
          onChange={(event) => {
            setQuery(event.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
          className="h-14 w-full bg-transparent font-mono text-sm text-code-foreground placeholder:text-code-foreground/45 focus:outline-none"
        />
        <Kbd aria-hidden>Esc</Kbd>
      </div>

      <ul
        id={listId}
        role="listbox"
        aria-label={label}
        className="max-h-[50vh] overflow-y-auto py-2"
      >
        {groups.map((group, groupIndex) => {
          const groupId = `${baseId}-group-${groupIndex}`;
          return (
            <li key={group.name} role="presentation">
              <div id={groupId} className="label-mono px-4 pb-1 pt-3 text-text-3">
                {group.name}
              </div>
              <ul role="group" aria-labelledby={groupId}>
                {group.items.map(({ command, index }) => {
                  const selected = index === activeIndex;
                  return (
                    <li
                      key={command.id}
                      id={optionId(command)}
                      role="option"
                      aria-selected={selected}
                      onMouseMove={() => {
                        if (!selected) setActive(index);
                      }}
                      // mousedown sin preventDefault quitaría el foco del campo.
                      onMouseDown={(event) => {
                        event.preventDefault();
                      }}
                      onClick={() => {
                        run(command);
                      }}
                      className={cn(
                        'relative mx-2 flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm',
                        selected ? 'bg-amber/12 text-foreground' : 'text-text-2',
                      )}
                    >
                      <span
                        aria-hidden
                        className={cn(
                          'absolute inset-y-1 left-0 w-0.5',
                          selected ? 'bg-amber' : 'bg-transparent',
                        )}
                      />
                      <span className="min-w-0 flex-1 truncate">{command.label}</span>
                      {command.hint ? (
                        <span className="hidden truncate font-mono text-xs text-text-3 sm:inline">
                          {command.hint}
                        </span>
                      ) : null}
                      {command.shortcut ? (
                        <span aria-hidden className="flex gap-1">
                          {command.shortcut.map((key) => (
                            <Kbd key={key}>{key}</Kbd>
                          ))}
                        </span>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
            </li>
          );
        })}
      </ul>

      {results.length === 0 ? (
        <p role="status" className="px-4 pb-6 font-mono text-xs text-text-3">
          {emptyText}
        </p>
      ) : null}

      {footer ? (
        <div className="flex flex-wrap items-center gap-4 border-t border-border px-4 py-2.5 text-xs text-text-3">
          {footer}
        </div>
      ) : null}
    </div>
  );
}
