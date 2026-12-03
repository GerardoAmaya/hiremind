// Sincroniza un árbol de archivos local con la rama por defecto de un repo de GitHub usando la
// API de Git Data (blobs -> tree -> commit -> ref). Idempotente: si el árbol no cambió, no crea
// commit. Solo habla con api.github.com y nunca imprime el token.
import { readdir, readFile, stat } from 'node:fs/promises';
import path from 'node:path';

const API = 'https://api.github.com';
const NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;

export function requireToken() {
  const token = process.env.GITHUB_TOKEN;
  if (!token) {
    console.error('GITHUB_TOKEN (GitHub App installation token) is required');
    process.exit(2);
  }
  return token;
}

export function requireName(value, label) {
  if (!NAME_RE.test(value)) {
    console.error(`invalid ${label}`);
    process.exit(2);
  }
  return value;
}

export function createClient(token) {
  return async function gh(method, route, body) {
    const res = await fetch(`${API}${route}`, {
      method,
      redirect: 'error',
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'hiremind-runner-publisher',
        ...(body ? { 'content-type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`GitHub API ${method} ${route} -> ${res.status}`);
    return res.status === 204 ? {} : res.json();
  };
}

/** Lista archivos bajo `root` (rutas con /), saltando node_modules y artefactos locales. */
export async function listFiles(
  root,
  skip = new Set(['node_modules', '.git', 'dist', 'coverage']),
) {
  const out = [];
  async function walk(dir) {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (skip.has(entry.name) || entry.name === '.DS_Store') continue;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full);
      else if (entry.isFile()) out.push(path.relative(root, full).split(path.sep).join('/'));
    }
  }
  await walk(root);
  return out.sort();
}

/** Asegura que el repo exista (privado) en la organización. */
export async function ensureRepo(gh, org, name, extra = {}) {
  const existing = await gh('GET', `/repos/${org}/${name}`);
  if (existing) return existing;
  console.warn(`creating ${org}/${name}`);
  return gh('POST', `/orgs/${org}/repos`, { name, private: true, auto_init: true, ...extra });
}

/**
 * Reemplaza el contenido de la rama por defecto con `files` ({ path, absPath, mode? }).
 * Los archivos que ya no están se borran (el árbol se crea sin base).
 */
export async function syncTree(gh, org, name, files, message) {
  const repo = await gh('GET', `/repos/${org}/${name}`);
  if (!repo) throw new Error('repo not found');
  const branch = repo.default_branch;
  const ref = await gh('GET', `/repos/${org}/${name}/git/ref/heads/${branch}`);
  const parentSha = ref?.object?.sha;
  const parent = parentSha
    ? await gh('GET', `/repos/${org}/${name}/git/commits/${parentSha}`)
    : null;

  const tree = [];
  for (const f of files) {
    const content = await readFile(f.absPath);
    const info = await stat(f.absPath);
    const blob = await gh('POST', `/repos/${org}/${name}/git/blobs`, {
      content: content.toString('base64'),
      encoding: 'base64',
    });
    tree.push({
      path: f.path,
      mode: f.mode ?? (info.mode & 0o111 ? '100755' : '100644'),
      type: 'blob',
      sha: blob.sha,
    });
  }
  const newTree = await gh('POST', `/repos/${org}/${name}/git/trees`, { tree });
  if (parent && parent.tree.sha === newTree.sha) {
    console.warn(`${org}/${name}: up to date`);
    return { changed: false };
  }
  const commit = await gh('POST', `/repos/${org}/${name}/git/commits`, {
    message,
    tree: newTree.sha,
    parents: parentSha ? [parentSha] : [],
  });
  if (parentSha) {
    await gh('PATCH', `/repos/${org}/${name}/git/refs/heads/${branch}`, {
      sha: commit.sha,
      force: false,
    });
  } else {
    await gh('POST', `/repos/${org}/${name}/git/refs`, {
      ref: `refs/heads/${branch}`,
      sha: commit.sha,
    });
  }
  console.warn(`${org}/${name}: ${commit.sha.slice(0, 12)} pushed to ${branch}`);
  return { changed: true };
}
