import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FullResult, Reporter, TestCase, TestResult } from '@playwright/test/reporter';
import { OWASP_CATALOG } from '../security/owasp.js';

/**
 * Reporter propio y sin dependencias: junta las pruebas de la batería de seguridad (anotación
 * `owasp`) y escribe un informe legible en Markdown y HTML que mapea cada control a sus IDs del
 * OWASP Top 10 (2021) y del OWASP API Security Top 10 (2023). Solo se escribe si corrió alguna
 * prueba de seguridad; las journeys E2E no aparecen.
 */
interface Row {
  title: string;
  file: string;
  ids: string[];
  status: TestResult['status'];
  durationMs: number;
  evidence: string[];
  error?: string;
}

const escapeHtml = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const escapeMd = (value: string) => value.replace(/\|/g, '\\|').replace(/\n/g, ' ');

const STATUS_LABEL: Record<TestResult['status'], string> = {
  passed: 'PASS',
  failed: 'FAIL',
  timedOut: 'FAIL (timeout)',
  skipped: 'SKIP',
  interrupted: 'INTERRUPTED',
};

export default class OwaspReporter implements Reporter {
  private readonly rows = new Map<string, Row>();
  private readonly outputDir: string;
  private startedAt = new Date();

  constructor(options: { outputDir?: string } = {}) {
    this.outputDir = resolve(import.meta.dirname, '..', options.outputDir ?? 'reports');
  }

  onBegin(): void {
    this.startedAt = new Date();
  }

  onTestEnd(test: TestCase, result: TestResult): void {
    const ids = test.annotations
      .filter((a) => a.type === 'owasp' && a.description !== undefined)
      .flatMap((a) => (a.description ?? '').split(',').map((id) => id.trim()))
      .filter((id) => id.length > 0);
    if (ids.length === 0) return;
    const evidence = result.annotations
      .filter((a) => a.type === 'evidence' && a.description !== undefined)
      .map((a) => a.description ?? '');
    // El último intento gana (reintentos del CI).
    this.rows.set(test.id, {
      title: test.titlePath().slice(3).join(' › ') || test.title,
      file: test.location.file.split('/security/').at(-1) ?? test.location.file,
      ids,
      status: result.status,
      durationMs: result.duration,
      evidence,
      ...(result.error?.message === undefined
        ? {}
        : { error: result.error.message.split('\n').slice(0, 6).join('\n') }),
    });
  }

  onEnd(result: FullResult): void {
    if (this.rows.size === 0) return;
    const rows = [...this.rows.values()];
    mkdirSync(this.outputDir, { recursive: true });
    writeFileSync(resolve(this.outputDir, 'security-report.md'), this.markdown(rows, result));
    writeFileSync(resolve(this.outputDir, 'security-report.html'), this.html(rows, result));
  }

  /** Cobertura por ID: cuántos controles lo prueban y si todos pasaron. */
  private coverage(rows: Row[]) {
    return Object.entries(OWASP_CATALOG).map(([id, name]) => {
      const checks = rows.filter((r) => r.ids.includes(id));
      const failed = checks.filter((r) => r.status !== 'passed' && r.status !== 'skipped');
      return { id, name, checks: checks.length, failed: failed.length };
    });
  }

  private summary(rows: Row[]) {
    const passed = rows.filter((r) => r.status === 'passed').length;
    const skipped = rows.filter((r) => r.status === 'skipped').length;
    return { total: rows.length, passed, skipped, failed: rows.length - passed - skipped };
  }

  private markdown(rows: Row[], result: FullResult): string {
    const s = this.summary(rows);
    const lines = [
      '# HireMind · Batería de seguridad (OWASP Top 10 2021 + API Security Top 10 2023)',
      '',
      `Fecha: ${this.startedAt.toISOString()} · Resultado: **${result.status.toUpperCase()}** · ` +
        `${String(s.passed)}/${String(s.total)} controles PASS, ${String(s.failed)} FAIL, ${String(s.skipped)} SKIP`,
      '',
      '## Cobertura por categoría',
      '',
      '| ID | Categoría | Controles | Estado |',
      '| --- | --- | --- | --- |',
      ...this.coverage(rows).map(
        (c) =>
          `| ${c.id} | ${c.name} | ${String(c.checks)} | ${
            c.checks === 0 ? 'sin prueba automatizada' : c.failed > 0 ? 'FAIL' : 'PASS'
          } |`,
      ),
      '',
      '## Controles',
      '',
      '| Estado | Control | OWASP | Evidencia |',
      '| --- | --- | --- | --- |',
      ...rows.map(
        (r) =>
          `| ${STATUS_LABEL[r.status]} | ${escapeMd(r.title)} | ${r.ids.join(', ')} | ${escapeMd(
            [...r.evidence, r.error ?? ''].filter(Boolean).join(' · '),
          )} |`,
      ),
      '',
    ];
    return lines.join('\n');
  }

