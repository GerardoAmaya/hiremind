import type { Language } from '@hiremind/shared';

// Todo prompt es versionado: cada evaluación guarda `id@version`.
export interface VersionedPrompt<Input> {
  readonly id: string;
  readonly version: number;
  render(input: Input): string;
}

export function promptRef(prompt: VersionedPrompt<unknown>): string {
  return `${prompt.id}@${prompt.version}`;
}

export interface LanguageInput {
  readonly language: Language;
}
