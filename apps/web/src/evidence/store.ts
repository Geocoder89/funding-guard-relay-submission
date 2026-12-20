import { hostedLiveDeadlines } from '@funding-guard/contracts';
import {
  extractionRequestSchema,
  evidenceRequestSchema,
  reviewRequestSchema,
} from '@funding-guard/contracts';
import type {
  EvidenceRequest,
  ExtractionRequest,
  ReviewRequest,
  EvidenceResponse,
  EvidenceMutationResponse,
  PortfolioResponse,
} from '@funding-guard/contracts';
import { ApiError, fetchPortfolio } from '../api/client';
import { workspaceLifetime } from '../api/workspace-session';
import type { Cursor } from '../api/evidence';
import {
  extractEvidence,
  submitEvidence,
  reviewEvidence,
  fetchEvidence,
  sameObservation,
} from '../api/evidence';
import { boundedRead } from '../history/store';
import type { RecoveryStorage } from '../decisions/store';
import { terminalArchiveKey, verifyTerminalReceipt } from './terminal-recovery';
import type { TerminalRecoveryAuthority } from './terminal-recovery';
export type EvidenceIntent =
  | { kind: 'EXTRACT'; request: ExtractionRequest }
  | { kind: 'SUBMIT'; request: EvidenceRequest }
  | { kind: 'REVIEW'; id: string; request: ReviewRequest };
