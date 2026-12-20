import { isAbsolute } from 'node:path';
import { publicIngress, storageGuard } from './operations/guards.js';
import { hostedInference } from './inference/providers.js';
import { openHosted } from './access/registry.js';
import { createDatabaseClient } from './persistence/client.js';
import { createServices } from './application/services.js';
import { createApp } from './http/app.js';
import { configuredProvider } from './application/bedrock.js';
import { configuredIntelligenceProvider } from './application/intelligence-bedrock.js';
import {
  configuredNarrativeProvider,
  requireExclusiveLiveProviders,
} from './application/narrative-bedrock.js';
const env = process.env;
const deployed = env['FG_DEPLOYED'] === '1';
const live = deployed && env['FG_APPROVED_HOST_BEDROCK_ROUTE'] === 'mvp-estimated-risk-v1';
const modes = live ? [undefined, 'disabled', 'bedrock'] : [undefined, 'disabled', 'mock'];
const mode =
  env['FUNDING_GUARD_MODE'] ?? (env['NODE_ENV'] === 'production' ? 'hosted' : 'development');
if (mode !== 'development' && mode !== 'hosted') throw new Error('Invalid server mode');
if (env['NODE_ENV'] === 'production' && mode === 'development')
  throw new Error('Production requires hosted authentication');
if (
  mode === 'hosted' &&
  (!modes.includes(env['EVIDENCE_EXTRACTION_MODE']) ||
    !modes.includes(env['FINANCIAL_INTELLIGENCE_V2_MODE']) ||
    ![undefined, 'disabled'].includes(env['FINANCIAL_INTELLIGENCE_MODE']))
)
  throw new Error('Hosted mode supports disabled or mock providers only');
if (mode === 'development') requireExclusiveLiveProviders(env);
const narrative =
  mode === 'development'
    ? configuredNarrativeProvider(env, (event) => {
        process.stdout.write(
          JSON.stringify({ operation: 'INTELLIGENCE_V2_TRANSPORT', ...event }) + '\n',
        );
      })
    : undefined;
const intelligence =
  mode === 'development'
    ? configuredIntelligenceProvider(env, (event) => {
        process.stdout.write(
          JSON.stringify({ operation: 'INTELLIGENCE_TRANSPORT', ...event }) + '\n',
        );
      })
    : undefined;
const provider = mode === 'development' ? configuredProvider(env) : undefined;
const portText = env['PORT'] ?? '3001';
if (!/^\d{1,5}$/.test(portText) || Number(portText) > 65535)
  throw new Error('Invalid server configuration');
const log = (event: object) => {
  process.stdout.write(`${JSON.stringify(event)}\n`);
};
async function configure() {
  if (mode === 'hosted') {
    const requested = live ? 'bedrock' : 'mock';
    const extract = env['EVIDENCE_EXTRACTION_MODE'] === requested;
    const explain = env['FINANCIAL_INTELLIGENCE_V2_MODE'] === requested;
    const socket = env['INFERENCE_BROKER_SOCKET'];
    if ((extract || explain) && (!socket || !isAbsolute(socket)))
      throw new Error('Private inference broker required');
    if (live && socket !== '/run/funding-guard-broker/inference.sock')
      throw new Error('The deployed host broker socket is required');
    if (
      deployed &&
      ((!live && (extract || explain)) ||
        env['NODE_ENV'] !== 'production' ||
        env['HOSTED_CONTAINER_BIND'] !== 'private' ||
        !env['HOSTED_ORIGIN'] ||
        env['HOSTED_PROXY_IP'] !== '172.30.73.2' ||
        env['HOSTED_STORAGE_STATUS'] !== '/run/fg-storage/admission.json')
    )
      throw new Error('Deployed mode requires guarded ingress and disabled inference');
    const ingress = deployed
      ? publicIngress(env['HOSTED_ORIGIN']!, env['HOSTED_PROXY_IP']!, undefined, live)
      : undefined;
    const hosted = await openHosted(
      env,
      undefined,
      undefined,
      deployed ? storageGuard(env['HOSTED_STORAGE_STATUS']!) : undefined,
    );
    return {
      app: createApp(undefined, log, {
        ...hosted,
        ...(ingress ? { ingress } : {}),
        ...(socket && (extract || explain)
          ? { inference: hostedInference(socket, extract, explain, live ? 'BEDROCK' : 'MOCK') }
          : {}),
      }),
      close: hosted.close,
    };
  }
  const url = env['DATABASE_URL'];
  if (!url) throw new Error('Invalid server configuration');
  const target = new URL(url);
  if (!['postgresql:', 'postgres:'].includes(target.protocol))
    throw new Error('Invalid database configuration');
  const client = createDatabaseClient(url, target.searchParams.get('schema') ?? 'public');
  return {
    app: createApp(
      createServices(
        client,
        undefined,
        provider,
        intelligence,
        (event) => log({ operation: 'INTELLIGENCE_ORDERING_REJECTED', ...event }),
        narrative,
      ),
      log,
    ),
    close: () => client.$disconnect(),
  };
}
const configuration = await configure().catch(() => {
  throw new Error('Server startup configuration unavailable');
});
const privateBind = env['HOSTED_CONTAINER_BIND'] === 'private';
if (
  privateBind &&
  (mode !== 'hosted' ||
    env['NODE_ENV'] !== 'production' ||
    (env['FG_REHEARSAL_NETWORK'] !== '1' && !deployed))
)
  throw new Error('Private binding requires explicit authenticated container mode');
const host = privateBind ? '0.0.0.0' : '127.0.0.1';
const server = configuration.app.listen(Number(portText), host, () => {
  const address = server.address();
  log({
    operation: 'LISTEN',
    host,
    port: typeof address === 'object' && address ? address.port : Number(portText),
  });
});
if (deployed) {
  server.maxHeadersCount = 48;
  server.maxConnections = 96;
  server.headersTimeout = 10_000;
  server.requestTimeout = 15_000;
  server.keepAliveTimeout = 5_000;
}
let closing = false;
function shutdown() {
  if (closing) return;
  closing = true;
  const deadline = setTimeout(() => {
    server.closeAllConnections();
  }, 15_000);
  deadline.unref();
  server.close(() => {
    void configuration.close().then(
      () => {
        clearTimeout(deadline);
        log({ operation: 'SHUTDOWN', outcome: 'OK' });
      },
      () => {
        process.exitCode = 1;
        log({ operation: 'SHUTDOWN', outcome: 'FAILED' });
      },
    );
  });
}
server.on('error', () => {
  log({ operation: 'SERVER', outcome: 'FAILED' });
  process.exitCode = 1;
  shutdown();
});
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
