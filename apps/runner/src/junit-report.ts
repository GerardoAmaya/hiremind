import { ownTestTag, type TestCaseResult } from '@hiremind/shared';
import { truncate, type Redactor } from './redact.js';
import {
  MAX_TEST_CASES,
  TEST_MESSAGE_MAX_CHARS,
  TEST_NAME_MAX_CHARS,
  TestsUnreadableError,
} from './report.js';

/**
 * Reto propio · nivel 2 (F4.6): lectura de reportes JUnit XML (el formato que casi cualquier
 * framework sabe escribir: node --test, pytest --junitxml, Surefire, Jest con jest-junit...).
 *
 * Lector mínimo y defensivo, sin dependencias: el XML lo escribe código de la empresa o del
 * candidato, así que es entrada no confiable.
 * - DOCTYPE/ENTITY se rechazan (sin expansión de entidades: anti "billion laughs" y XXE);
 * - solo se leen <testcase>, sus atributos y si llevan <failure>, <error> o <skipped>;
 * - cada test se etiqueta con `ownTestTag` sobre su nombre y su clase (`HU-n AC-m`);
 * - mensajes recortados y redactados; tope de MAX_TEST_CASES (primero los etiquetados).
 */

const FORBIDDEN = /<!\s*(DOCTYPE|ENTITY)/i;
const TAGS = /<[^<>]*>/g;

/**
 * Busca `<name` (con límite de palabra) desde `from` y lee su etiqueta de apertura respetando
 * comillas. Todo con indexOf y un recorrido lineal: sin regex con retroceso sobre la entrada.
 */
function findTag(
  raw: string,
  name: string,
  from: number,
  until = raw.length,
): { start: number; attrs: string; end: number; selfClosing: boolean } | null {
  let at = raw.indexOf(`<${name}`, from);
  while (at !== -1 && at < until) {
    const next = raw.charAt(at + name.length + 1);
    if (next === '>' || next === '/' || /\s/.test(next)) break;
    at = raw.indexOf(`<${name}`, at + 1);
  }
  if (at === -1 || at >= until) return null;
  let quote: string | null = null;
  for (let i = at + name.length + 1; i < until; i++) {
    const c = raw.charAt(i);
    if (quote !== null) {
      if (c === quote) quote = null;
    } else if (c === '"' || c === "'") {
      quote = c;
    } else if (c === '>') {
      const selfClosing = raw.charAt(i - 1) === '/';
      const attrs = raw.slice(at + name.length + 1, selfClosing ? i - 1 : i);
      return { start: at, attrs, end: i + 1, selfClosing };
    }
  }
  throw new TestsUnreadableError('junit_shape');
}

function decodeEntities(text: string): string {
  return text.replace(
    /&(#x[0-9a-f]{1,6}|#\d{1,7}|lt|gt|amp|quot|apos);/gi,
    (whole, ent: string) => {
      const lower = ent.toLowerCase();
      if (lower === 'lt') return '<';
      if (lower === 'gt') return '>';
      if (lower === 'amp') return '&';
      if (lower === 'quot') return '"';
      if (lower === 'apos') return "'";
      const code = lower.startsWith('#x')
        ? parseInt(lower.slice(2), 16)
        : parseInt(lower.slice(1), 10);
      return Number.isInteger(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : whole;
    },
  );
}

/** Atributos `nombre="valor"` o `nombre='valor'` (recorrido lineal; lo que no encaja se salta). */
function attributes(raw: string): Map<string, string> {
  const out = new Map<string, string>();
  const isSpace = (c: string): boolean => c === ' ' || c === '\n' || c === '\t' || c === '\r';
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && isSpace(raw.charAt(i))) i++;
    const nameStart = i;
    while (i < raw.length && /[-\w:.]/.test(raw.charAt(i))) i++;
    const name = raw.slice(nameStart, i);
    while (i < raw.length && isSpace(raw.charAt(i))) i++;
    if (name === '' || raw.charAt(i) !== '=') {
      i = Math.max(i, nameStart + 1);
      continue;
    }
    i++;
    while (i < raw.length && isSpace(raw.charAt(i))) i++;
    const quote = raw.charAt(i);
    if (quote !== '"' && quote !== "'") continue;
    const end = raw.indexOf(quote, i + 1);
    if (end === -1) break;
    if (!out.has(name)) out.set(name, decodeEntities(raw.slice(i + 1, end)));
    i = end + 1;
  }
  return out;
}

