# M5c.5b Intelligence V2 live integration preflight

**Historical preflight.** The owner-operated V2 evaluation is closed. See the [final live evaluation report](M5C_INTELLIGENCE_V2_LIVE_EVALUATION_REPORT.md). Retain the unused reservations.

M5c.5b is an offline preflight on `feat/financial-intelligence`. It prepares a separately governed V2 evaluation for independent review. The real V2 ledger is absent and this assignment made no AWS requests.

## Independent review findings

| Finding | Correction                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| V2-I01  | The runtime passes a bounded validation reason, trusted protocol and provider origin through application services to the server's `INTELLIGENCE_ORDERING_REJECTED` observer. The owner CLI reports the bounded reason alongside outcome metadata. Observer exceptions leave deterministic fallback available. These diagnostics exclude raw responses, submitted source, credentials and arbitrary model references. |
| V2-I02  | The proposal headline distinguishes a new obligation shortfall from an increase to an existing account shortfall. The detail claim labels obligation shortfalls and reserve deficiencies separately, using the engine's before/after facts. Regressions cover new, worsening and mixed obligation/reserve cases.                                                                                                     |
| V2-I03  | The shared response contract requires exact mandatory-warning IDs and matching content from the supported sections. Objective and comparison substitutions fail even with the same count. Tests also reject altered scope or facts.                                                                                                                                                                                  |
| V2-I04  | V2 explains recorded movement permission separately from simulated selection eligibility. A permitted transfer can still be blocked for selection. Existing eligibility, financial calculations and V1 response wording are preserved.                                                                                                                                                                               |

## Transport and governance

The live V2 transport uses the existing Claude Haiku 4.5 US inference profile `us.anthropic.claude-haiku-4-5-20251001-v1:0` in `us-east-1`. It requires both `FINANCIAL_INTELLIGENCE_V2_MODE=bedrock` and the exact V2 approval value below. It rejects live configuration in tests and CI, and rejects any process configuration enabling multiple live providers across extraction, V1 and V2. SDK endpoint overrides are disabled and SDK maximum attempts is one. Disabled and mock modes are available offline. With no explicit V2 mode, it uses mock only for the established V1 mock configuration. Otherwise it stays disabled.

The complete serialized Converse command envelope is capped at 12,288 UTF-8 bytes. Generation remains capped at 1,024 tokens and structured output at 4,096 bytes. Missing or inconsistent usage, reported input above 8,192 tokens, or an uncertain dispatched outcome triggers suspension. The existing deadlines remain 25 seconds for the interactive API, 35 seconds on the frontend, 150 seconds in the owner CLI and 160 seconds at the SDK transport. A cold grammar compilation can exceed the interactive deadline, so start with the approved CLI evaluation. That first case doubles as the warmup. Grammar caching can expire, and a later cold start remains possible.

The proposed V2 session has six dispatch reservations in `~/.funding-guard-intelligence-v2-evaluation`. The fixed path must exist, be owned by the runtime user and be a private mode-0700 directory. The ledger checks for contiguous private append-only attempt markers, acquires an exclusive in-flight marker and persists the reservation before allowing dispatch. A missing ledger or missing approval fails closed. A crash or an unaccounted dispatch can leave the session locked or suspended and requires review. If directory synchronization fails after successful removal of an accounted attempt's in-flight marker, marker presence is uncertain. The attempt reservation was already persisted. Automated ledger tests used disposable temporary directories.

Read-only before/after metadata snapshots matched. The V1 intelligence ledger has six attempts and a suspension marker, with one unresolved usage outcome from attempt six. The extraction ledger has nine attempts, no active or suspension marker and three unused slots. The V2 ledger directory is absent. Retain both historical ledgers permanently.

Known historical estimated spend is USD 0.0474914, plus the unknown cost of V1 attempt six. At the evaluation's estimate of USD 1.10 per million input tokens and USD 5.50 per million output tokens, six V2 dispatches each at 8,192 input and 1,024 output tokens would cost approximately USD 0.0878592. The resulting cumulative estimate under those assumptions is USD 0.1353506 plus the unknown charge. The input threshold is enforced after usage is reported. Serialized byte measurements are neither exact token counts nor billing guarantees. The allowance limits local session reservations, and these estimates have not been reconciled against AWS billing.

## Owner evaluation CLI

The CLI validates a single `--case` before constructing its provider. Valid cases are `initial`, `revised-kitchen`, `restricted` and `pending-evidence`. It computes the deterministic baseline, then requests a single enhancement. Its JSON reports case, origin, accepted and baseline emphasis, grounding, equality of facts and mandatory warnings, dependency edge attribution, review coverage, fallback and bounded rejection classification, and transport measurements. Those measurements include command bytes, reported usage, total and service latency, stop reason and outcome. Cost is estimated when input and output usage are available. Unaccepted enhancement or changed facts or warnings produces a nonzero exit. Comparisons describe observable ordering or emphasis changes. Customer usefulness remains untested.

Measured complete serialized command envelopes in the offline preflight:

| Case                                          |      Bytes |
| --------------------------------------------- | ---------: |
| Initial                                       |      2,557 |
| Revised Kitchen                               |      3,447 |
| Restricted                                    |      4,242 |
| Pending evidence                              |      3,347 |
| Five previously saved browser decision inputs | 3,447 each |

These measurements use the actual V2 Converse command constructor with synthetic inputs. Signed headers and the provider's tokenization and grammar overhead are outside the measurement.

## Offline browser preparation

A disposable PostgreSQL 16 cluster was started on loopback port 15435. Existing migrations and seed scripts prepared its synthetic database. The verified Kitchen obligation was revised to USD 10,000 through manual evidence submission and explicit confirmation in the existing application services. The resulting snapshot is version 3. Existing demo data were left alone.

