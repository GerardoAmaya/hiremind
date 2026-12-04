# HireMind AI · Guion del video demo (2:30)

Formato: grabación de pantalla 1920×1080 en tema oscuro, voz en off en español y subtítulos en inglés. Todo se graba sobre el demo público (<https://hiremind-gamaya.vercel.app>) para que cualquiera pueda repetirlo.

| Tiempo | En pantalla | Narración |
| --- | --- | --- |
| 0:00–0:12 | Landing: titular, la entrevista de ejemplo corriendo en el panel de la derecha. | "Contratar desarrolladores con una prueba de código por correo ya no dice mucho. HireMind conduce la entrevista técnica completa, con IA, y entrega un veredicto con evidencia." |
| 0:12–0:25 | Clic en **Probar el demo**. Aparece la consola de la empresa demo con el banner y el recorrido guiado; se avanza con las flechas del teclado. | "Sin registrarse: el demo abre una empresa de ejemplo con vacantes, candidatos y una entrevista ya calificada. El recorrido se maneja con el teclado." |
| 0:25–0:45 | Asistente de vacante: categoría Ingeniería, plantilla API, pesos 20/30/25/25. Pantalla del reto en estado *validado* con las 3 HUs. | "El reclutador crea la vacante y la IA genera tres historias de usuario con sus tests ocultos. Ningún reto se publica sin probar que sus tests pasan con una solución de referencia y fallan con la plantilla vacía." |
| 0:45–1:05 | Sala conductual: avatar 3D de Lucía hablando, subtítulos, medidor de audio del candidato en cian. | "El candidato entra con un magic link, acepta la grabación y conversa por voz con Lucía, la reclutadora. Es voz a voz real con Gemini Live; la evaluación se hace después, con la transcripción completa." |
| 1:05–1:25 | Pantalla del reto: temporizador, pushes llegando en vivo con hora de recepción; luego "Calificando" con la terminal en vivo. | "El reto dura una hora en un repo privado. Cada push llega por webhook y lo que vale es la hora en que llegó, no la del commit, que se puede falsificar. Al vencer, el candidato pierde la escritura y los tests ocultos corren en GitHub Actions." |
| 1:25–1:45 | Code review: visor de diff con comentarios en línea y severidad. | "La IA revisa solo el diff, y el sistema descarta cualquier comentario que cite una línea que no existe. Sin evidencia, no hay puntaje." |
| 1:45–2:00 | Sala de defensa: avatar de Jason a la izquierda, editor a la derecha resaltando líneas mientras pregunta. | "En la defensa, Jason, el jefe técnico, pregunta sobre el código del propio candidato y resalta en el editor las líneas de las que habla." |
| 2:00–2:15 | Informe: puntaje ponderado, veredicto, franja de 4 rondas; clic en una cita que salta al minuto del audio. | "El informe junta todo: puntaje ponderado, veredicto y cada afirmación enlazada a su evidencia, sea una línea de código, un test o un minuto del audio." |
| 2:15–2:25 | Corte rápido: selector de categorías (QA, Producto, RRHH, Contabilidad, Auditoría) y el informe de seguridad OWASP en verde. | "El mismo motor evalúa puestos que no son de código. Y debajo hay aislamiento por empresa con RLS, una batería OWASP en cada PR y un costo cercano a cero." |
| 2:25–2:30 | Logo y URL del demo y del repositorio. | "HireMind AI. Pruébalo en el link." |

## Notas de grabación

- Para la toma del reto, usa el reto de ejemplo del demo: sus pushes y su calificación ya están cargados, así que no se gasta IA ni minutos de Actions.
- Antes de grabar, desactiva las notificaciones y usa un perfil de navegador limpio (sin extensiones en la barra).
- El cursor resaltado y los atajos visibles (flechas, Escape, Cmd+K) refuerzan que la app se maneja con el teclado.
- Música de fondo baja y sin letra. Debe sonar el audio real del avatar en la toma de la sala conductual (0:45–1:05).
