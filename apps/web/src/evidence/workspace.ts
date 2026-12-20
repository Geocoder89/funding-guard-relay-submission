import { createDecisionStore } from '../decisions/store';
import type { RecoveryStorage } from '../decisions/store';
import { createEvidenceMutationStore } from './store';
import { terminalHashPattern } from './terminal-recovery';
export function createWorkspace(storage?: RecoveryStorage, journal?: string) {
  let revision = 0;
  const listeners = new Set<() => void>();
  const invalidate = () => {
    revision++;
    decisions.edit();
    listeners.forEach((l) => l());
  };
  const decisions = createDecisionStore(storage, undefined, undefined, () => {
    const s = evidence.getSnapshot();
    return !s.busy && !s.uncertain && !s.intent;
  });
  const evidence = createEvidenceMutationStore(
    storage,
    undefined,
    () => {
      const s = decisions.getSnapshot();
      return !s.busy && !s.uncertain && !s.attempt;
    },
    invalidate,
    journal && terminalHashPattern.test(import.meta.env.VITE_TERMINAL_EVIDENCE_RECEIPT_SHA256 ?? '')
      ? { journal, receiptHash: import.meta.env.VITE_TERMINAL_EVIDENCE_RECEIPT_SHA256 }
      : undefined,
  );
  return {
    decisions,
    evidence,
    getRevision: () => revision,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    invalidate,
  };
}