The prepared scenario evaluates a USD 4,000 Kitchen-to-Bathroom transfer. Both the proposal and stored split close Bathroom's USD 4,000 gap. The proposal introduces a USD 2,000 Kitchen obligation shortfall and exposes USD 15,000 of expected receipts. The stored split transfers USD 2,000 from Kitchen and USD 2,000 from Office, with no additional shortfall or newly exposed receipts.

Headless Firefox exercised the React application, Express routes and this PostgreSQL fixture with synthetic provider responses. The initial narrative appeared with zero dispatches. An explicit explanation click triggered one mock call, displayed the offline mock origin and changed the headline to expected-receipt exposure. The comparison, warnings and selection controls remained visible. Disabled mode kept the deterministic origin. Malformed and wrong-decision responses preserved the baseline, while a definitive stale response removed it and prevented further explanation for that saved decision. The harness finished with exactly one mock dispatch. A separate smoke check exercised the documented API and Vite startup scripts with AI disabled. The loopback proxy served the prepared snapshot at version 3, and both dev servers were shut down afterward.

## Owner-operated live steps after independent approval

These commands are for the next separately authorized session. Run them from the repository root. After explicit approval of the six-dispatch session, initialize the missing directory once. If it already exists, stop and inspect it. Preserve its history and any markers.

```sh
mkdir -m 700 "$HOME/.funding-guard-intelligence-v2-evaluation"
```

Run one approved CLI case first:

```sh
env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN \
  AWS_PROFILE=funding-guard AWS_REGION=us-east-1 \
  EVIDENCE_EXTRACTION_MODE=disabled FINANCIAL_INTELLIGENCE_MODE=disabled \
  FINANCIAL_INTELLIGENCE_V2_MODE=bedrock \
  INTELLIGENCE_V2_EVALUATION_APPROVAL=synthetic-narrative-v2-six-dispatches \
  node --conditions=funding-guard-source --import tsx apps/api/scripts/evaluate-narrative.ts --case revised-kitchen
```

Inspect the CLI JSON and ledger read-only. Expect one new attempt marker for an accounted dispatch. Stop for review on a nonzero exit, fallback, timeout, unsettled usage, or an active or suspension marker. Proceed to a separately approved browser invocation only after reviewing the CLI result.

Build the shared contract, then start the API in one terminal:

```sh
npm run build --workspace @funding-guard/contracts
env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN \
  AWS_PROFILE=funding-guard AWS_REGION=us-east-1 \
  EVIDENCE_EXTRACTION_MODE=disabled FINANCIAL_INTELLIGENCE_MODE=disabled \
  FINANCIAL_INTELLIGENCE_V2_MODE=bedrock \
  INTELLIGENCE_V2_EVALUATION_APPROVAL=synthetic-narrative-v2-six-dispatches \
  DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15435/funding_guard_m3a_test \
  PORT=3005 npm run dev --workspace @funding-guard/api
```

In a second terminal, start the frontend using the prepared local proxy config:

```sh
npm run dev --workspace @funding-guard/web -- --config "$PWD/.cache/m5c/v2-preflight-vite.config.mts"
```

The API binds to `127.0.0.1:3005` and the frontend to `127.0.0.1:5180`. The proxy config is local to this workspace. If it is absent, create it with this content before starting Vite:

```ts
import base from '../../apps/web/vite.config.ts';
export default {
  ...base,
  server: { ...base.server, port: 5180, proxy: { '/api': { target: 'http://127.0.0.1:3005' } } },
};
```

Open `http://127.0.0.1:5180`. In Funding decisions, evaluate the USD 4,000 Kitchen-to-Bathroom transfer with Bathroom as the funding target. Inspect the deterministic narrative and verify that the ledger has not advanced. Click **Explain this decision** once after approval. Inspect the Bedrock origin, the unchanged comparison, mandatory warnings, recorded dependency relationships, provider-prioritized explanation and unchanged selection controls. Compare the bounded `INTELLIGENCE_V2_TRANSPORT` record with the next single ledger reservation. If enhancement falls back, capture only the bounded classifications and stop for review. A cached enhancement can use zero new reservations, so use a freshly evaluated decision for the approved check.

Use Ctrl-C to stop both dev servers. To restart or stop only the disposable PostgreSQL cluster, use the commands below. Stopping preserves the prepared fixture. Delete the disposable directory only after it is stopped and the owner no longer needs it.

```sh
/Library/PostgreSQL/16/bin/pg_ctl -D /tmp/fg-v2-preflight.WxmJcf/data -l /tmp/fg-v2-preflight.WxmJcf/postgres.log -w start
/Library/PostgreSQL/16/bin/pg_ctl -D /tmp/fg-v2-preflight.WxmJcf/data -m fast -w stop
```

## Validation

| Check                                     | Result                                                                              |
| ----------------------------------------- | ----------------------------------------------------------------------------------- |
| `npm run check`                           | Passed. 782 standard tests, lint, formatting, type checking and build.              |
| `npm run check:database`                  | Passed. 125 PostgreSQL tests using the isolated synthetic loopback URL.             |
| `npm run smoke:api`                       | Passed. Compiled API liveness and graceful shutdown with all AI providers disabled. |
| `npm audit --audit-level=high`            | Passed. Zero vulnerabilities reported.                                              |
| `npm audit --omit=dev --audit-level=high` | Passed. Zero vulnerabilities reported.                                              |
| `git diff --check`                        | Passed.                                                                             |

Total test baseline is 907, including the original 891 and 16 additional offline regressions. Build emitted the existing Zod annotation warnings. npm reported an unrecognized local `python` configuration. Live V2 provider acceptance, service timing and billing remain unverified. No dependencies, schema, migrations, financial algorithms or existing ledger state changed.