export interface MutationState {
  intent: EvidenceIntent | null;
  rejectedExtraction: ExtractionRequest | null;
  archivedExtraction: ExtractionRequest | null;
  busy: boolean;
  uncertain: boolean;
  error: ApiError | null;
  record: EvidenceResponse | null;
  confirmedVersion: number | null;
  outcome: 'RESPONSE' | 'EXISTING' | null;
  note: string;
  reconciliation: {
    portfolio: PortfolioResponse;
    items: EvidenceResponse[];
    complete: boolean;
  } | null;
}
const journalKey = 'funding-guard-evidence-intent-v1';
const definitive: Readonly<Record<string, number>> = {
  JSON_REQUIRED: 400,
  WRITE_CAPACITY_UNAVAILABLE: 503,
  WRITE_LIMIT_REACHED: 409,
  INVALID_REQUEST: 400,
  ROUTE_NOT_FOUND: 404,
  BUSINESS_NOT_FOUND: 404,
  OBLIGATION_NOT_FOUND: 404,
  EVIDENCE_NOT_FOUND: 404,
  STALE_SNAPSHOT: 409,
  STALE_REVISION: 409,
  EVIDENCE_ALREADY_REVIEWED: 422,
  INVALID_REVIEW_TARGET: 422,
  INVALID_FINANCIAL_CORRECTION: 422,
};
function parseIntent(value: unknown): EvidenceIntent {
  if (!value || typeof value !== 'object' || !('kind' in value) || !('request' in value))
    throw new Error('Invalid journal');
  if (value.kind === 'EXTRACT')
    return { kind: 'EXTRACT', request: extractionRequestSchema.parse(value.request) };
  if (value.kind === 'SUBMIT')
    return { kind: 'SUBMIT', request: evidenceRequestSchema.parse(value.request) };
  if (
    value.kind === 'REVIEW' &&
    'id' in value &&
    typeof value.id === 'string' &&
    /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value.id)
  )
    return { kind: 'REVIEW', id: value.id, request: reviewRequestSchema.parse(value.request) };
  throw new Error('Invalid journal');
}
function freeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    Object.values(value).forEach(freeze);
    Object.freeze(value);
  }
  return value;
}
export function createEvidenceMutationStore(
  storage?: RecoveryStorage,
  api: {
    submit: typeof submitEvidence;
    review: typeof reviewEvidence;
    portfolio: typeof fetchPortfolio;
    list: typeof fetchEvidence;
    extract?: typeof extractEvidence;
  } = {
    submit: submitEvidence,
    review: reviewEvidence,
    portfolio: fetchPortfolio,
    list: fetchEvidence,
  },
  canStart = () => true,
  onInvalidate = () => {},
  terminalRecovery?: TerminalRecoveryAuthority,
) {
  const lifetime = workspaceLifetime();
  const requireCurrent = () => {
    if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
  };
  let state: MutationState = {
    intent: null,
    rejectedExtraction: null,
    archivedExtraction: null,
    busy: false,
    uncertain: false,
    error: null,
    record: null,
    confirmedVersion: null,
    outcome: null,
    note: '',
    reconciliation: null,
  };
  try {
    const archive = storage?.getItem(terminalArchiveKey);
    if (archive) {
      const archived = parseIntent(JSON.parse(JSON.parse(archive).journal));
      if (archived.kind !== 'EXTRACT') throw new Error('Invalid terminal archive');
      state.archivedExtraction = freeze(archived.request);
    }
    const raw = storage?.getItem(journalKey);
    if (raw) {
      const saved = JSON.parse(raw);
      if (saved?.kind === 'REJECTED_EXTRACTION')
        state.rejectedExtraction = extractionRequestSchema.parse(saved.request);
      else state = { ...state, intent: freeze(parseIntent(saved)), uncertain: true };
    }
  } catch {
    state = { ...state, uncertain: true, error: new ApiError('RECOVERY_STORAGE_INVALID') };
  }
  const listeners = new Set<() => void>();
  const publish = (patch: Partial<MutationState>) => {
    state = { ...state, ...patch };
    listeners.forEach((l) => l());
  };
  const error = (e: unknown) => (e instanceof ApiError ? e : new ApiError('NETWORK_ERROR'));
  function finish(
    record: EvidenceResponse,
    outcome: 'RESPONSE' | 'EXISTING',
    confirmedVersion: number | null,
    note = '',
  ) {
    try {
      storage?.removeItem(journalKey);
    } catch {
      /* A surviving journal is reconciled again on reload. */
    }
    publish({
      intent: null,
      uncertain: false,
      record,
      outcome,
      confirmedVersion,
      error: null,
      note,
    });
    onInvalidate();
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    async dispatch(input: EvidenceIntent) {
      if (lifetime?.aborted || state.busy || state.uncertain || state.intent || !canStart())
        return false;
      let intent: EvidenceIntent;
      try {
        intent = freeze(parseIntent(structuredClone(input)));
        if (
          intent.kind === 'EXTRACT' &&
          state.archivedExtraction &&
          JSON.stringify(intent.request) === JSON.stringify(state.archivedExtraction)
        ) {
          publish({ error: new ApiError('TERMINAL_EXTRACTION_ALREADY_ACKNOWLEDGED') });
          return false;
        }
        if (!storage) throw new Error('Storage unavailable');
        storage.setItem(journalKey, JSON.stringify(intent));
      } catch {
        publish({ error: new ApiError('INVALID_INTENT_OR_STORAGE_UNAVAILABLE') });
        return false;
      }
      onInvalidate();
      publish({
        intent,
        busy: true,
        uncertain: true,
        error: null,
        record: null,
        outcome: null,
        confirmedVersion: null,
        reconciliation: null,
        rejectedExtraction: null,
        note: '',
      });
      try {
        const response: EvidenceMutationResponse = await boundedRead(
          (signal) => {
            requireCurrent();
            if (intent.kind === 'EXTRACT')
              return (api.extract ?? extractEvidence)(intent.request, signal);
            if (intent.kind === 'SUBMIT') return api.submit(intent.request, signal);
            return api.review(intent.id, intent.request, signal);
          },
          lifetime,
          intent.kind === 'EXTRACT'
            ? lifetime && intent.request.expectedProvider === 'BEDROCK'
              ? hostedLiveDeadlines.browser
              : 75_000
            : 15_000,
        );
        requireCurrent();
        finish(response.evidence, 'RESPONSE', response.snapshotVersion);
      } catch (e) {
        const failure = lifetime?.aborted ? new ApiError('REQUEST_CANCELLED') : error(e);
        if (
          (Object.hasOwn(definitive, failure.code) &&
            definitive[failure.code] === failure.status) ||
          (intent.kind === 'EXTRACT' &&
            ((failure.code === 'EXTRACTION_DISABLED' && failure.status === 422) ||
              (failure.code === 'EXTRACTION_MODE_CHANGED' && failure.status === 409) ||
              (failure.code === 'EXTRACTION_BUSY' && failure.status === 429) ||
              (failure.code === 'EXTRACTION_DEADLINE' && failure.status === 503) ||
              (failure.code === 'AI_QUOTA_EXHAUSTED' && failure.status === 429) ||
              (failure.code === 'AI_BOUND_UNAVAILABLE' && failure.status === 422) ||
              (failure.code === 'AI_AUTHORIZATION_UNAVAILABLE' && failure.status === 503)))
        ) {
          try {
            if (intent.kind === 'EXTRACT')
              storage.setItem(
                journalKey,
                JSON.stringify({ kind: 'REJECTED_EXTRACTION', request: intent.request }),
              );
            else storage.removeItem(journalKey);
          } catch {
            /* No mutation was committed for this recognized rejection. */
          }
          publish({
            intent: null,
            uncertain: false,
            error: failure,
            rejectedExtraction: intent.kind === 'EXTRACT' ? intent.request : null,
            note: 'Refresh current information and reconsider the correction before another attempt.',
          });
        } else publish({ error: failure, uncertain: true });
      } finally {
        publish({ busy: false });
      }
      return true;
    },
    async reconcile() {
      if (lifetime?.aborted || state.busy || !state.uncertain) return;
      publish({ busy: true, error: null });
      try {
        const reconciliation = await boundedRead(async (signal) => {
          requireCurrent();
          const portfolio = await api.portfolio(signal);
          const items: EvidenceResponse[] = [];
          const seen = new Set<string>();
          let cursor = null as Cursor | null;
          let complete = false;
          for (let page = 0; page < 100; page++) {
            requireCurrent();
            const result = await api.list(cursor, signal, 50);
            for (const item of result.items)
              if (!items.some((e) => e.id === item.id)) items.push(item);
            if (result.next === null) {
              complete = true;
              break;
            }
            const key = JSON.stringify(result.next);
            if (seen.has(key)) throw new ApiError('INVALID_RESPONSE');
            seen.add(key);
            cursor = result.next;
          }
          return { portfolio, items, complete };
        }, lifetime);
        requireCurrent();
        publish({ reconciliation });
        requireCurrent();
        onInvalidate();
        requireCurrent();
        const intent = state.intent;
        if (intent?.kind === 'REVIEW') {
          const record = reconciliation.items.find((e) => e.id === intent.id);
          if (record && record.status !== 'PENDING_REVIEW')
            finish(
              record,
              'EXISTING',
              null,
              JSON.stringify(reviewRequestSchema.parse(record.humanCorrections)) ===
                JSON.stringify(intent.request)
                ? 'The requested review is present in the server record. This confirms the record, not which client request committed it.'
                : 'Another review is recorded. Its source, correction and revision are preserved; the original request is not confirmed.',
            );
          else
            publish({
              note: 'The review outcome is not established. No retry was sent. Preserve this context and reconcile again.',
            });
        } else
          publish({
            note: 'History and current portfolio refreshed. Similar source text or versions do not prove this submission succeeded. Explicitly identify an existing matching record to adopt; otherwise preserve uncertainty. No retry was sent.',
          });
      } catch (e) {
        publish({ error: error(e) });
      } finally {
        publish({ busy: false });
      }
    },
    adoptSubmission(id: string, acknowledged: boolean) {
      const intent = state.intent,
        reconciliation = state.reconciliation;
      if (
        lifetime?.aborted ||
        state.busy ||
        !acknowledged ||
        !intent ||
        intent.kind === 'REVIEW' ||
        !reconciliation
      )
        return false;
      const record = reconciliation.items.find((e) => e.id === id);
      if (
        !record ||
        reconciliation.portfolio.snapshot.version <= intent.request.expectedSnapshotVersion ||
        !sameObservation(record, intent.request) ||
        !reconciliation.portfolio.snapshot.evidence.some((e) => e.id === id)
      )
        return false;
      finish(
        record,
        'EXISTING',
        null,
        'You explicitly adopted an existing matching record. This does not prove the original submission succeeded; no duplicate submission was sent.',
      );
      return true;
    },
    canAcknowledgeTerminalExtraction() {
      return (
        Boolean(storage && terminalRecovery) &&
        state.uncertain &&
        state.intent?.kind === 'EXTRACT' &&
        state.intent.request.expectedProvider === 'BEDROCK'
      );
    },
    async acknowledgeTerminalExtraction(receiptText: string) {
      const intent = state.intent;
      if (
        !storage ||
        !terminalRecovery ||
        lifetime?.aborted ||
        state.busy ||
        !state.uncertain ||
        intent?.kind !== 'EXTRACT' ||
        !canStart()
      )
        return false;
      publish({ busy: true, error: null });
      try {
        const journal = storage.getItem(journalKey);
        if (!journal || JSON.stringify(parseIntent(JSON.parse(journal))) !== JSON.stringify(intent))
          throw new Error('Active extraction journal changed');
        const receipt = await verifyTerminalReceipt(receiptText, terminalRecovery, intent.request);
        const checkPortfolio = (portfolio: PortfolioResponse) => {
          if (
            portfolio.snapshot.businessId !== receipt.businessId ||
            portfolio.snapshot.version !== receipt.snapshotVersion ||
            portfolio.snapshot.evidence.length !== 0
          )
            throw new Error('Financial state no longer matches terminal receipt');
        };
        await boundedRead(async (signal) => {
          requireCurrent();
          checkPortfolio(await api.portfolio(signal));
          requireCurrent();
          const history = await api.list(null, signal, 50);
          if (history.items.length !== 0 || history.next !== null)
            throw new Error('Evidence history differs from terminal receipt');
          requireCurrent();
          checkPortfolio(await api.portfolio(signal));
        }, lifetime);
        requireCurrent();
        if (
          Date.now() >= receipt.expiresAtMs ||
          !canStart() ||
          state.intent !== intent ||
          storage.getItem(journalKey) !== journal
        )
          throw new Error('Terminal recovery state changed');
        const archived = JSON.stringify({ journal, receipt: receiptText });
        const previous = storage.getItem(terminalArchiveKey);
        if (previous !== null && previous !== archived)
          throw new Error('Terminal archive conflict');
        storage.setItem(terminalArchiveKey, archived);
        if (storage.getItem(terminalArchiveKey) !== archived)
          throw new Error('Terminal archive did not persist');
        storage.removeItem(journalKey);
        if (storage.getItem(journalKey) !== null) throw new Error('Active journal did not retire');
        publish({
          intent: null,
          uncertain: false,
          archivedExtraction: intent.request,
          reconciliation: null,
          note: 'Terminal extraction acknowledged. Its source is preserved and the debit remains recorded.',
        });
        onInvalidate();
        return true;
      } catch {
        publish({ error: new ApiError('TERMINAL_RECOVERY_NOT_ESTABLISHED') });
        return false;
      } finally {
        publish({ busy: false });
      }
    },
  };
}
