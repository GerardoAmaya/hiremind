import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import PDFDocument from 'pdfkit';
import type { Language, ReportFinding, ReportView, Verdict } from '@hiremind/shared';

/**
 * Exportación del informe a PDF en el servidor (pdfkit, sin navegador: la imagen de Cloud Run
 * sigue liviana). Tipografías IBM Plex (SIL OFL 1.1, ver assets/fonts/OFL-IBM-Plex.txt)
 * incrustadas. Sin JavaScript, acciones ni enlaces externos: solo texto y formas.
 */

const FONT_DIR = resolve(import.meta.dirname, '../../assets/fonts');
const FONTS = {
  sans: 'IBMPlexSans-Regular.woff',
  sansBold: 'IBMPlexSans-SemiBold.woff',
  condensed: 'IBMPlexSansCondensed-SemiBold.woff',
  mono: 'IBMPlexMono-Regular.woff',
} as const;
type FontName = keyof typeof FONTS;

let fontCache: Record<FontName, Buffer> | undefined;
function fonts(): Record<FontName, Buffer> {
  fontCache ??= Object.fromEntries(
    Object.entries(FONTS).map(([name, file]) => [name, readFileSync(resolve(FONT_DIR, file))]),
  ) as Record<FontName, Buffer>;
  return fontCache;
}

// Paleta Mission Control en versión imprimible (fondo claro): grafito, ámbar y cian.
const INK = '#1b1f24';
const MUTED = '#5b6470';
const RULE = '#d5d9df';
const AMBER = '#b26b00';
const CYAN = '#00708a';

export interface PdfAdjustment {
  target: string;
  fromScore: number | null;
  toScore: number | null;
  fromVerdict: string | null;
  toVerdict: string | null;
  reason: string;
  createdAt: Date;
  actor: { name: string } | null;
}

export interface ReportPdfInput {
  organizationName: string;
  view: ReportView;
  adjustments: readonly PdfAdjustment[];
  generatedAt?: Date;
}

const TEXT: Record<
  Language,
  {
    title: string;
    organization: string;
    candidate: string;
    job: string;
    language: string;
    generated: string;
    score: string;
    verdict: string;
    noVerdict: string;
    review: string;
    parts: string;
    part: string;
    weight: string;
    effective: string;
    value: string;
    status: string;
    adjusted: string;
    renormalized: string;
    justification: string;
    strengths: string;
    concerns: string;
    evidence: string;
    adjustments: string;
    none: string;
    purged: string;
    footer: string;
    partNames: Record<string, string>;
    statuses: Record<string, string>;
    verdicts: Record<Verdict, string>;
  }
> = {
  es: {
    title: 'Informe de entrevista',
    organization: 'Empresa',
    candidate: 'Candidato',
    job: 'Vacante',
    language: 'Idioma',
    generated: 'Generado',
    score: 'Puntaje final',
    verdict: 'Veredicto',
    noVerdict: 'Pendiente de revisión humana',
    review: 'Requiere revisión humana',
    parts: 'Puntaje por parte',
    part: 'Parte',
    weight: 'Peso',
    effective: 'Peso efectivo',
    value: 'Puntaje',
    status: 'Estado',
    adjusted: 'ajustado',
    renormalized: 'Faltan partes: los pesos se repartieron entre las disponibles.',
    justification: 'Justificación',
    strengths: 'Fortalezas',
    concerns: 'Preocupaciones',
    evidence: 'Evidencia',
    adjustments: 'Ajustes manuales',
    none: 'Ninguno',
    purged:
      'Los datos del candidato se borraron según la política de retención; las citas se retiraron.',
    footer: 'HireMind AI · documento confidencial',
    partNames: {
      behavioral: 'Conductual',
      tests: 'Reto (tests)',
      review: 'Reto (calidad)',
      defense: 'Defensa',
      technical: 'Entrevista técnica',
      verdict: 'Veredicto',
    },
    statuses: { ok: 'completa', partial: 'parcial', missing: 'sin datos' },
    verdicts: {
      STRONG_HIRE: 'Contratar (fuerte)',
      HIRE: 'Contratar',
      NO_HIRE: 'No contratar',
      STRONG_NO_HIRE: 'No contratar (fuerte)',
    },
  },
  en: {
    title: 'Interview report',
    organization: 'Organization',
    candidate: 'Candidate',
    job: 'Job',
    language: 'Language',
    generated: 'Generated',
    score: 'Final score',
    verdict: 'Verdict',
    noVerdict: 'Pending human review',
    review: 'Needs human review',
    parts: 'Score by part',
    part: 'Part',
    weight: 'Weight',
    effective: 'Effective',
    value: 'Score',
    status: 'Status',
    adjusted: 'adjusted',
    renormalized: 'Some parts are missing: their weight was spread over the available ones.',
    justification: 'Justification',
    strengths: 'Strengths',
    concerns: 'Concerns',
    evidence: 'Evidence',
    adjustments: 'Manual adjustments',
    none: 'None',
    purged: 'Candidate data was deleted under the retention policy; quotes were removed.',
    footer: 'HireMind AI · confidential document',
    partNames: {
      behavioral: 'Behavioral',
      tests: 'Challenge (tests)',
      review: 'Challenge (quality)',
      defense: 'Defense',
      technical: 'Technical interview',
      verdict: 'Verdict',
    },
    statuses: { ok: 'complete', partial: 'partial', missing: 'no data' },
    verdicts: {
      STRONG_HIRE: 'Strong hire',
      HIRE: 'Hire',
      NO_HIRE: 'No hire',
      STRONG_NO_HIRE: 'Strong no hire',
    },
  },
};

