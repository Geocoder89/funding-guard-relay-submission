interface WorkspaceSession {
  context: string;
  csrf: string;
  journal: string;
}
export type { WorkspaceSession };
interface ActiveSession {
  identity: WorkspaceSession;
  controller: AbortController;
  expired: () => void;
}
let active: ActiveSession | undefined;

export function openWorkspaceSession(identity: WorkspaceSession, expired: () => void) {
  closeWorkspaceSession();
  active = { identity, expired, controller: new AbortController() };
}

export function closeWorkspaceSession() {
  const previous = active;
  active = undefined;
  previous?.controller.abort();
}

export function requestSession(path: string) {
  return path.startsWith('/api/') && !path.startsWith('/api/session') ? active : undefined;
}

// A mounted financial store retains this lifetime across every step of an operation.
export function workspaceLifetime() {
  return active?.controller.signal;
}

export function expireWorkspaceSession(session: ActiveSession) {
  if (active !== session) return;
  closeWorkspaceSession();
  session.expired();
}

export function scopedJournal(storage: Storage, namespace: string) {
  const key = (name: string) => `fg-hosted:${namespace}:${name}`;
  return {
    getItem: (name: string) => storage.getItem(key(name)),
    setItem: (name: string, value: string) => storage.setItem(key(name), value),
    removeItem: (name: string) => storage.removeItem(key(name)),
  };
}
