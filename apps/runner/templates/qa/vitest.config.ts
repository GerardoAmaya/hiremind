import { defineConfig } from 'vitest/config';

// Your tests talk to a running instance of the service over HTTP (black box), never to its code.
// Start it with `npm start` and run `npm test`; CHALLENGE_BASE_URL defaults to the local server.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    // One shared server: run test files one after another.
    fileParallelism: false,
    testTimeout: 15_000,
    env: {
      CHALLENGE_BASE_URL: process.env.CHALLENGE_BASE_URL ?? 'http://127.0.0.1:3000',
    },
  },
});
