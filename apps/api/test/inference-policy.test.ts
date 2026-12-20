import { expect, test } from 'vitest';
import { kitchenSource } from '../src/application/extraction-provider.js';
import { cost, exactCommand, mockCostBound, validProof } from '../src/inference/policy.js';

const cmd = exactCommand({
  operation: 'EXTRACTION',
  payload: {
    source: kitchenSource,
    obligations: [{ id: 'bill-a', projectId: 'project-a' }],
  },
})!;
const now = new Date('2026-12-08T14:00:00Z');

test('mock certification binds the exact complete command and costs round up in integer microdollars', () => {
  expect(cost(1, 0)).toBe(2n);
  expect(cost(4096, 2048)).toBe(15770n);
  const proof = mockCostBound(cmd, now)!;
  expect(validProof(proof, cmd, now)).toBe(true);
  expect(validProof({ ...proof, region: 'us-west-2' }, cmd, now)).toBe(false);
  expect(validProof({ ...proof, expires: now }, cmd, now)).toBe(false);
  expect(validProof({ ...proof, maxInput: 1 }, cmd, now)).toBe(false);
  expect(validProof({ ...proof, digest: 'a'.repeat(64) }, cmd, now)).toBe(false);
  expect(cmd.bytes).toContain('outputConfig');
  expect(cmd.bytes).toContain('inferenceConfig');
  expect(
    exactCommand({
      operation: 'EXTRACTION',
      payload: { source: 'é'.repeat(4000), obligations: [] },
    }),
  ).toBeNull();
});
