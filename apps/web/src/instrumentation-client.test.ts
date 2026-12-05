import { describe, expect, it } from 'vitest';
import { globalConfig } from 'zod/v4/core';
import { z } from 'zod';

describe('instrumentation-client', () => {
  it('turns on jitless for the same global config that z uses (no eval under the CSP)', async () => {
    await import('./instrumentation-client');
    expect(globalConfig.jitless).toBe(true);
    // Validar sigue funcionando en modo jitless.
    expect(z.strictObject({ a: z.string() }).safeParse({ a: 'x' }).success).toBe(true);
  });
});
