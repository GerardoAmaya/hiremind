import {
  CASE_AMOUNT_TOLERANCE,
  type AccountingAnswerKey,
  type AccountingCaseAnswersDraft,
  type AuditAnswerKey,
  type AuditCaseAnswersDraft,
  type CaseAnswerKey,
  type CaseScore,
} from '@hiremind/shared';

/**
 * Calificación determinista de un CASE contra su clave (la usa F5). Función pura: sin base, sin
 * red, sin IA. Acepta la entrega estricta o el borrador entregado al vencer (forma laxa). La parte
 * redactada (nota NIIF, hallazgos 5C) se califica aparte con la rúbrica de IA.
 *
 * Contabilidad: conciliación 50% (por ítem: referencia 50%, tipo 25%, monto 25%) y asientos de
 * ajuste 50% (líneas esperadas por cuenta, lado y monto). Auditoría: excepciones 85% (por
 * desviación: referencia 70%, tipo 30%) y muestra 15% (coherente con la población). Cada
 * referencia reportada que no está en la clave descuenta medio ítem.
 */

const WEIGHTS = {
  ACCOUNTING: { reconciliation: 50, adjustingEntries: 50 },
  AUDIT: { exceptions: 85, sample: 15 },
} as const;

const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const round1 = (n: number) => Math.round(n * 10) / 10;
const near = (a: number | undefined, b: number) =>
  a !== undefined && Number.isFinite(a) && Math.abs(a - b) <= CASE_AMOUNT_TOLERANCE + 1e-9;

/** Código de cuenta al inicio del texto ("6105 Comisiones" -> "6105"). */
export function accountCode(text: string | undefined): string | null {
  const match = /^\s*(\d{3,8})(?!\d)/.exec(text ?? '');
  return match?.[1] ?? null;
}

export type CaseAnswersInput = AccountingCaseAnswersDraft | AuditCaseAnswersDraft;

export function scoreCaseAnswers(key: CaseAnswerKey, answers: CaseAnswersInput): CaseScore {
  return key.kind === 'ACCOUNTING'
    ? scoreAccounting(key, answers as AccountingCaseAnswersDraft)
    : scoreAudit(key, answers as AuditCaseAnswersDraft);
}

function scoreAccounting(key: AccountingAnswerKey, answers: AccountingCaseAnswersDraft): CaseScore {
  const given = answers.reconciliationItems ?? [];
  const known = new Set(key.reconciliationItems.flatMap((i) => i.acceptedRefs));
  const used = new Set<number>();
  const items = key.reconciliationItems.map((item) => {
    const candidates = given
      .map((g, i) => ({ g, i }))
      .filter(({ g, i }) => !used.has(i) && item.acceptedRefs.includes(g.transactionRef));
    // Si hay varias, la que más acierta (tipo y monto) es la que cuenta.
    const best = candidates
      .map((c) => ({
        ...c,
        kind: c.g.kind === item.kind,
        amount: near(c.g.amount, item.amount),
      }))
      .sort((a, b) => Number(b.kind) + Number(b.amount) - (Number(a.kind) + Number(a.amount)))[0];
    if (best !== undefined) used.add(best.i);
    return {
      key: item.errorKey,
      found: best !== undefined,
      kindCorrect: best?.kind ?? false,
      amountCorrect: best?.amount ?? false,
    };
  });
  const falsePositives = given
    .filter((g) => !known.has(g.transactionRef))
    .map((g) => g.transactionRef);
  const n = Math.max(1, key.reconciliationItems.length);
  const earned = items.reduce(
    (s, i) => s + (i.found ? 0.5 : 0) + (i.kindCorrect ? 0.25 : 0) + (i.amountCorrect ? 0.25 : 0),
    0,
  );
  const reconciliation = clamp01((earned - 0.5 * falsePositives.length) / n);

  // Asientos: cada línea esperada se empareja con una línea del candidato (misma cuenta, lado y monto).
  const expected = key.adjustingEntries.flatMap((e) => e.lines);
  const lines = (answers.adjustingEntries ?? []).map((l) => ({
    account: accountCode(l.account),
    debit: l.debit ?? 0,
    credit: l.credit ?? 0,
  }));
  const taken = new Set<number>();
  let matched = 0;
  for (const line of expected) {
    const i = lines.findIndex(
      (l, idx) =>
        !taken.has(idx) &&
        l.account === line.account &&
        (line.debit > 0
          ? near(l.debit, line.debit) && l.credit === 0
          : near(l.credit, line.credit) && l.debit === 0),
    );
    if (i >= 0) {
      taken.add(i);
      matched += 1;
    }
  }
  const extra = lines.length - taken.size;
  const entries =
    expected.length === 0
      ? clamp01(1 - 0.25 * extra)
      : clamp01((matched - 0.5 * extra) / expected.length);

  const w = WEIGHTS.ACCOUNTING;
  return {
    kind: 'ACCOUNTING',
    score: round1(reconciliation * w.reconciliation + entries * w.adjustingEntries),
    parts: [
      { key: 'reconciliation', weight: w.reconciliation, score: reconciliation },
      { key: 'adjustingEntries', weight: w.adjustingEntries, score: entries },
    ],
    detected: items.filter((i) => i.found).length,
    expected: key.reconciliationItems.length,
    falsePositives,
    items,
  };
}

function scoreAudit(key: AuditAnswerKey, answers: AuditCaseAnswersDraft): CaseScore {
  const given = answers.exceptions ?? [];
  const known = new Set(key.deviations.flatMap((d) => d.acceptedRefs));
  const items = key.deviations.map((d) => {
    const hits = given.filter((g) => d.acceptedRefs.includes(g.transactionRef));
    return {
      key: d.deviationKey,
      found: hits.length > 0,
      kindCorrect: hits.some((g) => g.deviationType === d.type),
      // Auditoría no pide montos: cuenta como correcto si encontró la desviación.
      amountCorrect: hits.length > 0,
    };
  });
  const falsePositives = [
    ...new Set(given.filter((g) => !known.has(g.transactionRef)).map((g) => g.transactionRef)),
  ];
  const n = Math.max(1, key.deviations.length);
  const earned = items.reduce((s, i) => s + (i.found ? 0.7 : 0) + (i.kindCorrect ? 0.3 : 0), 0);
  const exceptions = clamp01((earned - 0.5 * falsePositives.length) / n);

  // Muestra coherente: método, tamaño igual a la cantidad de referencias, todas de la población.
  const sample = answers.sample;
  const refs = sample?.transactionRefs ?? [];
  const inPopulation = refs.every((r) => {
    const m = /^FAC-(\d{4})$/.exec(r);
    const n = m === null ? 0 : Number(m[1]);
    return n >= 1 && n <= key.transactionCount;
  });
  const sampleOk =
    sample?.method !== undefined &&
    refs.length > 0 &&
    sample.size === refs.length &&
    new Set(refs).size === refs.length &&
    inPopulation &&
    (sample.justification?.trim().length ?? 0) >= 20;

  const w = WEIGHTS.AUDIT;
  const sampleScore = sampleOk ? 1 : 0;
  return {
    kind: 'AUDIT',
    score: round1(exceptions * w.exceptions + sampleScore * w.sample),
    parts: [
      { key: 'exceptions', weight: w.exceptions, score: exceptions },
      { key: 'sample', weight: w.sample, score: sampleScore },
    ],
    detected: items.filter((i) => i.found).length,
    expected: key.deviations.length,
    falsePositives,
    items,
  };
}
