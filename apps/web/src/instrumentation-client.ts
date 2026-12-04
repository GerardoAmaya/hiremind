import { z } from 'zod';

// Corre antes que el código de la app en el navegador. Zod 4 prueba `new Function('')` para
// compilar validadores (JIT); con la CSP estricta (sin 'unsafe-eval') esa prueba es una violación
// de script-src. En modo jitless valida igual, sin eval y sin violaciones.
z.config({ jitless: true });
