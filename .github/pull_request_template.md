## Qué construye este PR

## Cómo se probó

## Checklist OWASP

- [ ] Autorización por objeto (anti-BOLA) con test, si hay endpoints nuevos
- [ ] Toda entrada validada en lista blanca (body, query, params, headers, webhooks, respuestas de IA)
- [ ] Sin SQL ni comandos de shell concatenados; sin `$queryRawUnsafe`
- [ ] Sin secretos ni datos personales en logs; errores sin stack trace al cliente
- [ ] Rate limiting en endpoints sensibles (login, magic link, IA, webhooks)
- [ ] `pnpm audit` sin hallazgos altos
