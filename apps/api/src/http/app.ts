import express from 'express';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { ZodError } from '@funding-guard/contracts';
import {
  evaluationRequestSchema,
  intelligenceRequestSchema,
  narrativeRequestSchema,
  evidenceRequestSchema,
  extractionRequestSchema,
  reviewRequestSchema,
  selectionRequestSchema,
  historyQuerySchema,
  idSchema,
  idempotencyKeySchema,
} from '@funding-guard/contracts';
import type { SessionScope } from '../inference/ledger.js';
import type { ApiServices } from '../application/services.js';
import { installHostedAccess, requestWorkspace, workspaceCursor } from '../access/http.js';
import type { HostedAccess } from '../access/registry.js';
import { ApplicationError, publicError } from '../application/errors.js';
export interface OperationalLog {
  correlationId: string;
  operation: string;
  outcome: number;
  latencyMs: number;
  snapshotVersion?: number;
}
export type Logger = (event: OperationalLog) => void;
export function createApp(
  services: ApiServices | undefined,
  log: Logger = () => undefined,
  hosted?: HostedAccess,
) {
  const inferenceFor = (res: express.Response) =>
    hosted?.inference?.providers(res.locals['inferenceScope'] as SessionScope);
  if (!hosted && !services) throw new Error('An application service is required');
  const servicesFor = (res: express.Response): ApiServices => {
    const selected = hosted ? (res.locals['services'] as ApiServices | undefined) : services;
    if (!selected) throw new ApplicationError(503, 'WORKSPACE_UNAVAILABLE');
    return selected;
  };
  const app = express();
  app.disable('x-powered-by');
  if (hosted?.ingress) app.set('trust proxy', hosted.ingress.proxyIp);
  app.use((req, res, next) => {
    const started = performance.now();
    res.locals['correlationId'] = randomUUID();
    res.locals['operation'] = 'UNMATCHED';
    res.setHeader('X-Correlation-Id', res.locals['correlationId'] as string);
    if (hosted) res.set({ 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
    res.on('finish', () => {
      const version: unknown = res.locals['snapshotVersion'];
      log({
        correlationId: res.locals['correlationId'] as string,
        operation: res.locals['operation'] as string,
        outcome: res.statusCode,
        latencyMs: Math.round(performance.now() - started),
        ...(typeof version === 'number' ? { snapshotVersion: version } : {}),
      });
    });
    if (req.method === 'POST' && !req.is('application/json')) {
      next(new ApplicationError(400, 'JSON_REQUIRED'));
      return;
    }
    next();
  });
  if (hosted?.ingress)
    app.use((req, res, next) => {
      hosted.ingress!.start(req, res);
      next();
    });
  const limitInference = (res: express.Response) =>
    hosted?.ingress?.inference((res.locals['inferenceScope'] as SessionScope).grant);
  if (hosted) installHostedAccess(app, hosted);
  else
    app.get('/api/session', (_req, res) => {
      res.json({ mode: 'development' });
    });
  app.use(express.json({ limit: '64kb', strict: true, ...(hosted ? { inflate: false } : {}) }));
  const route =
    (operation: string, handler: RequestHandler): RequestHandler =>
    (req, res, next) => {
      res.locals['operation'] = operation;
      return handler(req, res, next);
    };
  const send = (res: express.Response, data: unknown, status = 200) => {
    if (data && typeof data === 'object') {
      const value = data as { snapshotVersion?: number; snapshot?: { version: number } };
      res.locals['snapshotVersion'] = value.snapshotVersion ?? value.snapshot?.version;
    }
    res.status(status).json(data);
  };
  app.get(
    '/health',
    route('HEALTH', (_req, res) => {
      res.json({ status: 'ok' });
    }),
  );
  app.get(
    '/api/portfolio',
    route('PORTFOLIO', async (_req, res) => {
      send(res, await servicesFor(res).portfolio(hosted?.inference?.extraction));
    }),
  );
  app.post(
    '/api/decisions/evaluate',
    route('EVALUATE_DECISION', async (req, res) => {
      send(res, await servicesFor(res).evaluate(evaluationRequestSchema.parse(req.body)), 201);
    }),
  );
  app.post(
    '/api/decisions/:id/intelligence',
    route('DECISION_INTELLIGENCE', async (req, res) => {
      send(
        res,
        await servicesFor(res).intelligence(
          idSchema.parse(req.params['id']),
          intelligenceRequestSchema.parse(req.body),
        ),
      );
    }),
  );
  app.post(
    '/api/decisions/:id/intelligence/narrative',
    route('DECISION_NARRATIVE', async (req, res) => {
      const input = narrativeRequestSchema.parse(req.body);
      if (input.mode === 'EXPLAIN') limitInference(res);
      const provider = inferenceFor(res)?.order;
      if (provider?.hostedDeadlineMs) res.set('X-Funding-Guard-Inference', 'hosted-live');
      send(
        res,
        await servicesFor(res).narrative(idSchema.parse(req.params['id']), input, provider),
      );
    }),
  );
  app.post(
    '/api/decisions/:id/select',
    route('SELECT_DECISION', async (req, res) => {
      send(
        res,
        await servicesFor(res).select(
          idSchema.parse(req.params['id']),
          idempotencyKeySchema.parse(req.get('Idempotency-Key')),
          selectionRequestSchema.parse(req.body),
        ),
      );
    }),
  );
  app.get(
    '/api/decisions',
    route('DECISION_HISTORY', async (req, res) => {
      const cursor =
        hosted && workspaceCursor(hosted.cursorKey, requestWorkspace(res), 'decisions');
      const query = cursor ? cursor.parse(req.query) : historyQuerySchema.parse(req.query);
      const page = await servicesFor(res).decisions(query);
      send(res, cursor ? cursor.wrap(page) : page);
    }),
  );
  app.get(
    '/api/decisions/:id',
    route('DECISION_DETAIL', async (req, res) => {
      send(res, await servicesFor(res).decision(idSchema.parse(req.params['id'])));
    }),
  );
  app.get(
    '/api/evidence',
    route('EVIDENCE_HISTORY', async (req, res) => {
      const cursor = hosted && workspaceCursor(hosted.cursorKey, requestWorkspace(res), 'evidence');
      const query = cursor ? cursor.parse(req.query) : historyQuerySchema.parse(req.query);
      const page = await servicesFor(res).evidence(query);
      send(res, cursor ? cursor.wrap(page) : page);
    }),
  );
  app.post(
    '/api/evidence',
    route('SUBMIT_EVIDENCE', async (req, res) => {
      send(res, await servicesFor(res).submit(evidenceRequestSchema.parse(req.body)), 201);
    }),
  );
  app.post(
    '/api/evidence/extract',
    route('EXTRACT_EVIDENCE', async (req, res) => {
      limitInference(res);
      send(
        res,
        await servicesFor(res).extract(
          extractionRequestSchema.parse(req.body),
          inferenceFor(res)?.extract,
        ),
        201,
      );
    }),
  );
  app.post(
    '/api/evidence/:id/review',
    route('REVIEW_EVIDENCE', async (req, res) => {
      send(
        res,
        await servicesFor(res).review(
          idSchema.parse(req.params['id']),
          reviewRequestSchema.parse(req.body),
        ),
      );
    }),
  );
  app.use((_req, _res, next) => {
    next(new ApplicationError(404, 'ROUTE_NOT_FOUND'));
  });
  const errors: ErrorRequestHandler = (error: unknown, _req, res, next) => {
    if (res.headersSent) {
      next(error);
      return;
    }
    const parseError =
      error &&
      typeof error === 'object' &&
      'type' in error &&
      ['entity.too.large', 'entity.parse.failed'].includes(String(error.type));
    const failure =
      error instanceof ZodError || parseError
        ? new ApplicationError(400, 'INVALID_REQUEST')
        : publicError(error);
    res
      .status(failure.status)
      .json({ error: { code: failure.code, correlationId: res.locals['correlationId'] } });
  };
  app.use(errors);
  return app;
}
