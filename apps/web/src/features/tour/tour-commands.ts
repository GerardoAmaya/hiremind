import type { useTranslations } from 'next-intl';
import type { Command } from '@hiremind/ui';
import type { useTours } from './tour-provider';

type ToursT = ReturnType<typeof useTranslations<'tours'>>;

/**
 * Comandos de ayuda de la paleta (Cmd+K): el tour de esta sección, los de otras partes de la
 * misma página (reto, defensa, ajustes) y restablecer todos.
 */
export function tourCommands(
  tt: ToursT,
  tours: ReturnType<typeof useTours>,
  onReset: (message: string) => void,
): Command[] {
  const group = tt('ui.paletteGroup');
  const keywords = [tt('ui.keywords')];
  const commands: Command[] = [];
  const primary = tours.primary;
  if (primary) {
    commands.push({
      id: 'tour-current',
      label: tt('ui.paletteCurrent'),
      group,
      hint: tt(`${primary.id}.name`),
      keywords,
      onSelect: () => {
        tours.start(primary.id);
      },
    });
  }
  for (const def of tours.available) {
    if (def.id === primary?.id) continue;
    commands.push({
      id: `tour-${def.id}`,
      label: tt('ui.paletteNamed', { name: tt(`${def.id}.name`) }),
      group,
      keywords,
      onSelect: () => {
        tours.start(def.id);
      },
    });
  }
  commands.push({
    id: 'tour-reset',
    label: tt('ui.paletteReset'),
    group,
    keywords,
    onSelect: () => {
      tours.reset();
      onReset(tt('ui.resetDone'));
    },
  });
  return commands;
}
