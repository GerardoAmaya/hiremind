// Configuración fija de los tests ocultos. Vive en la imagen del runner: el candidato no la toca.
// Los tests se montan en /runner/tests (solo lectura) y el resultado JSON sale a /out.
export default {
  root: '/runner/tests',
  cacheDir: '/tmp/vite',
  test: {
    include: ['**/*.test.ts'],
    // Archivos en serie: los tests ocultos comparten una sola API en marcha.
    fileParallelism: false,
    testTimeout: 15_000,
    hookTimeout: 15_000,
    reporters: ['default', 'json'],
    outputFile: { json: '/out/results.json' },
    watch: false,
  },
};
