// Offline only. No provider, persistence, or application workflow imports.
import { createHash } from 'node:crypto';
import { isCalendarDate } from '@funding-guard/domain';
import type { ExtractionCandidate } from '@funding-guard/contracts';

export const protocol = 'evidence-references-v1';
const maxPassages = 24;
const maxCandidates = 3;
const digits = '(?:0|[1-9]\\d*|[1-9]\\d{0,2}(?:,\\d{3})+)(?:\\.\\d{1,2})?';
const money = '(?:([A-Z]{3}) |(\\$))(' + digits + ')';
const due = '(?: due (\\d{4}-\\d{2}-\\d{2}|soon))?';
const continuation = 'remaining balance ' + money + due;
const first = new RegExp(
  '^(?:(Kitchen|Bathroom|Office) )?([A-Za-z0-9][\\w-]{0,63}) ' +
    '(outstanding balance|remaining balance|balance due|invoice total|increase|payment) ' +
    money +
    due +
    '(?:; (' +
    continuation +
    '))?\\.?$',
);
const remaining = new RegExp('^' + continuation + '$');
const meanings = {
  'outstanding balance': 'OUTSTANDING_BALANCE',
  'remaining balance': 'OUTSTANDING_BALANCE',
  'balance due': 'OUTSTANDING_BALANCE',
  'invoice total': 'INVOICE_TOTAL',
  increase: 'CHANGE',
  payment: 'PAYMENT',
} as const;
const projectLabels: Readonly<Record<string, string>> = {
  Kitchen: 'project-a',
  Bathroom: 'project-b',
  Office: 'project-c',
};

type Bill = { id: string; projectId: string; currentRevisionId: string };
type Span = { start: number; end: number; text: string };
type Row = {
  ref: string;
  obligation: string | null;
  fields: Pick<
    ExtractionCandidate,
    'amountCents' | 'reportedAmountText' | 'amountMeaning' | 'currency' | 'dueDate'
  >;
  span: Span;
  context: Span;
};

function makeRow(
  ref: string,
  obligation: string | null,
  amountMeaning: Row['fields']['amountMeaning'],
  [currency, , amount, dueDate]: (string | undefined)[],
  span: Span,
  context: Span,
): Row | null {
  const calendarDate = isCalendarDate(dueDate) ? dueDate : null;
  if (!amount || amount.length > 32 || (dueDate && dueDate !== 'soon' && !calendarDate))
    return null;
  const [whole, fraction = ''] = amount.replaceAll(',', '').split('.');
  const cents = BigInt(whole!) * 100n + BigInt(fraction.padEnd(2, '0'));
  if (cents > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return {
    ref,
    obligation,
    span,
    context,
    fields: {
      reportedAmountText: amount,
      amountCents: Number(cents),
      amountMeaning,
      currency: currency ?? null,
      dueDate: calendarDate,
    },
  };
}

export function buildEvidenceContext(documentId: string, source: string, bills: readonly Bill[]) {
  const ordered = [...bills].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const identity = ordered.map(({ id, projectId, currentRevisionId }) => [
    id,
    projectId,
    currentRevisionId,
  ]);
  const document = createHash('sha256')
    .update(JSON.stringify([protocol, documentId, source, identity]))
    .digest('base64url');
  const obligations = ordered.map((bill, index) => ({ ...bill, ref: 'b' + (index + 1) }));
  const lines = source.match(/[^\r\n]*(?:\r\n|\r|\n|$)/g)?.filter(Boolean) ?? [];
  const limit =
    Buffer.byteLength(source) > 8000 ||
    /[\0\p{Surrogate}]/u.test(source) ||
    lines.length > maxPassages ||
    obligations.length > 20;
  const rows: Row[] = [];
  const passages: (readonly [string, string])[] = [];
  let completeSyntax = !limit;
  let offset = 0;
  let envelope = false;
  if (!limit)
    for (const [index, line] of lines.entries()) {
      const ref = 'p' + (index + 1);
      passages.push([ref, line]);
      const text = line.trim();
      const start = offset + line.length - line.trimStart().length;
      offset += line.length;
      if (!text) continue;
      // Explicitly bounded neutral fixtures. Unknown prose anywhere blocks association.
      if (
        (index === 0 && /^Hi [A-Za-z]+,$/.test(text)) ||
        (index === lines.length - 1 && text === 'Thank you, Synthetic Supplier')
      ) {
        envelope = true;
        continue;
      }
      const context = { text, start, end: start + text.length };
      let at = start;
      let slot = 1;
      for (const statement of text.split(/(?<=\.) (?=\S)/)) {
        const statementStart = at;
        at += statement.length + 1;
        const parsed = first.exec(statement);
        if (!parsed) {
          completeSyntax = false;
          continue;
        }
        const [, label, id, meaning, currency, symbol, amount, dueDate, next] = parsed;
        const matches = obligations.filter((bill) => bill.id === id);
        const matched = matches.length === 1 ? matches[0] : undefined;
        const obligation =
          matched && (!label || projectLabels[label] === matched.projectId) ? matched.ref : null;
        const leadingText = next ? statement.slice(0, statement.indexOf('; ')) : statement;
        const leading = {
          text: leadingText,
          start: statementStart,
          end: statementStart + leadingText.length,
        };
        const row = makeRow(
          ref + '.' + slot++,
          obligation,
          meanings[meaning! as keyof typeof meanings],
          [currency, symbol, amount, dueDate],
          leading,
          context,
        );
        if (!row) completeSyntax = false;
        else rows.push(row);
        if (!next) continue;
        const fields = remaining.exec(next)?.slice(1);
        // Inheritance is only supported in the exact two-clause, same-currency invoice pattern.
        if (!fields || !row || meaning !== 'invoice total' || !currency || currency !== fields[0]) {
          completeSyntax = false;
          continue;
        }
        const secondStart = leading.end + 2;
        const second = makeRow(
          ref + '.' + slot++,
          obligation,
          'OUTSTANDING_BALANCE',
          fields,
          { text: next, start: secondStart, end: secondStart + next.length },
          context,
        );
        if (!second) completeSyntax = false;
        else rows.push(second);
      }
    }
  const wire = { document, passages, obligations: obligations.map(({ ref, id }) => [ref, id]) };
  return { source, wire, obligations, rows, limit, completeSyntax, envelope };
}

type Context = ReturnType<typeof buildEvidenceContext>;
type Finding =
  | 'INVALID_SHAPE'
  | 'DOCUMENT_MISMATCH'
  | 'UNKNOWN_REFERENCE'
  | 'UNSUPPORTED_ASSOCIATION'
  | 'DUPLICATE_SELECTION'
  | 'UNRECOGNIZED_CONTEXT'
  | 'OMITTED_RECOGNIZED_OBSERVATION'
  | 'UNRESOLVED_OBLIGATION'
  | 'MODEL_UNCERTAINTY'
  | 'CONTEXT_LIMIT';

function record(value: unknown, keys: string[]): value is Record<string, unknown> {
  return (
    !!value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value).length === keys.length &&
    keys.every((key) => Object.hasOwn(value, key))
  );
}

