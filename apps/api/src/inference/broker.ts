import { hostedLiveDeadlines } from '@funding-guard/contracts';
import type { LiveTransport } from './live.js';
import { createServer, request } from 'node:http';
import type { Server } from 'node:http';
import { chmod, lstat, realpath, unlink } from 'node:fs/promises';
import { dirname, isAbsolute } from 'node:path';
import { z } from 'zod';
import { excerptSchemaVersion } from '@funding-guard/contracts';
import { fixtureProvider, excerptInstruction } from '../application/extraction-provider.js';
import { excerptOutputSchema } from '@funding-guard/contracts';
import { fixtureNarrativeOrdering } from '../application/narrative-runtime.js';
import { InferenceDenied, failureCodes, sessionScope } from './ledger.js';
import type { createInferenceLedger } from './ledger.js';
import { exactCommand, hashSchema, envelope, uuid } from './policy.js';
import type { CommandIdentity, Payload } from './policy.js';

const call = z.strictObject({
  scope: sessionScope,
  intent: hashSchema,
  request: envelope,
  origin: z.enum(['MOCK', 'BEDROCK']).optional(),
});
const frame = call.extend({ id: uuid.optional() });
type Call = z.infer<typeof call>;
const result = z.strictObject({
  raw: z.string().max(16_384),
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
});
type Result = z.infer<typeof result>;
const liveResult = z.strictObject({
  origin: z.literal('BEDROCK'),
  raw: z.string().max(16_384).nullable(),
  input: z.number().int().nonnegative(),
  output: z.number().int().nonnegative(),
  stopReason: z.string().max(64).nullable(),
  requestBytes: z.number().int().positive(),
  latencyMs: z.number().int().nonnegative().nullable(),
  failure: z.enum(['INVALID_OUTPUT', 'OUTPUT_LIMIT']).optional(),
});
const response = z.union([
  z.strictObject({ id: uuid }),
  result,
  liveResult,
  z.strictObject({ error: z.enum(failureCodes) }),
]);
const frameLimit = 24_576;
const replyLimit = 110_000;
type MockTransport = (
  input: Payload,
  command: CommandIdentity,
  signal: AbortSignal,
) => Promise<Result>;

export const mockTransport: MockTransport = async (input, _command, signal) => {
  signal.throwIfAborted();
  let raw: string;
  if (input.operation === 'EXTRACTION') {
    const extracted = await fixtureProvider.infer({
      payload: input.payload,
      signal,
      system: excerptInstruction,
      schema: excerptOutputSchema,
      maxOutputTokens: 2048,
    });
    const source = JSON.parse(extracted.raw!);
    const parsed = excerptOutputSchema.parse({
      ...source,
      schemaVersion: excerptSchemaVersion,
      candidates: source.candidates.map(({ spans, ...fields }: { spans: { text: string }[] }) => ({
        ...fields,
        excerpts: spans.map(({ text }) => text),
      })),
    });
    raw = JSON.stringify(parsed);
  } else raw = fixtureNarrativeOrdering(input.payload);
  // Synthetic usage exercises settlement only. It is unrelated to provider tokenization.
  return { raw, input: 200, output: 100 };
};

