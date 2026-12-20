import { afterEach, expect, test, vi } from 'vitest';
import { apiRequest } from '../src/api/client';
import {
  closeWorkspaceSession,
  openWorkspaceSession,
  scopedJournal,
} from '../src/api/workspace-session';

const identity = (prefix: string) => ({
  context: prefix + '-context',
  csrf: prefix + '-csrf',
  journal: prefix + '-journal',
});
const text = (value: unknown): value is string => typeof value === 'string';
const requestSignal = () => new AbortController().signal;
afterEach(closeWorkspaceSession);

test('hosted mutations carry only their captured context and CSRF; reads omit CSRF', async () => {
  openWorkspaceSession(identity('a'), vi.fn());
  const request = vi.fn<typeof fetch>().mockImplementation(async () => Response.json('ok'));
  await apiRequest('/api/evidence', text, requestSignal(), { method: 'POST' }, request);
  await apiRequest('/api/evidence', text, requestSignal(), {}, request);
  const [write, read] = request.mock.calls.map((args) => new Headers(args[1]?.headers));
  expect(write?.get('X-Workspace-Context')).toBe('a-context');
  expect(write?.get('X-CSRF-Token')).toBe('a-csrf');
  expect(read?.get('X-Workspace-Context')).toBe('a-context');
  expect(read?.get('X-CSRF-Token')).toBeNull();
});

test('logout and replacement reject old late responses even when transport ignores abort', async () => {
  const oldExpired = vi.fn();
  const newExpired = vi.fn();
  openWorkspaceSession(identity('a'), oldExpired);
  let finish!: (response: Response) => void;
  const request: typeof fetch = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const old = apiRequest('/api/portfolio', text, requestSignal(), {}, request);
  closeWorkspaceSession();
  openWorkspaceSession(identity('b'), newExpired);
  finish(
    Response.json({ error: { code: 'AUTH_REQUIRED', correlationId: 'old' } }, { status: 401 }),
  );
  await expect(old).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(oldExpired).not.toHaveBeenCalled();
  expect(newExpired).not.toHaveBeenCalled();
  const newer: typeof fetch = async () => Response.json('new result');
  await expect(apiRequest('/api/portfolio', text, requestSignal(), {}, newer)).resolves.toBe(
    'new result',
  );
});

test('a server session mismatch unmounts the active workspace', async () => {
  const expired = vi.fn();
  openWorkspaceSession(identity('a'), expired);
  const request: typeof fetch = async () =>
    Response.json({ error: { code: 'SESSION_CHANGED', correlationId: 'new' } }, { status: 409 });
  await expect(
    apiRequest('/api/portfolio', text, requestSignal(), {}, request),
  ).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(expired).toHaveBeenCalledOnce();
});

test('journal namespaces isolate drafts and preserve them on a replacement with the same namespace', () => {
  const values = new Map<string, string>();
  const storage: Storage = {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    key: (i) => Array.from(values.keys())[i] ?? null,
    getItem: (name) => values.get(name) ?? null,
    setItem: (name, data) => {
      values.set(name, data);
    },
    removeItem: (name) => {
      values.delete(name);
    },
  };
  scopedJournal(storage, 'stable-a').setItem('pending-evidence', 'a');
  expect(scopedJournal(storage, 'stable-b').getItem('pending-evidence')).toBeNull();
  expect(scopedJournal(storage, 'stable-a').getItem('pending-evidence')).toBe('a');
  expect(storage.getItem('pending-evidence')).toBeNull();
});
