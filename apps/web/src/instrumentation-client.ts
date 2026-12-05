import { config } from 'zod/v4/core';

// Corre antes que el código de la app en el navegador. Zod 4 prueba `new Function('')` para
// compilar validadores (JIT); con la CSP estricta (sin 'unsafe-eval') esa prueba es una violación
// de script-src. En modo jitless valida igual, sin eval y sin violaciones.
// Se importa solo `config` del núcleo (la misma configuración global que usa `z`): así el arranque
// de cada página no carga zod entero; las páginas que validan lo traen en sus propios chunks.
config({ jitless: true });