  private html(rows: Row[], result: FullResult): string {
    const s = this.summary(rows);
    const coverage = this.coverage(rows)
      .map(
        (c) => `<tr><td class="mono">${c.id}</td><td>${escapeHtml(c.name)}</td>
<td class="num">${String(c.checks)}</td><td>${
          c.checks === 0
            ? '<span class="tag dim">SIN PRUEBA</span>'
            : c.failed > 0
              ? '<span class="tag fail">✗ FAIL</span>'
              : '<span class="tag pass">✓ PASS</span>'
        }</td></tr>`,
      )
      .join('\n');
    const checks = rows
      .map(
        (r) => `<tr><td>${
          r.status === 'passed'
            ? '<span class="tag pass">✓ PASS</span>'
            : r.status === 'skipped'
              ? '<span class="tag dim">SKIP</span>'
              : '<span class="tag fail">✗ FAIL</span>'
        }</td><td>${escapeHtml(r.title)}<div class="file">${escapeHtml(r.file)}</div></td>
<td class="mono">${r.ids.map(escapeHtml).join('<br>')}</td>
<td>${[...r.evidence.map(escapeHtml), r.error ? `<pre>${escapeHtml(r.error)}</pre>` : '']
          .filter(Boolean)
          .join('<br>')}</td></tr>`,
      )
      .join('\n');
    return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>HireMind · Batería de seguridad OWASP</title>
<style>
:root{color-scheme:dark;--bg:#0B0C0E;--panel:#121418;--border:#2A2F38;--text:#ECEDEE;--text2:#B7BCC6;--amber:#FFB224;--pass:#3DDC97;--fail:#FF6B6B}
body{margin:0;background:var(--bg);color:var(--text);font:15px/1.5 "IBM Plex Sans",system-ui,sans-serif;padding:32px}
h1{font-family:"IBM Plex Sans Condensed",system-ui,sans-serif;font-size:28px;margin:0 0 4px}
h2{font-size:13px;letter-spacing:.12em;text-transform:uppercase;color:var(--amber);font-family:"IBM Plex Mono",monospace;margin-top:32px}
.meta{color:var(--text2);font-family:"IBM Plex Mono",monospace;font-size:13px}
table{width:100%;border-collapse:collapse;background:var(--panel);border:1px solid var(--border)}
th,td{border-bottom:1px solid var(--border);padding:8px 12px;text-align:left;vertical-align:top}
th{font-family:"IBM Plex Mono",monospace;font-size:12px;text-transform:uppercase;color:var(--text2)}
.mono{font-family:"IBM Plex Mono",monospace;font-size:13px}.num{text-align:right}
.file{color:var(--text2);font-size:12px;font-family:"IBM Plex Mono",monospace}
.tag{font-family:"IBM Plex Mono",monospace;font-size:12px;padding:2px 6px;border:1px solid currentColor;white-space:nowrap}
.pass{color:var(--pass)}.fail{color:var(--fail)}.dim{color:var(--text2)}
pre{white-space:pre-wrap;color:var(--fail);font-size:12px;margin:4px 0 0}
</style></head><body>
<h1>Batería de seguridad · OWASP</h1>
<p class="meta">${escapeHtml(this.startedAt.toISOString())} · resultado ${escapeHtml(result.status.toUpperCase())} · ${String(s.passed)}/${String(s.total)} PASS · ${String(s.failed)} FAIL · ${String(s.skipped)} SKIP</p>
<h2>Cobertura por categoría</h2>
<table><thead><tr><th>ID</th><th>Categoría</th><th>Controles</th><th>Estado</th></tr></thead><tbody>
${coverage}
</tbody></table>
<h2>Controles</h2>
<table><thead><tr><th>Estado</th><th>Control</th><th>OWASP</th><th>Evidencia</th></tr></thead><tbody>
${checks}
</tbody></table>
</body></html>
`;
  }
}
