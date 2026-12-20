import { SignatureV4 } from '@smithy/signature-v4';
import { HttpRequest } from '@smithy/core/transport';
import { Sha256 } from '@smithy/core/checksum';
import type { BedrockRuntimeClient } from '@aws-sdk/client-bedrock-runtime';

const hostname = 'bedrock-mantle.us-east-1.api.aws';
const path = '/anthropic/v1/messages/count_tokens';
const maxBytes = 4096;
export function mantleCounter(
  credentials: BedrockRuntimeClient['config']['credentials'],
  send: typeof fetch = fetch,
) {
  const signer = new SignatureV4({
    credentials,
    service: 'bedrock-mantle',
    region: 'us-east-1',
    sha256: Sha256,
  });
  return async (prompt: { system: string; user: string }, signal: AbortSignal) => {
    signal.throwIfAborted();
    const body = JSON.stringify({
      model: 'anthropic.claude-haiku-4-5',
      system: prompt.system,
      messages: [{ role: 'user', content: prompt.user }],
    });
    const signed = await signer.sign(
      new HttpRequest({
        protocol: 'https:',
        hostname,
        path,
        method: 'POST',
        headers: {
          host: hostname,
          'content-type': 'application/json',
          'anthropic-version': '2023-06-01',
        },
        body,
      }),
    );
    signal.throwIfAborted();
    const response = await send('https://' + hostname + path, {
      method: 'POST',
      headers: signed.headers,
      body,
      signal,
      redirect: 'error',
    });
    if (
      !response.ok ||
      !response.body ||
      Number(response.headers.get('content-length')) > maxBytes
    ) {
      await response.body?.cancel();
      throw new Error('Mantle preflight unavailable');
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        signal.throwIfAborted();
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > maxBytes) {
          await reader.cancel();
          throw new Error('Mantle count response too large');
        }
        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }
    const result: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (
      !result ||
      typeof result !== 'object' ||
      !('input_tokens' in result) ||
      typeof result.input_tokens !== 'number' ||
      !Number.isSafeInteger(result.input_tokens) ||
      result.input_tokens <= 0 ||
      result.input_tokens > 2048
    )
      throw new Error('Invalid Mantle count');
    return result.input_tokens;
  };
}
