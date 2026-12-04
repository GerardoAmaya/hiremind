import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  hiremindConfigSchema,
  ownChallengeLevel,
  ownStoriesFromInput,
  parseOwnStoriesMarkdown,
  OWN_STORIES_FILE_MAX_BYTES,
} from './index.js';

const config = {
  version: 1,
  runtime: 'node22',
  install: 'npm ci',
  start: 'npm start',
  port: 3000,
  health: '/health',
};

const story = (n: number, criteria = 1) =>
  [
    `## HU-${String(n)}: Story number ${String(n)}`,
    'As a user I want something useful to happen.',
    ...Array.from({ length: criteria }, (_, i) => [
      '',
      `### AC-${String(i + 1)}`,
      '- Given: a precondition',
      '- When: something happens',
      '- Then: an observable result',
    ]).flat(),
    '',
  ].join('\n');

describe('parseOwnStoriesMarkdown', () => {
  it('parses the documented example verbatim', () => {
    const raw = readFileSync(
      new URL('../../../examples/own-challenge/historias.md', import.meta.url),
      'utf8',
    );
    const result = parseOwnStoriesMarkdown(raw);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.stories).toHaveLength(2);
    const [hu1, hu2] = result.stories;
    expect(hu1?.key).toBe('HU-1');
    expect(hu1?.title).toBe('Reponer el stock de un libro');
    expect(hu1?.narrative).toBe(
      'Como encargado del inventario quiero sumar unidades al stock de un libro para reflejar lo que\nllega del proveedor.',
    );
    expect(hu1?.difficulty).toBe('EASY');
    expect(hu1?.criteria[1]).toEqual({
      key: 'AC-2',
      given: 'existe el libro 1',
      when: 'hago POST /books/1/restock con {"quantity": 0}',
      then: 'recibo 400 con {"error": "validation_failed"}',
    });
    expect(hu2?.difficulty).toBe('MEDIUM');
  });

  it('accepts English and Spanish step labels and defaults the difficulty', () => {
    const raw = [
      '## HU-1: Cancel an order',
      'As a customer I want to cancel my order.',
      '### AC-1',
      '* Dado: un pedido pendiente',
      '* Cuando: lo cancelo',
      '* Entonces: queda cancelado',
    ].join('\n');
    const result = parseOwnStoriesMarkdown(raw);
    expect(result.ok && result.stories[0]?.difficulty).toBe('MEDIUM');
    expect(result.ok && result.stories[0]?.criteria[0]?.then).toBe('queda cancelado');
  });

  it('accepts up to 5 stories and rejects a sixth', () => {
    const five = [1, 2, 3, 4, 5].map((n) => story(n)).join('\n');
    expect(parseOwnStoriesMarkdown(five).ok).toBe(true);
    const six = parseOwnStoriesMarkdown(`${five}\n${story(6)}`);
    expect(six.ok).toBe(false);
  });

  it.each([
    ['no stories', '# Just a title\n\nNothing here', 'No stories found'],
    ['stories out of order', `${story(1)}\n${story(3)}`, 'Expected "## HU-2'],
    ['criteria out of order', story(1).replace('### AC-1', '### AC-2'), 'Expected "### AC-1"'],
    ['missing Then', story(1).replace('- Then: an observable result', ''), 'needs "- Then'],
    ['repeated step', story(1).replace('- Then:', '- Given:'), 'repeated'],
    ['free text in a criterion', story(1).replace('- When:', 'When'), 'Unexpected line'],
    ['HTML', story(1).replace('useful', '<script>alert(1)</script>'), 'HTML'],
    ['short title', story(1).replace('Story number 1', 'ab'), 'title'],
    [
      'short description',
      story(1).replace('As a user I want something useful to happen.', 'tiny'),
      'description',
    ],
    ['no criteria', '## HU-1: A title here\nA long enough description.', 'at least one criterion'],
    [
      'bad difficulty',
      story(1).replace('happen.', 'happen.\nDifficulty: HARD'),
      'EASY, MEDIUM or OPEN',
    ],
    ['extra heading', story(1).replace('### AC-1', '#### Notes\n### AC-1'), 'headings'],
    ['criterion before story', `### AC-1\n${story(1)}`, 'inside a story'],
  ])('rejects %s with an actionable message', (_name, raw, message) => {
    const result = parseOwnStoriesMarkdown(raw);
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues.some((i) => i.message.includes(message))).toBe(true);
  });

  it('points to the story and line of each problem', () => {
    const result = parseOwnStoriesMarkdown(
      `${story(1)}\n${story(2).replace('- When: something happens', '')}`,
    );
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.issues[0]?.story).toBe('HU-2');
    expect(result.issues[0]?.line).toBeGreaterThan(5);
  });

  it('rejects files over the size cap before parsing', () => {
    const result = parseOwnStoriesMarkdown('x'.repeat(OWN_STORIES_FILE_MAX_BYTES + 1));
    expect(result.ok).toBe(false);
  });

  it('rejects control characters', () => {
    expect(parseOwnStoriesMarkdown(story(1).replace('useful', 'use\u0007ful')).ok).toBe(false);
  });
});

describe('stories in hiremind.yml', () => {
  const inline = [
    {
      id: 'HU-1',
      title: 'Restock a book',
      description: 'As a clerk I want to add stock to a book.',
      criteria: [
        { given: 'book 1 has stock 5', when: 'POST /books/1/restock 3', then: '200 and stock 8' },
      ],
    },
  ];

  it('keeps old configs on the AI level', () => {
    expect(ownChallengeLevel(hiremindConfigSchema.parse(config))).toBe('ai');
  });

  it('accepts a markdown path or an inline list (level own_stories)', () => {
    const withPath = hiremindConfigSchema.parse({ ...config, stories: 'docs/historias.md' });
    expect(ownChallengeLevel(withPath)).toBe('own_stories');
    const withList = hiremindConfigSchema.parse({ ...config, stories: inline });
    expect(ownChallengeLevel(withList)).toBe('own_stories');
  });

  it('converts inline stories verbatim into challenge stories', () => {
    const parsed = hiremindConfigSchema.parse({ ...config, stories: inline });
    if (typeof parsed.stories !== 'object') throw new Error('expected a list');
    expect(ownStoriesFromInput(parsed.stories)).toEqual([
      {
        key: 'HU-1',
        title: 'Restock a book',
        narrative: 'As a clerk I want to add stock to a book.',
        difficulty: 'MEDIUM',
        criteria: [
          {
            key: 'AC-1',
            given: 'book 1 has stock 5',
            when: 'POST /books/1/restock 3',
            then: '200 and stock 8',
          },
        ],
      },
    ]);
  });

  it.each([
    ['a path outside the repo', '../stories.md'],
    ['an absolute path', '/etc/stories.md'],
    ['a non-markdown file', 'docs/stories.txt'],
    ['an empty list', []],
    [
      'six stories',
      Array.from({ length: 6 }, (_, i) => ({ ...inline[0], id: `HU-${String(i + 1)}` })),
    ],
    ['ids out of order', [{ ...inline[0], id: 'HU-2' }]],
    ['unknown keys', [{ ...inline[0], points: 5 }]],
    ['HTML in a title', [{ ...inline[0], title: '<img src=x onerror=alert(1)>' }]],
    ['a story without criteria', [{ ...inline[0], criteria: [] }]],
    ['a very long description', [{ ...inline[0], description: 'x'.repeat(601) }]],
  ])('rejects %s', (_name, stories) => {
    expect(hiremindConfigSchema.safeParse({ ...config, stories }).success).toBe(false);
  });
});
