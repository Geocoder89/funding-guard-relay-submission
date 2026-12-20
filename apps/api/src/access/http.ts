import { createHmac } from 'node:crypto';
import express from 'express';
import type { Request, RequestHandler, Response } from 'express';
import { historyQuerySchema } from '@funding-guard/contracts';
import type { HistoryResponse } from '@funding-guard/contracts';
import { ApplicationError, fail } from '../application/errors.js';
import { digest, matches, proof, publicSession, sessionCookie, tokenPattern } from './control.js';
import type { WorkspaceIdentity } from './control.js';
import type { SessionScope } from '../inference/ledger.js';
import type { HostedAccess } from './registry.js';

const cookieOptions = { secure: true, httpOnly: true, sameSite: 'strict', path: '/' } as const;

export function tokenFromCookie(header: string | undefined) {
  const values = header
    ?.split(';')
    .map((part) => part.trim())
    .filter((part) => part.startsWith(`${sessionCookie}=`));
  if (values?.length !== 1) return undefined;
  const token = values[0]!.slice(sessionCookie.length + 1);
  return tokenPattern.test(token) ? token : undefined;
}

async function authRead<T>(fn: () => Promise<T>) {
  try {
    return await fn();
  } catch {
    throw new ApplicationError(503, 'ACCESS_UNAVAILABLE');
  }
}

export function installHostedAccess(app: express.Express, access: HostedAccess) {
  const origin = (req: Request) => {
    if (req.get('Origin') !== access.origin) fail(403, 'ORIGIN_NOT_ALLOWED');
  };
  function token(req: Request) {
    return tokenFromCookie(req.get('Cookie'));
  }
  const shortBody = express.json({ limit: '2kb', strict: true, inflate: false });
  app.get('/api/session', async (req, res) => {
    const cookie = token(req);
    const row = cookie ? await authRead(() => access.control.authenticate(cookie)) : null;
    if (row) {
      access.ingress?.authenticated(row.grant_id, req, res);
      access.registry.forWorkspace(row);
    }
    res.json({ mode: 'hosted', session: row && cookie ? publicSession(row, cookie) : null });
  });
  app.post(
    '/api/session/redeem',
    (req, _res, next) => {
      origin(req);
      next();
    },
    shortBody,
    async (req, res) => {
      const body: unknown = req.body;
      const code =
        body && typeof body === 'object' && 'code' in body && Object.keys(body).length === 1
          ? body.code
          : null;
      const redeemed =
        typeof code === 'string'
          ? await authRead(() =>
              access.control.redeem(code, token(req), (workspace) => {
                access.registry.forWorkspace(workspace);
              }),
            )
          : null;
      if (!redeemed) fail(401, 'INVITATION_UNAVAILABLE');
      res.cookie(sessionCookie, redeemed.token, { ...cookieOptions, expires: redeemed.expires });
      res.json({ mode: 'hosted', session: redeemed.session });
    },
  );
  const authorize: RequestHandler = async (req, res, next) => {
    const cookie = token(req);
    const mutates = req.method !== 'GET' && req.method !== 'HEAD';
    if (mutates) origin(req);
    if (!cookie) fail(401, 'AUTH_REQUIRED');
    if (!matches(req.get('X-Workspace-Context'), proof('session-context', cookie)))
      fail(409, 'SESSION_CHANGED');
    if (mutates && !matches(req.get('X-CSRF-Token'), proof('csrf', cookie)))
      fail(403, 'CSRF_INVALID');
    const workspace = await authRead(() => access.control.authenticate(cookie, true));
    if (!workspace) fail(401, 'AUTH_REQUIRED');
    access.ingress?.authenticated(workspace.grant_id, req, res);
    res.locals['workspace'] = workspace;
    const scope: SessionScope = {
      grant: workspace.grant_id,
      workspace: workspace.id,
      generation: workspace.generation,
      digest: digest(cookie).toString('hex'),
    };
    res.locals['inferenceScope'] = scope;
    res.locals['services'] = access.registry.forWorkspace(workspace);
    next();
  };
  app.use('/api', authorize);
  app.post('/api/session/logout', shortBody, async (req, res) => {
    await authRead(() => access.control.logout(token(req)!));
    res.clearCookie(sessionCookie, cookieOptions);
    res.json({ mode: 'hosted', session: null });
  });
  app.post('/api/decisions/:id/intelligence', (_req, _res, next) =>
    next(new ApplicationError(404, 'ROUTE_NOT_FOUND')),
  );
}

export function workspaceCursor(key: string, workspace: WorkspaceIdentity, operation: string) {
  const signature = (beforeAt: string, id: string) =>
    createHmac('sha256', Buffer.from(key, 'base64url'))
      .update(JSON.stringify([workspace.id, workspace.generation, operation, beforeAt, id]))
      .digest('base64url');
  return {
    parse(query: Request['query']) {
      if (query['beforeId'] === undefined && query['beforeAt'] === undefined)
        return historyQuerySchema.parse(query);
      const cursor = query['beforeId'];
      const beforeAt = query['beforeAt'];
      if (typeof cursor !== 'string' || cursor.length > 108 || typeof beforeAt !== 'string')
        fail(400, 'INVALID_CURSOR');
      const [id, tag, extra] = cursor.split('.');
      if (!id || extra !== undefined || !matches(tag, signature(beforeAt, id)))
        fail(400, 'INVALID_CURSOR');
      return historyQuerySchema.parse({ ...query, beforeId: id });
    },
    wrap<T>(page: HistoryResponse<T>) {
      if (!page.next) return page;
      const { beforeAt, beforeId } = page.next;
      return {
        ...page,
        next: { beforeAt, beforeId: `${beforeId}.${signature(beforeAt, beforeId)}` },
      };
    },
  };
}

export function requestWorkspace(res: Response) {
  return res.locals['workspace'] as WorkspaceIdentity;
}