/** Texto de un elemento: CDATA tal cual; fuera de CDATA, sin etiquetas y con entidades. */
function textOf(body: string): string {
  const plain = (text: string): string => decodeEntities(text.replace(TAGS, ''));
  let out = '';
  let pos = 0;
  for (;;) {
    const open = body.indexOf('<![CDATA[', pos);
    if (open === -1) break;
    const close = body.indexOf(']]>', open + 9);
    if (close === -1) break;
    out += plain(body.slice(pos, open)) + body.slice(open + 9, close);
    pos = close + 3;
  }
  return out + plain(body.slice(pos));
}

/** Primer <failure>, <error> o <skipped> del cuerpo de un <testcase> (o null si pasó). */
function outcomeOf(
  body: string,
): { kind: 'failure' | 'error' | 'skipped'; message: string | undefined; text: string } | null {
  let first: {
    kind: 'failure' | 'error' | 'skipped';
    tag: NonNullable<ReturnType<typeof findTag>>;
  } | null = null;
  for (const kind of ['failure', 'error', 'skipped'] as const) {
    const tag = findTag(body, kind, 0);
    if (tag !== null && (first === null || tag.start < first.tag.start)) first = { kind, tag };
  }
  if (first === null) return null;
  const { kind, tag } = first;
  let text = '';
  if (!tag.selfClosing) {
    const close = body.indexOf(`</${kind}`, tag.end);
    text = body.slice(tag.end, close === -1 ? body.length : close);
  }
  return { kind, message: attributes(tag.attrs).get('message'), text };
}

/** Casos de UN archivo JUnit XML (lanza TestsUnreadableError si no se puede leer). */
export function parseJunitXml(raw: string, redact: Redactor): TestCaseResult[] {
  if (FORBIDDEN.test(raw)) throw new TestsUnreadableError('junit_doctype');
  if (!/<testsuites?\b|<testcase\b/.test(raw)) throw new TestsUnreadableError('junit_shape');
  const cases: TestCaseResult[] = [];
  let pos = 0;
  for (;;) {
    const tag = findTag(raw, 'testcase', pos);
    if (tag === null) break;
    let body = '';
    pos = tag.end;
    if (!tag.selfClosing) {
      const close = raw.indexOf('</testcase', tag.end);
      if (close === -1) throw new TestsUnreadableError('junit_shape');
      body = raw.slice(tag.end, close);
      pos = close + '</testcase'.length;
    }
    const attrs = attributes(tag.attrs);
    const name = (attrs.get('name') ?? '').trim();
    const classname = (attrs.get('classname') ?? '').trim();
    if (name === '' && classname === '') continue;
    const fromName = ownTestTag(name);
    const label = fromName ?? ownTestTag(classname);
    // Si la etiqueta está en la clase, el nombre la incluye para que sea único y legible.
    const display =
      fromName === null && label !== null ? `${classname} › ${name}` : name || classname;
    const outcome = outcomeOf(body);
    const status: TestCaseResult['status'] =
      outcome === null ? 'passed' : outcome.kind === 'skipped' ? 'skipped' : 'failed';
    const seconds = Number(attrs.get('time') ?? '0');
    const result: TestCaseResult = {
      storyKey: label?.storyKey ?? null,
      criterionKey: label?.criterionKey ?? null,
      name: truncate(display, TEST_NAME_MAX_CHARS),
      status,
      durationMs: Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds * 1000) : 0,
    };
    if (outcome !== null) {
      const message = (outcome.message ?? textOf(outcome.text)).trim();
      if (message !== '') result.message = truncate(redact(message), TEST_MESSAGE_MAX_CHARS);
    }
    cases.push(result);
    if (cases.length >= MAX_TEST_CASES * 5) break;
  }
  return cases;
}

/**
 * Une los casos de varios reportes: primero los etiquetados (los que califican), tope total
 * MAX_TEST_CASES.
 */
export function mergeJunitCases(groups: readonly TestCaseResult[][]): TestCaseResult[] {
  const all = groups.flat();
  const tagged = all.filter((t) => t.storyKey !== null);
  const untagged = all.filter((t) => t.storyKey === null);
  return [...tagged, ...untagged].slice(0, MAX_TEST_CASES);
}