export async function listenBroker(
  socket: string,
  ledger: ReturnType<typeof createInferenceLedger>,
  transport: MockTransport | LiveTransport = mockTransport,
) {
  if ((typeof transport === 'function') !== (ledger.origin === 'MOCK'))
    throw new Error('Transport and authorization policies must agree');
  const groupSocket =
    process.env['INFERENCE_CONTAINER_FENCE'] === '1' ||
    ['offline-host-mock', 'live-host'].includes(process.env['INFERENCE_BROKER_MODE'] ?? '');
  const parent = dirname(socket);
  const directory = await lstat(parent);
  if (
    !isAbsolute(socket) ||
    Buffer.byteLength(socket) > 100 ||
    (await realpath(parent)) !== parent ||
    !directory.isDirectory() ||
    directory.uid !== process.getuid?.() ||
    (groupSocket
      ? directory.gid !== process.getgid?.() || (directory.mode & 0o777) !== 0o750
      : (directory.mode & 0o077) !== 0)
  )
    throw new Error('A canonical private broker socket directory is required');
  const server = createServer(
    { requestTimeout: 28_000, headersTimeout: 5_000, maxHeaderSize: 4096 },
    async (req, res) => {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Connection', 'close');
      const send = (value: z.infer<typeof response>) => res.end(JSON.stringify(value));
      try {
        if (
          req.method !== 'POST' ||
          !['/reserve', '/claim'].includes(req.url ?? '') ||
          req.headers['content-type'] !== 'application/json'
        )
          throw new InferenceDenied('MISMATCH');
        const length = Number(req.headers['content-length']);
        if (
          !Number.isSafeInteger(length) ||
          length < 1 ||
          length > frameLimit ||
          req.headers['transfer-encoding']
        )
          throw new InferenceDenied('BOUND');
        const chunks: Buffer[] = [];
        let received = 0;
        for await (const chunk of req) {
          const buffer = Buffer.from(chunk);
          received += buffer.length;
          if (received > length) throw new InferenceDenied('BOUND');
          chunks.push(buffer);
        }
        const parsed = frame.safeParse(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        if (!parsed.success || received !== length) throw new InferenceDenied('MISMATCH');
        // Independently reconstruct the only two allowed upstream requests. No user-selected
        // model, system prompt, transport, routing endpoint or schema is accepted over IPC.
        const data = parsed.data;
        if ((data.origin ?? 'MOCK') !== ledger.origin) throw new InferenceDenied('MISMATCH');
        const command = exactCommand(data.request, ledger.origin);
        if (!command) throw new InferenceDenied('BOUND');
        if ((req.url === '/reserve') !== (data.id === undefined))
          throw new InferenceDenied('MISMATCH');
        if (!data.id) {
          send({ id: await ledger.reserve(data.scope, data.intent, command) });
          return;
        }
        await ledger.claim(data.id, data.scope, data.intent, command);
        const signal = AbortSignal.timeout(
          ledger.origin === 'BEDROCK' ? hostedLiveDeadlines.broker : 20_000,
        );
        const id = data.id;
        const suspend = () =>
          void ledger.suspendSending(id).catch(() => {
            // The unresolved SENDING row still fences new dispatch if the database is unavailable.
          });
        signal.addEventListener('abort', suspend, { once: true });
        if (typeof transport !== 'function') {
          const outcome = await transport.execute(data.request, command, signal).catch(() => ({
            observation: { evidence: { completion: 'TRANSPORT_UNAVAILABLE' }, bounded: null },
            reply: null,
          }));
          signal.removeEventListener('abort', suspend);
          const accounted = await ledger.settle(id, null, outcome.observation);
          const checked = liveResult.safeParse({ origin: 'BEDROCK', ...outcome.reply });
          if (!accounted || !checked.success) throw new InferenceDenied('UNKNOWN');
          send(checked.data);
          return;
        }
        let reply: Result | null = null;
        try {
          const checked = result.safeParse(await transport(data.request, command, signal));
          if (!signal.aborted && checked.success && Buffer.byteLength(checked.data.raw) <= 16_384)
            reply = checked.data;
        } catch {
          // Unknown usage remains fully debited.
        } finally {
          signal.removeEventListener('abort', suspend);
        }
        if (!(await ledger.settle(data.id, reply)) || !reply) throw new InferenceDenied('UNKNOWN');
        send(reply);
      } catch (error) {
        send({ error: error instanceof InferenceDenied ? error.code : 'UNKNOWN' });
      }
    },
  );
  server.maxConnections = 16;
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(socket, () => {
      server.removeListener('error', reject);
      resolve();
    });
  });
  try {
    await chmod(socket, groupSocket ? 0o660 : 0o600);
  } catch (error) {
    await closeBroker(server, socket);
    throw error;
  }
  return server;
}

export async function closeBroker(server: Server, socket: string) {
  await new Promise<void>((resolve, reject) =>
    server.close((error) => (error ? reject(error) : resolve())),
  );
  await unlink(socket).catch((error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

export async function brokerRequest(
  socket: string,
  command: '/reserve' | '/claim',
  input: Call & { id?: string },
  signal: AbortSignal,
) {
  const body = JSON.stringify(input);
  if (Buffer.byteLength(body) > frameLimit) throw new InferenceDenied('BOUND');
  const value = await new Promise<unknown>((resolve, reject) => {
    const req = request(
      {
        socketPath: socket,
        path: command,
        method: 'POST',
        agent: false,
        signal,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) },
      },
      (res) => {
        const chunks: Buffer[] = [];
        let size = 0;
        res.on('data', (part: Buffer) => {
          size += part.length;
          if (size > replyLimit) res.destroy(new Error('IPC response too large'));
          else chunks.push(part);
        });
        res.on('error', reject);
        res.on('end', () => {
          try {
            resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch (error) {
            reject(error);
          }
        });
      },
    );
    req.on('error', reject);
    req.end(body);
  }).catch(() => {
    throw new InferenceDenied('UNKNOWN');
  });
  const parsed = response.safeParse(value);
  if (!parsed.success) throw new InferenceDenied('UNKNOWN');
  if ('error' in parsed.data) throw new InferenceDenied(parsed.data.error);
  return parsed.data;
}

export function brokerClient(socket: string) {
  return async (input: Call, signal: AbortSignal) => {
    const reserved = await brokerRequest(socket, '/reserve', input, signal);
    if (!('id' in reserved)) throw new InferenceDenied('UNKNOWN');
    const reply = await brokerRequest(socket, '/claim', { ...input, id: reserved.id }, signal);
    if (
      !('raw' in reply) ||
      ('origin' in reply ? reply.origin : 'MOCK') !== (input.origin ?? 'MOCK')
    )
      throw new InferenceDenied('UNKNOWN');
    return reply;
  };
}
