import { createHash } from 'node:crypto';
import { z } from 'zod';
import { excerptPromptVersion, excerptSchemaVersion, idSchema } from '@funding-guard/contracts';
import {
  extractionConverseCommand,
  profile,
  localRequestByteLimit,
} from '../application/bedrock.js';
import { excerptInstruction } from '../application/extraction-provider.js';
import { narrativeConverseCommand } from '../application/narrative-bedrock.js';
import {
  canonicalNarrativeJson,
  narrativePromptVersion,
  narrativeProtocol,
} from '../application/narrative.js';
import type { NarrativeInput } from '../application/narrative.js';

export const reservation = 20_000n;
export const policy = 'synthetic-proof-v1';
export const region = 'us-east-1';
export const model = 'anthropic.claude-haiku-4-5-20251001-v1:0';
export const sha = (bytes: string) => createHash('sha256').update(bytes, 'utf8').digest('hex');
export const hashSchema = z.string().regex(/^[a-f0-9]{64}$/);
export const uuid = z.uuid();
const extraction = z.strictObject({
  source: z.string().min(1).max(8000),
  obligations: z.array(z.strictObject({ id: idSchema, projectId: idSchema })).max(20),
});
const option = z.strictObject({
  ref: z.string().regex(/^c[1-9][0-9]{0,2}$/),
  meaning: z.string().max(4000),
});
const narrative = z.strictObject({
  version: z.literal(narrativeProtocol),
  objective: option,
  comparison: option.nullable(),
  emphasis: z
    .array(
      option.extend({
        dependency: z
          .string()
          .regex(/^c[1-9][0-9]{0,2}$/)
          .nullable(),
        category: z.string().max(64),
        scope: z.string().max(64),
        edges: z.array(z.tuple([idSchema, idSchema, idSchema, idSchema])).max(128),
      }),
    )
    .min(1)
    .max(128),
  review: z.array(option.extend({ scope: z.string().max(64), kind: z.string().max(64) })).max(128),
  donorConstraints: z
    .array(
      z.strictObject({
        accountId: idSchema,
        reasons: z.array(z.string().regex(/^[A-Z][A-Z_]{0,79}$/)).max(32),
        permittedCapacityCents: z.number().int().nonnegative(),
      }),
    )
    .max(128),
  pendingEvidence: z.array(z.strictObject({ obligationId: idSchema.nullable() })).max(128),
});
export const envelope = z.discriminatedUnion('operation', [
  z.strictObject({ operation: z.literal('EXTRACTION'), payload: extraction }),
  z.strictObject({ operation: z.literal('NARRATIVE_V2'), payload: narrative }),
]);
export type Payload = z.infer<typeof envelope>;

export function exactCommand(input: Payload, origin: 'MOCK' | 'BEDROCK' = 'MOCK') {
  const isExtraction = input.operation === 'EXTRACTION';
  const command = isExtraction
    ? extractionConverseCommand(excerptInstruction, JSON.stringify(input.payload))
    : narrativeConverseCommand(canonicalNarrativeJson(input.payload));
  const bytes = JSON.stringify(
    origin === 'BEDROCK' ? { ...command.input, serviceTier: { type: 'default' } } : command.input,
  );
  if (Buffer.byteLength(bytes, 'utf8') > (isExtraction ? localRequestByteLimit : 12_288))
    return null;
  return {
    bytes,
    origin,
    configVersion: origin === 'BEDROCK' ? 'standard-converse-v1' : 'synthetic-converse-v1',
    digest: sha(bytes),
    profile,
    model,
    region,
    prompt: isExtraction ? excerptPromptVersion : narrativePromptVersion,
    schema: isExtraction ? excerptSchemaVersion : narrativeProtocol,
    maxOutput: isExtraction ? 2048 : 1024,
    operation: input.operation,
  };
}
export type CommandIdentity = NonNullable<ReturnType<typeof exactCommand>>;

export interface CostProof extends Omit<CommandIdentity, 'bytes'> {
  policy: typeof policy;
  expires: Date;
  maxInput: number;
  maximumCost: bigint;
}
export type CostBound = (command: CommandIdentity, now: Date) => CostProof | null;

// USD microdollars per million tokens; exact round-up includes both billable dimensions.
export const cost = (input: number, output: number) =>
  (BigInt(input) * 1_100_000n + BigInt(output) * 5_500_000n + 999_999n) / 1_000_000n;

// A synthetic policy declaration for the mock transport alone. No provider count or
// claim about billable Bedrock tokenization is made. The broker has no live factory.
export const mockCostBound: CostBound = (command, now) => {
  const maxInput = command.operation === 'EXTRACTION' ? 4096 : 8192;
  return {
    origin: command.origin,
    configVersion: command.configVersion,
    operation: command.operation,
    digest: command.digest,
    profile: command.profile,
    model: command.model,
    region: command.region,
    prompt: command.prompt,
    schema: command.schema,
    maxOutput: command.maxOutput,
    policy,
    expires: new Date(now.getTime() + 30_000),
    maxInput,
    maximumCost: cost(maxInput, command.maxOutput),
  };
};

export function validProof(
  proof: CostProof | null,
  command: CommandIdentity,
  now: Date,
): proof is CostProof {
  return (
    !!proof &&
    proof.policy === policy &&
    proof.origin === 'MOCK' &&
    command.origin === 'MOCK' &&
    proof.configVersion === command.configVersion &&
    proof.digest === command.digest &&
    proof.operation === command.operation &&
    proof.profile === command.profile &&
    proof.model === command.model &&
    proof.region === command.region &&
    proof.prompt === command.prompt &&
    proof.schema === command.schema &&
    proof.maxOutput === command.maxOutput &&
    proof.expires instanceof Date &&
    proof.expires.getTime() > now.getTime() &&
    Number.isSafeInteger(proof.maxInput) &&
    proof.maxInput > 0 &&
    proof.maxInput <= 8192 &&
    proof.maximumCost === cost(proof.maxInput, proof.maxOutput) &&
    proof.maximumCost <= reservation
  );
}

export function narrativePayload(input: NarrativeInput) {
  return envelope.parse({ operation: 'NARRATIVE_V2', payload: input });
}
