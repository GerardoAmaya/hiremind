import {
  auditCaseAnswersDraftSchema,
  accountingCaseAnswersDraftSchema,
  hrDeliverableDraftSchema,
  productDeliverableDraftSchema,
} from '@hiremind/shared';

/**
 * Aplana lo que entregó el candidato a un texto con secciones `[título]` para la rúbrica. Se
 * acepta el borrador (forma laxa): un entregable auto-entregado al vencer puede venir incompleto.
 * Los títulos entre corchetes no son texto del candidato (el prompt prohíbe citarlos).
 */

const section = (title: string, body: readonly (string | undefined)[]): string[] => {
  const lines = body.map((b) => (b ?? '').trim()).filter((b) => b.length > 0);
  return lines.length === 0 ? [] : [`[${title}]`, ...lines, ''];
};

export function productDeliverableText(content: unknown): string {
  const parsed = productDeliverableDraftSchema.safeParse(content);
  if (!parsed.success) return '';
  const d = parsed.data;
  const out: string[] = [];
  (d.stories ?? []).forEach((story, i) => {
    out.push(
      ...section(`Story ${String(i + 1)}`, [
        story.title,
        story.narrative,
        ...story.criteria.map((c) => `Given ${c.given} When ${c.when} Then ${c.then}`),
        story.backlogRefs.length > 0 ? `Backlog: ${story.backlogRefs.join(', ')}` : undefined,
        story.estimate === undefined ? undefined : `Estimate: ${story.estimate}`,
      ]),
    );
  });
  out.push(...section('MVP', [d.mvp]));
  out.push(...section('Prioritization rationale', [d.prioritizationRationale]));
  out.push(...section('Out of scope', d.outOfScope ?? []));
  out.push(...section('Risks', d.risks ?? []));
  out.push(...section('Questions for the stakeholder', d.questionsForStakeholder ?? []));
  return out.join('\n').trim();
}

export function hrDeliverableText(content: unknown): string {
  const parsed = hrDeliverableDraftSchema.safeParse(content);
  if (!parsed.success) return '';
  const d = parsed.data;
  const out: string[] = [];
  const profile = d.jobProfile;
  if (profile !== undefined) {
    out.push(...section('Mission', [profile.mission]));
    out.push(...section('Responsibilities', profile.responsibilities ?? []));
    out.push(...section('Requirements', profile.requirements ?? []));
    out.push(...section('Nice to have', profile.niceToHave ?? []));
  }
  (d.scorecard ?? []).forEach((row, i) => {
    out.push(
      ...section(`Scorecard ${String(i + 1)}`, [
        row.competency,
        ...(row.observableIndicators ?? []),
        row.weight === undefined ? undefined : `Weight: ${String(row.weight)}%`,
        ...(row.questions ?? []),
      ]),
    );
  });
  for (const a of d.candidateAssessment ?? []) {
    out.push(
      ...section(`Assessment ${a.profileRef ?? ''}`.trim(), [a.recommendation, a.rationale]),
    );
  }
  (d.actionPlan ?? []).forEach((a, i) => {
    out.push(...section(`Action ${String(i + 1)}`, [a.action, a.rationale]));
  });
  return out.join('\n').trim();
}

/** Contabilidad: la parte redactada es la nota NIIF. */
export function accountingWritingText(content: unknown): string {
  const parsed = accountingCaseAnswersDraftSchema.safeParse(content);
  if (!parsed.success) return '';
  return section('IFRS note', [parsed.data.note]).join('\n').trim();
}

/** Auditoría: la parte redactada son los hallazgos 5C y la justificación de la muestra. */
export function auditWritingText(content: unknown): string {
  const parsed = auditCaseAnswersDraftSchema.safeParse(content);
  if (!parsed.success) return '';
  const d = parsed.data;
  const out: string[] = [...section('Sample justification', [d.sample?.justification])];
  (d.findings ?? []).forEach((f, i) => {
    out.push(
      ...section(`Finding ${String(i + 1)}${f.risk === undefined ? '' : ` (${f.risk})`}`, [
        f.condition === undefined ? undefined : `Condition: ${f.condition}`,
        f.criteria === undefined ? undefined : `Criteria: ${f.criteria}`,
        f.cause === undefined ? undefined : `Cause: ${f.cause}`,
        f.effect === undefined ? undefined : `Effect: ${f.effect}`,
        f.recommendation === undefined ? undefined : `Recommendation: ${f.recommendation}`,
      ]),
    );
  });
  return out.join('\n').trim();
}

/** Tope de filas de BUGS.md que se mandan a la IA. */
export const BUG_REPORT_MAX_ROWS = 50;

/**
 * Filas de datos de las tablas Markdown de BUGS.md: se saltan el encabezado (primera fila de cada
 * tabla), el separador `| --- |` y la fila de ejemplo de la plantilla (`POST /example`).
 */
export function parseBugReportRows(markdown: string): string[] {
  const rows: string[] = [];
  let inTable = false;
  let headerSeen = false;
  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.trim();
    if (!line.startsWith('|')) {
      inTable = false;
      headerSeen = false;
      continue;
    }
    if (!inTable) {
      inTable = true;
      headerSeen = false;
    }
    const cells = line
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split('|')
      .map((c) => c.trim());
    if (cells.every((c) => /^:?-{2,}:?$/.test(c) || c === '')) continue;
    if (!headerSeen) {
      headerSeen = true;
      continue;
    }
    const text = cells.join(' | ');
    if (/POST \/example/.test(text) || cells.every((c) => c === '')) continue;
    rows.push(text.slice(0, 1_200));
    if (rows.length >= BUG_REPORT_MAX_ROWS) break;
  }
  return rows;
}
