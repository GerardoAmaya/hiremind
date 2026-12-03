import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// The UI lives in src/web and is built to dist/web, which the Fastify server serves at "/".
export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: {
    outDir: '../../dist/web',
    emptyOutDir: true,
    sourcemap: true,
  },
});
