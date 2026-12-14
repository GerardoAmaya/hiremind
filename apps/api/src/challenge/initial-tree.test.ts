import { describe, expect, it } from 'vitest';
import { buildInitialTree, treeDigest } from './initial-tree.js';

const file = (path: string, content: string) => ({
  path,
  content: Buffer.from(content),
  executable: false,
});

describe('buildInitialTree', () => {
  const base = [
    file('package.json', '{}'),
    file('src/server.js', 'ok'),
    file('hiremind-tests/books.test.mjs', 'HIDDEN_TEST_MARKER'),
    file('CHALLENGE.md', 'old'),
  ];

  it('keeps hidden tests out of the tree by construction', () => {
    const tree = buildInitialTree({
      base,
      config: { hidden_tests: 'hiremind-tests' },
      challengeMarkdown: '# Challenge',
    });
    expect(tree.map((f) => f.path).sort()).toEqual([
      'CHALLENGE.md',
      'package.json',
      'src/server.js',
    ]);
    expect(tree.some((f) => f.content.toString().includes('HIDDEN_TEST_MARKER'))).toBe(false);
    expect(tree.find((f) => f.path === 'CHALLENGE.md')?.content.toString()).toBe('# Challenge');
  });

  it('applies the QA app over the template and never lets the input carry a reference solution', () => {
    const tree = buildInitialTree({
      base: [file('src/app.js', 'template'), file('README.md', 'r')],
      overlay: [{ path: 'src/app.js', content: 'buggy app' }],
      challengeMarkdown: 'md',
    });
    expect(tree.find((f) => f.path === 'src/app.js')?.content.toString()).toBe('buggy app');
    expect(tree).toHaveLength(3);
  });

  it('digests content and paths, so an unchanged tree needs no new commit', () => {
    const a = buildInitialTree({ base, challengeMarkdown: 'x' });
    const b = buildInitialTree({ base: [...base].reverse(), challengeMarkdown: 'x' });
    expect(treeDigest(a)).toBe(treeDigest(b));
    expect(treeDigest(a)).not.toBe(treeDigest(buildInitialTree({ base, challengeMarkdown: 'y' })));
  });
});