export function inspectReferences(raw: string, context: Context) {
  const findings: { code: Finding; index?: number }[] = [];
  const candidates: {
    candidateObligationId: string | null;
    candidateProjectId: string | null;
    fields: Row['fields'];
    span: Span;
    context: Span;
  }[] = [];
  function result(outcome: 'INVALID_OUTPUT' | 'NEEDS_RESOLUTION' | 'EXTRACTED') {
    return { outcome, findings, candidates: outcome === 'INVALID_OUTPUT' ? [] : candidates };
  }
  if (context.limit) {
    findings.push({ code: 'CONTEXT_LIMIT' });
    return result('NEEDS_RESOLUTION');
  }
  let decoded: unknown;
  try {
    decoded = Buffer.byteLength(raw) <= 16_384 ? JSON.parse(raw) : null;
  } catch {
    decoded = null;
  }
  if (
    !record(decoded, ['document', 'picks', 'uncertain']) ||
    typeof decoded.document !== 'string' ||
    typeof decoded.uncertain !== 'boolean' ||
    !Array.isArray(decoded.picks) ||
    decoded.picks.length > maxCandidates
  ) {
    findings.push({ code: 'INVALID_SHAPE' });
    return result('INVALID_OUTPUT');
  }
  if (decoded.document !== context.wire.document) {
    findings.push({ code: 'DOCUMENT_MISMATCH' });
    return result('INVALID_OUTPUT');
  }
  const seen = new Set<string>();
  for (const [index, pick] of decoded.picks.entries()) {
    if (
      !record(pick, ['s', 'b']) ||
      typeof pick.s !== 'string' ||
      (pick.b !== null && typeof pick.b !== 'string')
    ) {
      findings.push({ code: 'INVALID_SHAPE', index });
      continue;
    }
    const row = context.rows.find(({ ref }) => ref === pick.s);
    const bill = context.obligations.find(({ ref }) => ref === pick.b);
    if (!row || (pick.b !== null && !bill)) findings.push({ code: 'UNKNOWN_REFERENCE', index });
    else if (seen.has(row.ref)) findings.push({ code: 'DUPLICATE_SELECTION', index });
    else if (bill && row.obligation !== bill.ref)
      findings.push({ code: 'UNSUPPORTED_ASSOCIATION', index });
    else {
      seen.add(row.ref);
      if (!bill) findings.push({ code: 'UNRESOLVED_OBLIGATION', index });
      candidates.push({
        candidateObligationId: bill?.id ?? null,
        candidateProjectId: bill?.projectId ?? null,
        fields: row.fields,
        span: row.span,
        context: row.context,
      });
    }
  }
  if (findings.some(({ code }) => code !== 'UNRESOLVED_OBLIGATION'))
    return result('INVALID_OUTPUT');
  if (!context.completeSyntax) {
    candidates.length = 0;
    findings.push({ code: 'UNRECOGNIZED_CONTEXT' });
  }
  if (seen.size < context.rows.length) findings.push({ code: 'OMITTED_RECOGNIZED_OBSERVATION' });
  if (decoded.uncertain) findings.push({ code: 'MODEL_UNCERTAINTY' });
  const fields = candidates[0]?.fields;
  return result(
    !findings.length &&
      !context.envelope &&
      candidates.length === 1 &&
      fields?.currency &&
      fields.dueDate
      ? 'EXTRACTED'
      : 'NEEDS_RESOLUTION',
  );
}
