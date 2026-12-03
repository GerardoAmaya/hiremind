#!/usr/bin/env node
// Crea la GitHub App de retos con el flujo "App Manifest" e instala la App en la organización.
//
// Uso:  node scripts/github-app-setup.mjs <org> [apiPublicUrl]
//   1. Abre http://localhost:3999 en el navegador (con sesión de GitHub de la cuenta dueña de la org).
//   2. GitHub muestra la App ya configurada: "Create GitHub App".
//   3. Luego "Install" en la organización.
// Las credenciales se escriben directo en .env (nunca se imprimen): GITHUB_APP_ID,
// GITHUB_APP_PRIVATE_KEY (PEM en base64), GITHUB_WEBHOOK_SECRET, GITHUB_ORG,
// GITHUB_APP_INSTALLATION_ID y GITHUB_RUNNER_REPO.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ORG = process.argv[2];
const API_PUBLIC_URL = process.argv[3] ?? 'https://hiremind-api-426020600160.us-central1.run.app';
if (!ORG || !/^[A-Za-z0-9-]{1,39}$/.test(ORG)) {
  console.error('Uso: node scripts/github-app-setup.mjs <org> [apiPublicUrl]');
  process.exit(1);
}

const PORT = 3999;
const BASE = `http://localhost:${PORT}`;
const ENV_PATH = join(dirname(fileURLToPath(import.meta.url)), '..', '.env');
const state = randomBytes(16).toString('hex');

const manifest = {
  // Los nombres de Apps son únicos en todo GitHub (máx. 34); se puede editar en la pantalla de GitHub.
  name: 'HireMind Challenges',
  url: 'https://hiremind-gamaya.vercel.app',
  description:
    'Creates private challenge repositories for HireMind candidates and runs hidden tests.',
  public: false,
  redirect_url: `${BASE}/created`,
  setup_url: `${BASE}/installed`,
  hook_attributes: { url: `${API_PUBLIC_URL}/v1/webhooks/github`, active: true },
  // Mínimo privilegio: crear repos y colaboradores (administration), escribir CHALLENGE.md
  // (contents), disparar el workflow del runner (actions). Eventos: push y cambios de miembros.
  default_permissions: {
    administration: 'write',
    contents: 'write',
    actions: 'write',
    metadata: 'read',
  },
  default_events: ['push', 'member'],
};

// Reemplaza o agrega claves en .env sin tocar el resto y sin imprimir valores.
function setEnv(values) {
  let text = existsSync(ENV_PATH) ? readFileSync(ENV_PATH, 'utf8') : '';
  for (const [k, v] of Object.entries(values)) {
    const line = `${k}=${v}`;
    const re = new RegExp(`^${k}=.*$`, 'm');
    text = re.test(text) ? text.replace(re, () => line) : `${text.replace(/\n?$/, '\n')}${line}\n`;
  }
  writeFileSync(ENV_PATH, text, { mode: 0o600 });
  console.log(`.env actualizado: ${Object.keys(values).join(', ')}`);
}

const escapeHtml = (s) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const page = (body) =>
  `<!doctype html><meta charset="utf-8"><title>HireMind · GitHub App</title>` +
  `<body style="font-family:system-ui;background:#16181b;color:#e8e6e1;padding:48px;max-width:640px">${body}</body>`;

let slug = null;

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', BASE);
  try {
    if (url.pathname === '/') {
      const action = `https://github.com/organizations/${ORG}/settings/apps/new?state=${state}`;
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        page(
          `<h1>Crear la GitHub App en <code>${escapeHtml(ORG)}</code></h1>` +
            `<p>Webhook: <code>${escapeHtml(manifest.hook_attributes.url)}</code></p>` +
            `<form method="post" action="${escapeHtml(action)}">` +
            `<input type="hidden" name="manifest" value="${escapeHtml(JSON.stringify(manifest))}">` +
            `<button style="font-size:18px;padding:12px 20px;background:#f5a524;border:0;cursor:pointer">Continuar a GitHub →</button></form>`,
        ),
      );
      return;
    }
    if (url.pathname === '/created') {
      if (url.searchParams.get('state') !== state) throw new Error('state inválido');
      const code = url.searchParams.get('code') ?? '';
      if (!/^[A-Za-z0-9]{1,100}$/.test(code)) throw new Error('code inválido');
      const r = await fetch(`https://api.github.com/app-manifests/${code}/conversions`, {
        method: 'POST',
        headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      });
      if (!r.ok) throw new Error(`conversión falló (${r.status})`);
      const app = await r.json();
      slug = app.slug;
      setEnv({
        GITHUB_ORG: ORG,
        GITHUB_APP_ID: String(app.id),
        GITHUB_APP_PRIVATE_KEY: Buffer.from(app.pem, 'utf8').toString('base64'),
        GITHUB_WEBHOOK_SECRET: app.webhook_secret,
        GITHUB_RUNNER_REPO: `${ORG}/runner`,
      });
      res.writeHead(302, { location: `https://github.com/apps/${slug}/installations/new` });
      res.end();
      return;
    }
    if (url.pathname === '/installed') {
      const id = url.searchParams.get('installation_id') ?? '';
      if (!/^\d{1,15}$/.test(id)) throw new Error('installation_id inválido');
      setEnv({ GITHUB_APP_INSTALLATION_ID: id });
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end(
        page(
          `<h1>Listo ✓</h1><p>La App ${escapeHtml(slug ?? '')} quedó instalada. Puedes cerrar esta pestaña.</p>`,
        ),
      );
      console.log('App creada e instalada. Cerrando.');
      setTimeout(() => server.close(), 500);
      return;
    }
    res.writeHead(404).end();
  } catch (err) {
    res.writeHead(400, { 'content-type': 'text/html' });
    res.end(
      page(
        `<h1>Error</h1><p>${escapeHtml(err instanceof Error ? err.message : 'desconocido')}</p>`,
      ),
    );
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Abre ${BASE} en el navegador para crear la GitHub App en la organización ${ORG}.`);
});