const num = (value: number | null) => (value === null ? '—' : value.toFixed(1));

/** Genera el PDF completo en memoria (unos pocos KB de texto más las fuentes subconjunto). */
export function renderReportPdf(input: ReportPdfInput): Promise<Buffer> {
  const { view } = input;
  const t = TEXT[view.language];
  const generatedAt = input.generatedAt ?? new Date();
  const doc = new PDFDocument({
    size: 'A4',
    margin: 50,
    bufferPages: true,
    // Sin PII en los metadatos: solo el id de la entrevista.
    info: {
      Title: `HireMind report ${view.interviewId}`,
      Author: 'HireMind AI',
      Producer: 'HireMind AI',
      Creator: 'HireMind AI',
    },
    lang: view.language,
  });
  const f = fonts();
  for (const [name, data] of Object.entries(f)) doc.registerFont(name, data);

  const chunks: Buffer[] = [];
  doc.on('data', (chunk: Buffer) => chunks.push(chunk));
  const done = new Promise<Buffer>((resolveDone, reject) => {
    doc.on('end', () => {
      resolveDone(Buffer.concat(chunks));
    });
    doc.on('error', reject);
  });

  const width = doc.page.width - 100;
  const heading = (text: string) => {
    doc.moveDown(0.8);
    doc
      .font('condensed')
      .fontSize(13)
      .fillColor(AMBER)
      .text(text.toUpperCase(), { characterSpacing: 0.6 });
    const y = doc.y + 2;
    doc
      .moveTo(50, y)
      .lineTo(50 + width, y)
      .lineWidth(0.5)
      .strokeColor(RULE)
      .stroke();
    doc.moveDown(0.4);
  };
  const field = (label: string, value: string) => {
    doc.font('sansBold').fontSize(9).fillColor(MUTED).text(`${label}: `, { continued: true });
    doc.font('sans').fillColor(INK).text(value);
  };

  // Cabecera.
  doc.font('condensed').fontSize(22).fillColor(INK).text(t.title);
  doc.moveDown(0.3);
  field(t.organization, input.organizationName);
  field(t.candidate, view.candidate.name);
  field(t.job, `${view.job.title} (${view.job.level})`);
  field(t.generated, generatedAt.toISOString().replace('T', ' ').slice(0, 16) + ' UTC');
  doc.font('mono').fontSize(7).fillColor(MUTED).text(`ID ${view.interviewId}`);

  // Puntaje y veredicto.
  heading(`${t.score} · ${t.verdict}`);
  doc.font('condensed').fontSize(28).fillColor(INK).text(num(view.score), { continued: true });
  doc.font('sans').fontSize(11).fillColor(MUTED).text(' / 100');
  doc
    .font('sansBold')
    .fontSize(13)
    .fillColor(view.verdict === null ? MUTED : CYAN)
    .text(view.verdict === null ? t.noVerdict : t.verdicts[view.verdict]);
  if (view.needsHumanReview) doc.font('sans').fontSize(9).fillColor(AMBER).text(t.review);
  if (view.dataPurgedAt !== null) doc.font('sans').fontSize(8).fillColor(MUTED).text(t.purged);

  // Partes.
  heading(t.parts);
  const cols = [0, 170, 240, 330, 410];
  const row = (cells: string[], font: FontName, color: string) => {
    const y = doc.y;
    cells.forEach((cell, i) => {
      doc
        .font(font)
        .fontSize(9)
        .fillColor(color)
        .text(cell, 50 + (cols[i] ?? 0), y, {
          width: (cols[i + 1] ?? width) - (cols[i] ?? 0) - 6,
          lineBreak: false,
        });
    });
    doc.x = 50;
    doc.y = y + 15;
  };
  row([t.part, t.weight, t.effective, t.value, t.status], 'sansBold', MUTED);
  for (const part of view.parts) {
    row(
      [
        t.partNames[part.key] ?? part.key,
        `${String(part.weight)}%`,
        `${part.effectiveWeight.toFixed(1)}%`,
        part.adjusted
          ? `${num(part.score)} (${t.adjusted}; ${num(part.computedScore)})`
          : num(part.score),
        t.statuses[part.status] ?? part.status,
      ],
      'sans',
      INK,
    );
  }
  if (view.renormalized) doc.font('sans').fontSize(8).fillColor(MUTED).text(t.renormalized, 50);

  // Narrativa.
  if (view.narrative !== null) {
    heading(t.justification);
    for (const paragraph of view.narrative.justification.split(/\n{2,}/)) {
      doc.font('sans').fontSize(10).fillColor(INK).text(paragraph.trim(), { width, align: 'left' });
      doc.moveDown(0.4);
    }
    const findings = (title: string, items: readonly ReportFinding[]) => {
      if (items.length === 0) return;
      heading(title);
      items.forEach((item, i) => {
        doc
          .font('sansBold')
          .fontSize(10)
          .fillColor(INK)
          .text(`${String(i + 1)}. ${item.title}`, { width });
        doc.font('sans').fontSize(9.5).fillColor(INK).text(item.detail, { width });
        for (const e of item.evidence) {
          const quote = 'quote' in e.ref && e.ref.quote.length > 0 ? ` — “${e.ref.quote}”` : '';
          doc
            .font('mono')
            .fontSize(7.5)
            .fillColor(MUTED)
            .text(`${t.evidence}: ${e.label}${quote}`, { width, indent: 10 });
        }
        doc.moveDown(0.4);
      });
    };
    findings(t.strengths, view.narrative.strengths);
    findings(t.concerns, view.narrative.concerns);
  }

  // Ajustes.
  heading(t.adjustments);
  if (input.adjustments.length === 0) {
    doc.font('sans').fontSize(9).fillColor(MUTED).text(t.none);
  }
  for (const a of input.adjustments) {
    const target = t.partNames[a.target] ?? a.target;
    const change =
      a.target === 'verdict'
        ? `${a.fromVerdict ?? '—'} → ${a.toVerdict ?? '—'}`
        : `${num(a.fromScore)} → ${num(a.toScore)}`;
    doc
      .font('sansBold')
      .fontSize(9)
      .fillColor(INK)
      .text(`${a.createdAt.toISOString().slice(0, 16).replace('T', ' ')} · ${target}: ${change}`, {
        width,
      });
    doc
      .font('sans')
      .fontSize(9)
      .fillColor(MUTED)
      .text(`${a.actor?.name ?? '—'}: ${a.reason}`, { width });
    doc.moveDown(0.3);
  }

  // Pie en cada página.
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i += 1) {
    doc.switchToPage(i);
    const bottom = doc.page.height - 35;
    doc.page.margins.bottom = 0;
    doc
      .font('sans')
      .fontSize(7)
      .fillColor(MUTED)
      .text(`${t.footer} · ${String(i + 1)}/${String(range.count)}`, 50, bottom, {
        width,
        align: 'center',
        lineBreak: false,
      });
  }
  doc.end();
  return done;
}
