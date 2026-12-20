import type {
  EvaluationRequest,
  SavedDecision,
  SelectionRequest,
  SelectionResponse,
  DecisionDetail,
} from '@funding-guard/contracts';
import type { TransferEvaluation } from '@funding-guard/domain';
import { evaluateDecision, fetchDecision, selectDecision } from '../api/decisions';
import { ApiError } from '../api/client';
import { workspaceLifetime } from '../api/workspace-session';
import { isSelectionResponse, storedPlan } from '../api/decision-response';
export interface Attempt {
  readonly decisionId: string;
  readonly request: SelectionRequest;
  readonly key: string;
}
export interface RecoveryStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
const storageKey = 'funding-guard-selection-attempt-v1';
export interface DecisionState {
  decision: SavedDecision | null;
  intelligenceInvalidated: boolean;
  selection: SelectionResponse | null;
  selectionOrigin: 'REQUEST' | 'EXISTING' | null;
  busy: boolean;
  error: ApiError | null;
  attempt: Attempt | null;
  uncertain: boolean;
  recovered: boolean;
}
// Exact public contracts from http/app.ts, application/decisions.ts and transaction.ts.
// An unrecognized code or status is not proof that a dispatched selection was rejected.
const definitiveSelectionErrors: Readonly<Record<string, number>> = {
  JSON_REQUIRED: 400,
  WRITE_CAPACITY_UNAVAILABLE: 503,
  WRITE_LIMIT_REACHED: 409,
  INVALID_REQUEST: 400,
  ROUTE_NOT_FOUND: 404,
  BUSINESS_NOT_FOUND: 404,
  DECISION_NOT_FOUND: 404,
  IDEMPOTENCY_CONFLICT: 409,
  DECISION_ALREADY_SELECTED: 409,
  STALE_SNAPSHOT: 409,
  STALE_DECISION: 409,
  INCOMPATIBLE_DECISION: 409,
  PLAN_NOT_FOUND: 422,
  INVALID_STORED_PLAN: 422,
  PLAN_UNSELECTABLE: 422,
  RESIDUAL_GAPS_ACKNOWLEDGEMENT_REQUIRED: 422,
};
export function selectable(e: TransferEvaluation): boolean {
  return (
    e.valid &&
    e.movement === 'ALLOWED' &&
    e.evidence === 'CLEAR' &&
    e.funding !== 'NEW_OR_WORSENED_GAPS' &&
    e.selectionEligibility !== 'BLOCKED'
  );
}
export function planEvaluation(d: SavedDecision, id: string): TransferEvaluation | undefined {
  const original = d.results.original;
  if (original.valid && storedPlan(d, original.transfers, 'ORIGINAL')?.id === id) return original;
  return d.results.alternatives?.valid
    ? d.results.alternatives.candidates.find(
        (c) => storedPlan(d, c.transfers, 'ALTERNATIVE')?.id === id,
      )?.evaluation
    : undefined;
}
function immutableAttempt(attempt: Attempt): Attempt {
  Object.freeze(attempt.request.acknowledgements);
  Object.freeze(attempt.request);
  return Object.freeze(attempt);
}
function decodeAttempt(raw: string): Attempt {
  const a = JSON.parse(raw) as Attempt;
  const id = (v: unknown) => typeof v === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(v);
  if (
    !a ||
    !id(a.decisionId) ||
    !id(a.request?.planId) ||
    !Number.isSafeInteger(a.request.expectedSnapshotVersion) ||
    a.request.expectedSnapshotVersion < 1 ||
    typeof a.request.acknowledgements?.residualPortfolioGaps !== 'boolean' ||
    typeof a.key !== 'string' ||
    !/^[A-Za-z0-9_-]{1,200}$/.test(a.key)
  )
    throw new Error('Invalid recovery');
  return {
    decisionId: a.decisionId,
    key: a.key,
    request: {
      planId: a.request.planId,
      expectedSnapshotVersion: a.request.expectedSnapshotVersion,
      acknowledgements: { residualPortfolioGaps: a.request.acknowledgements.residualPortfolioGaps },
    },
  };
}
export function createDecisionStore(
  storage?: RecoveryStorage,
  api = { evaluate: evaluateDecision, detail: fetchDecision, select: selectDecision },
  key: () => string = () => crypto.randomUUID(),
  canStart = () => true,
) {
  const lifetime = workspaceLifetime();
  let state: DecisionState = {
    decision: null,
    intelligenceInvalidated: false,
    selection: null,
    selectionOrigin: null,
    busy: false,
    error: null,
    attempt: null,
    uncertain: false,
    recovered: false,
  };
  try {
    const raw = storage?.getItem(storageKey);
    if (raw)
      state = {
        ...state,
        attempt: immutableAttempt(decodeAttempt(raw)),
        uncertain: true,
        recovered: true,
      };
  } catch {
    state = { ...state, error: new ApiError('RECOVERY_STORAGE_INVALID'), uncertain: true };
  }
  const listeners = new Set<() => void>();
  let generation = 0;
  let active: AbortController | undefined;
  const publish = (patch: Partial<DecisionState>) => {
    const next = { ...state, ...patch };
    const sameDecision =
      next.decision?.id === state.decision?.id &&
      next.decision?.snapshotVersion === state.decision?.snapshotVersion;
    const staleError =
      patch.error?.status === 409 &&
      ['STALE_DECISION', 'STALE_SNAPSHOT', 'INCOMPATIBLE_DECISION'].includes(patch.error.code);
    // Keep the intelligence presentation invalidated even when selection clears its transient error.
    next.intelligenceInvalidated =
      next.decision !== null &&
      (patch.intelligenceInvalidated ||
        staleError ||
        (sameDecision && state.intelligenceInvalidated));
    state = next;
    listeners.forEach((l) => l());
  };
  const err = (error: unknown) =>
    error instanceof ApiError ? error : new ApiError('NETWORK_ERROR');
  async function bounded<T>(operation: (signal: AbortSignal) => Promise<T>): Promise<T> {
    if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
    const controller = new AbortController();
    const signal = lifetime ? AbortSignal.any([lifetime, controller.signal]) : controller.signal;
    active = controller;
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        operation(signal),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => {
            controller.abort();
            reject(new ApiError('REQUEST_TIMEOUT'));
          }, 15000);
        }),
      ]);
      if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
      return result;
    } finally {
      clearTimeout(timer);
    }
  }
  const clearAttempt = () => {
    storage?.removeItem(storageKey);
  };
  function complete(
    selection: SelectionResponse,
    selectionOrigin: 'REQUEST' | 'EXISTING' = 'REQUEST',
  ) {
    try {
      clearAttempt();
    } catch {
      /* Persisted attempt remains recoverable; never hide server success. */
    }
    publish({
      selection,
      selectionOrigin,
      attempt: null,
      uncertain: false,
      recovered: false,
      error: null,
    });
  }
  async function send(attempt: Attempt, existingSelection?: SelectionResponse) {
    // Attempt is persisted before dispatch. All uncertain retries reuse these exact bytes/key.
    try {
      const selection = await bounded((signal) =>
        api.select(attempt.decisionId, attempt.request, attempt.key, signal),
      );
      if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
      complete(selection);
    } catch (error) {
      const e = lifetime?.aborted ? new ApiError('REQUEST_CANCELLED') : err(error);
      const definitive =
        Object.hasOwn(definitiveSelectionErrors, e.code) &&
        definitiveSelectionErrors[e.code] === e.status;
      if (definitive) {
        if (existingSelection) {
          // Detail confirms the record, but only a successful identical replay confirms our key.
          complete(existingSelection, 'EXISTING');
          publish({ error: e });
          return;
        }
        try {
          clearAttempt();
        } catch {
          /* A definitive rejection is safe; a leftover journal can be rechecked after reload. */
        }
        publish({ error: e, uncertain: false, attempt: null });
      } else publish({ error: e, uncertain: true });
    }
  }
  return {
    getSnapshot: () => state,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    invalidateDecision(id: string, snapshotVersion: number) {
      if (
        !state.intelligenceInvalidated &&
        state.decision?.id === id &&
        state.decision.snapshotVersion === snapshotVersion
      )
        publish({ intelligenceInvalidated: true });
    },
    edit() {
      if (!canStart() || state.attempt || (state.busy && state.uncertain) || state.uncertain)
        return false;
      generation++;
      active?.abort();
      publish({ decision: null, selection: null, selectionOrigin: null, error: null, busy: false });
      return true;
    },
    cancelEvaluation() {
      if (!state.attempt) {
        generation++;
        active?.abort();
        publish({ busy: false });
      }
    },
    async evaluate(input: EvaluationRequest) {
      if (lifetime?.aborted || !canStart() || state.busy || state.uncertain) return;
      const current = ++generation;
      publish({ busy: true, error: null, decision: null, selection: null, selectionOrigin: null });
      try {
        const decision = await bounded((signal) => api.evaluate(structuredClone(input), signal));
        if (current === generation && !lifetime?.aborted) publish({ decision });
      } catch (error) {
        if (current === generation) publish({ error: err(error) });
      } finally {
        if (current === generation) publish({ busy: false });
      }
    },
    async select(planId: string, acknowledged: boolean) {
      if (
        lifetime?.aborted ||
        !canStart() ||
        state.busy ||
        state.uncertain ||
        state.selection ||
        !state.decision
      )
        return;
      const decision = state.decision;
      const e = planEvaluation(decision, planId);
      if (!e || !selectable(e)) {
        publish({ error: new ApiError('PLAN_UNSELECTABLE', 422) });
        return;
      }
      if (e.selectionEligibility === 'REQUIRES_GAP_ACKNOWLEDGEMENT' && !acknowledged) {
        publish({ error: new ApiError('RESIDUAL_GAPS_ACKNOWLEDGEMENT_REQUIRED', 422) });
        return;
      }
      const current = ++generation;
      publish({ busy: true, error: null });
      try {
        const detail = await bounded((signal) => api.detail(decision.id, signal));
        if (current !== generation) return;
        if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
        if (detail.current.stale) publish({ intelligenceInvalidated: true });
        if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
        if (detail.selection) {
          complete(detail.selection, 'EXISTING');
          return;
        }
        if (detail.current.stale || detail.current.snapshotVersion !== decision.snapshotVersion)
          throw new ApiError('STALE_DECISION', 409);
        if (JSON.stringify(detail.decision) !== JSON.stringify(decision))
          throw new ApiError('INCOMPATIBLE_DECISION', 409);
        const attempt: Attempt = {
          decisionId: decision.id,
          request: {
            planId,
            expectedSnapshotVersion: decision.snapshotVersion,
            acknowledgements: { residualPortfolioGaps: acknowledged },
          },
          key: key(),
        };
        if (!storage) throw new ApiError('RECOVERY_STORAGE_UNAVAILABLE');
        try {
          storage.setItem(storageKey, JSON.stringify(attempt));
        } catch {
          throw new ApiError('RECOVERY_STORAGE_UNAVAILABLE');
        }
        immutableAttempt(attempt);
        publish({ attempt, uncertain: true });
        await send(attempt);
      } catch (error) {
        if (current === generation) publish({ error: err(error) });
      } finally {
        if (current === generation) publish({ busy: false });
      }
    },
    async recover() {
      if (lifetime?.aborted || state.busy || !state.attempt) return;
      const attempt = state.attempt;
      publish({ busy: true, error: null });
      try {
        // Required after reload: inspect saved detail, but never apply freshness to an identical retry.
        const detail: DecisionDetail = await bounded((signal) =>
          api.detail(attempt.decisionId, signal),
        );
        if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
        publish({
          decision: detail.decision,
          recovered: false,
          ...(detail.current.stale ? { intelligenceInvalidated: true } : {}),
        });
        if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
        if (detail.selection && isSelectionResponse(detail.selection)) {
          publish({ selection: detail.selection, selectionOrigin: 'EXISTING' });
          if (lifetime?.aborted) throw new ApiError('REQUEST_CANCELLED');
          if (
            detail.selection.planId !== attempt.request.planId ||
            detail.selection.acknowledgements.residualPortfolioGaps !==
              attempt.request.acknowledgements.residualPortfolioGaps
          ) {
            complete(detail.selection, 'EXISTING');
            publish({ error: new ApiError('DECISION_ALREADY_SELECTED', 409) });
            return;
          }
        }
        await send(attempt, detail.selection ?? undefined);
      } catch (error) {
        publish({ error: err(error), uncertain: true });
      } finally {
        publish({ busy: false });
      }
    },
  };
}
