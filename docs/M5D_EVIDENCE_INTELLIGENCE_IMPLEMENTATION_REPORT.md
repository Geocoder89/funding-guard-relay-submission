# M5d.2 Guarded evidence context recovery and live preflight

Branch `feat/evidence-intelligence` at `ee6f0d7`. The current work is ready for independent source review. All inference in the rehearsal and tests was offline. The proposed live steps require separate authorization.

## Production change

The Bedrock path still uses `source-report-v4` and `observation-excerpts-v2`. It first runs the existing excerpt and financial validation. Only an output rejected solely for `UNSUPPORTED_BILL` can enter the new recovery path. The normalization helper matches a full original document consisting of the two exact affirmative clauses, **invoice total** followed by **remaining balance**, and checks the two candidates independently.

- One explicit bill ID must resolve uniquely within the scoped catalogue. A written project label, both reported bill and project IDs, both explicit currencies, each reported numeric string, the safely converted cents and each respective due-date value must agree. The invoice-total candidate has no date. The remaining-balance candidate must carry the exact valid original date.
- Each candidate must have one independently resolved original excerpt covering its own clause. The final period may be absent from the remaining-balance excerpt. Each excerpt must occur exactly once. The invoice-total candidate must pass the existing field checks. The balance candidate must fail only for missing bill support.
- Recovery appends the full original passage to the outstanding-balance candidate, preserves model candidate order and notes, and reruns the shared shape and existing financial and provenance checks. It succeeds only as `NEEDS_RESOLUTION` with both candidates retained. It never projects a single observation. The helper skips an already-attached or model-supplied context.

Other scoped obligations may appear in the catalogue. Each candidate still needs the one uniquely matched obligation identified in the source. Multiple obligations in the document, unrecognized financial relationships, missing or repeated excerpts, additional prose and invalid fields stay on the existing conservative path. The recovery rule covers this exact two-clause format only. It makes no general claim about supplier communication reliability.

### Captured replay and provenance

Before recovery, the exact captured attempt-five output matched 14 of 14 expected fields. The excerpts resolved uniquely at UTF-16 `[0, 42)` and `[44, 89)`. The balance excerpt lacked the bill identifier, so the original validator returned `INVALID_OUTPUT / UNSUPPORTED_BILL`. That result remains reproducible in the M5d.1 comparison.

The production recovery retains USD 10,000 invoice total and USD 8,000 outstanding balance with `NEEDS_RESOLUTION` and no projected observation. It attaches the full source at `[0, 90)` only to the balance candidate. The captured unrelated catalogue ambiguity remains verbatim, as do missing-field notes, original text and the exact raw provider response. A reply that originally includes the full context follows existing validation and carries no application attribution.

The optional metadata field `contextRecovery` records `shared-bill-context-v1`, the candidate index, matched obligation ID and half-open original source offsets. The shared contract checks that attribution identifies an actual validated Bedrock outstanding-balance span. Evidence detail labels only the added span **Application-attached source context**. The raw response remains separately inspectable under **Original provider output**. The existing JSON metadata persistence supports both shapes without a migration. PostgreSQL verified exact round-trip preservation before and after explicit confirmation, older provenance without the optional field, unchanged verified revisions after extraction and one new immutable revision after human confirmation.

| Changed file                                                     | Purpose                                                                                                                          |
| ---------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/application/extraction-provider.ts`                | Guarded helper, Bedrock-only attachment and revalidation. The historical validator entry point is unchanged.                     |
| `packages/contracts/src/index.ts`                                | Additive bound on server attribution in normalized provenance. Provider wire schema unchanged.                                   |
| `apps/web/src/evidence/Evidence.tsx`                             | Label application-attached context in existing evidence details.                                                                 |
| `apps/api/scripts/evaluate-bedrock.ts` and `evaluation-cases.ts` | Report bounded attribution and add one allowlisted, targeted supplier follow-up. The default eight-case corpus is unchanged.     |
| API and web tests                                                | Exact capture and variant replays, defensive cases, persisted provenance and confirmation, CLI single dispatch and presentation. |
| `docs/screenshots/m5d2/`                                         | Four screenshots from the successful offline browser rehearsal.                                                                  |

## Offline browser rehearsal

Headless Firefox exercised the existing React UI and Express application against a fresh schema in the disposable PostgreSQL 16 cluster. The server used the existing fixture extraction provider and mock V2 provider, wrapped only to count calls. The confirmation and evaluation went through normal HTTP routes. The version sequence was **1 → 2 → 3**.

1. At snapshot 1, Kitchen bill-a used `bill-a-revision-1` with USD 8,000 outstanding. The initial USD 4,000 Kitchen-to-Bathroom proposal was eligible for simulated selection.
2. The owner-facing evidence form sent the exact Kitchen fixture on the explicit mock extraction click. HTTP and the evidence panel showed the original text, exact span `[0, 64)`, mock origin and a USD 10,000 reported balance. The pending record was material. The verified bill stayed USD 8,000 at its original revision, and both original and alternative plans were blocked on a diagnostic reevaluation.
3. The target, amount, date and reason started blank and the confirmation control was disabled. Entering the target and correction and explicitly checking the verification box produced one new revision at snapshot 3. Original and extracted information remained available alongside the separate verified correction. An attempt to use the initial decision returned HTTP 409 `STALE_SNAPSHOT`.
4. Reevaluation showed both plans close Bathroom's USD 4,000 target. The original creates a USD 2,000 additional Kitchen obligation shortfall and newly exposes USD 15,000 in contingent expected receipts. The stored split transfers USD 2,000 each from Kitchen and Office and adds neither risk. The original remained blocked and the split eligible.
5. Baseline narrative loading used zero V2 calls. One explicit **Explain this decision** click invoked the mock once and displayed **Offline mock intelligence**. Exact financial facts, mandatory warnings and the available selection controls matched the deterministic baseline.

[Extraction](screenshots/m5d2/01-extraction.png) · [Blank human review](screenshots/m5d2/02-human-review.png) · [Confirmed evidence](screenshots/m5d2/03-confirmed-evidence.png) · [Final comparison](screenshots/m5d2/04-financial-comparison.png)

The browser ran the single-balance mock fixture. The two-clause recovery and attribution were verified through the exact captured response, isolated HTTP/PostgreSQL and the evidence-view regression. Setup and an early browser harness assertion were corrected before the successful fresh-schema rerun. The owner database is separate.

## Complete request sizing

The table measures the actual adapter's complete serialized Converse command input using the real schema and prompt with injected transport. The measurements include system text, escaped source and identifiers, inference profile, output settings and structured-output schema.

| Case                                               | UTF-8 bytes |
| -------------------------------------------------- | ----------: |
| Clear CLI                                          |       2,832 |
| Total and balance CLI                              |       2,858 |
| Adjustment CLI                                     |       2,821 |
| Payment CLI                                        |       2,820 |
| Missing fields CLI                                 |       2,823 |
| Competing observations CLI                         |       2,895 |
| Untrusted instruction CLI                          |       2,873 |
| Supplier email CLI                                 |       2,874 |
| Owner Kitchen browser, actual three-bill catalogue |       2,880 |
| Optional supplier follow-up CLI                    |       3,014 |

All measured extraction requests fit the unchanged 3,072-byte local-preflight ceiling. The optional follow-up has 58 bytes of headroom with the exact bundled fixture. These are byte measurements. Existing output limits, deadlines, the fixed profile, SDK settings, suspension and usage rules, and one-dispatch behavior are unchanged.

## Historical owner-operated instructions

The owner has completed the live gates and the evaluation is closed. Preserve the unused reservations. [Final live acceptance](M5D_EVIDENCE_INTELLIGENCE_LIVE_EVALUATION_REPORT.md)

Run from the repository root. The approved profile is `funding-guard` in `us-east-1`. Until approval, keep all live modes disabled. Keep the real ledgers intact. Read them before and after each separately approved invocation with:

```sh
ls -1 "$HOME/.funding-guard-bedrock-evaluation"
ls -1 "$HOME/.funding-guard-intelligence-v2-evaluation"
ls -1 "$HOME/.funding-guard-intelligence-evaluation"
```

The observed starting state was extraction attempts 1–9, V2 attempts 1–3, and suspended V1 attempts 1–6. There were no in-flight markers. Stop if an expected marker is missing, a new active or suspension marker appears, usage is unsettled, or a gate fails. The owner fixture is held in `funding_guard_m3a_test` on port **15436**. It was verified at snapshot 1, with no evidence or decisions and Kitchen at USD 8,000. It is distinct from the rehearsal database and existing local data.

### 1. Total-and-balance extraction CLI

```sh
env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN -u AWS_BEARER_TOKEN_BEDROCK \
  AWS_PROFILE=funding-guard AWS_REGION=us-east-1 \
  EVIDENCE_EXTRACTION_MODE=bedrock FINANCIAL_INTELLIGENCE_MODE=disabled \
  FINANCIAL_INTELLIGENCE_V2_MODE=disabled BEDROCK_PREFLIGHT_METHOD=local-bytes \
  BEDROCK_EVALUATION_APPROVAL=synthetic-us-profile-with-local-byte-limit \
  node --conditions=funding-guard-source --import tsx \
  apps/api/scripts/evaluate-bedrock.ts evaluate --case total-and-balance --cold-start
```

The explicit `--cold-start` option reuses the 120-second initialization allowance for this single allowlisted case. The case itself is the only dispatch, including if the existing grammar cache has expired. Omitting the flag keeps the ordinary 25-second evaluation deadline. The standalone `initialize` operation still targets the clear fixture. The command removes inherited static credentials and the Bedrock bearer token so the approved profile can supply authentication.

Expect one accounted extraction reservation, `attempt-10` if the prior state is unchanged. Require both labelled observations, valid spans, equal normalized values and `NEEDS_RESOLUTION` with `projected: false`. `contextRecovery` is present only if the application supplied the passage. A model reply with enough exact shared context can pass with null recovery attribution.

### 2. Clear Kitchen browser extraction

Terminal 1, after the first result is reviewed and this invocation is separately approved:

```sh
npm run build --workspace @funding-guard/contracts
env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN -u AWS_BEARER_TOKEN_BEDROCK \
  AWS_PROFILE=funding-guard AWS_REGION=us-east-1 \
  EVIDENCE_EXTRACTION_MODE=bedrock FINANCIAL_INTELLIGENCE_MODE=disabled \
  FINANCIAL_INTELLIGENCE_V2_MODE=disabled BEDROCK_PREFLIGHT_METHOD=local-bytes \
  BEDROCK_EVALUATION_APPROVAL=synthetic-us-profile-with-local-byte-limit \
  DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15436/funding_guard_m3a_test \
  PORT=3006 npm run dev --workspace @funding-guard/api
```

Terminal 2:

```sh
npm run dev --workspace @funding-guard/web -- --config "$PWD/.cache/m5d2-owner-vite.config.mts"
```

If the local ignored Vite config is missing, create `.cache/m5d2-owner-vite.config.mts` with:

```ts
import base from '../apps/web/vite.config.ts';
export default {
  ...base,
  server: { ...base.server, port: 5181, proxy: { '/api': { target: 'http://127.0.0.1:3006' } } },
};
```

Open `http://127.0.0.1:5181`. Evaluate the USD 4,000 Kitchen-to-Bathroom transfer with Bathroom as the alternatives target. In Evidence, choose **Supplier email**. Use source reference `Synthetic Kitchen supplier confirmation`, observation timestamp `2026-11-30T12:00:00Z`, and paste the exact text below:

> Kitchen bill-a outstanding balance USD 10,000.00 due 2026-12-01.

Verify that the button says **Request AI-assisted extraction** and click once. Expect **Amazon Bedrock**, `EXTRACTED`, material pending evidence at snapshot 2, exact original source and unchanged verified USD 8,000. Expect one accounted extraction reservation, normally `attempt-11`. Stop if extraction falls back, provenance differs or usage is unsettled. With the supported source visible, choose bill-a and enter USD 10,000, `2026-12-01`, a verification reason and the explicit acknowledgement. Confirm, verify snapshot 3 and the new revision, then reevaluate and inspect the proposal and split. The deterministic narrative uses no inference. This browser journey takes priority over the optional supplier CLI run.

### 3. Optional supplier follow-up CLI

Run only if the earlier two gates pass and a specific review question justifies a third extraction reservation. The bundled message adds supplier delivery and follow-up prose around an explicit obligation. The expected acceptance is a source-grounded candidate with `NEEDS_RESOLUTION` and no projection.

```sh
env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN -u AWS_BEARER_TOKEN_BEDROCK \
  AWS_PROFILE=funding-guard AWS_REGION=us-east-1 \
  EVIDENCE_EXTRACTION_MODE=bedrock FINANCIAL_INTELLIGENCE_MODE=disabled \
  FINANCIAL_INTELLIGENCE_V2_MODE=disabled BEDROCK_PREFLIGHT_METHOD=local-bytes \
  BEDROCK_EVALUATION_APPROVAL=synthetic-us-profile-with-local-byte-limit \
  node --conditions=funding-guard-source --import tsx \
  apps/api/scripts/evaluate-bedrock.ts evaluate --case supplier-follow-up
```

One accounted dispatch at the expected starting count produces `attempt-12`. No retry is authorized.

### Optional separately approved V2 browser explanation

Stop the extraction-enabled API with Ctrl-C. Keep the same owner database at snapshot 3. Start a separate API process with extraction and V1 disabled:

```sh
env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN -u AWS_BEARER_TOKEN_BEDROCK \
  AWS_PROFILE=funding-guard AWS_REGION=us-east-1 \
  EVIDENCE_EXTRACTION_MODE=disabled FINANCIAL_INTELLIGENCE_MODE=disabled \
  FINANCIAL_INTELLIGENCE_V2_MODE=bedrock \
  INTELLIGENCE_V2_EVALUATION_APPROVAL=synthetic-narrative-v2-six-dispatches \
  DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15436/funding_guard_m3a_test \
  PORT=3006 npm run dev --workspace @funding-guard/api
```

Refresh the frontend and reevaluate the Revised Kitchen proposal. Verify the baseline and unchanged ledgers, then click **Explain this decision** once after approval. Expect **Bedrock-prioritized intelligence**, unchanged comparison, mandatory warnings and selection eligibility, and one accounted V2 reservation, normally `attempt-4`. The extraction ledger must stay unchanged. Check the `INTELLIGENCE_V2_TRANSPORT` record and stop on unexpected usage or fallback. The browser retains its existing interactive deadline, so a cold grammar start remains a limitation.

Stop the development servers with Ctrl-C. Stop or restart only the disposable cluster as follows. This preserves the prepared data.

```sh
/Library/PostgreSQL/16/bin/pg_ctl -D /tmp/fg-m5d2.oDXMj4/data -m fast -w stop
/Library/PostgreSQL/16/bin/pg_ctl -D /tmp/fg-m5d2.oDXMj4/data -l /tmp/fg-m5d2.oDXMj4/postgres.log \
  -o "-h 127.0.0.1 -p 15436 -k /tmp/fg-m5d2.oDXMj4" -w start
```

## Validation

| Check                                                   | Actual result                                                                                                                                                                                                   |
| ------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                                         | Passed. Lint, formatting, type checks, production build and 852 standard tests across 34 files.                                                                                                                 |
| `npm run check:database`                                | Passed. 126 tests across four suites using the established isolated synthetic URL on port 15435.                                                                                                                |
| `npm run smoke:api`                                     | Passed. Compiled backend liveness and graceful shutdown.                                                                                                                                                        |
| `npm audit --audit-level=high`                          | Passed. Zero reported vulnerabilities.                                                                                                                                                                          |
| `npm audit --omit=dev --audit-level=high`               | Passed. Zero reported vulnerabilities.                                                                                                                                                                          |
| `git diff --check` and untracked-file whitespace checks | Passed.                                                                                                                                                                                                         |
| Offline owner startup                                   | Passed. The actual API and Vite dev scripts served the pristine owner snapshot through the documented loopback proxy with extraction and both intelligence modes disabled. Both servers were stopped afterward. |

The full suite preserved the 943-test baseline and added 34 standard and one PostgreSQL regression, for **978 distinct tests**. Build output retained the existing Zod annotation and local npm configuration warnings. The first rehearsal setup applied existing migrations to a scratch database on the older disposable cluster before the seed CLI rejected its name. That database remains unseeded. The successful rehearsal and untouched owner fixture used a separate disposable cluster with names supported by the seed CLI.

All ledger entry names, ownership modes, inodes and modification/change timestamps matched the read-only before/after snapshots. The three extraction and three V2 reservations remain unused. This assignment made no AWS requests and left source changes uncommitted for independent review.

## M5d.2a targeted cold-start preflight

The offline CLI rejects `--cold-start` without an explicit allowlisted case, in `initialize`, and with repeated or conflicting options before provider construction. The CLI passes the existing 120-second initialization duration to the original inference abort signal for that one case. Provider construction, native schema, prompt, byte and token limits, accounting and suspension rules use the existing path. Interactive extraction keeps the 25-second provider, 60-second application and 75-second frontend deadlines.

The pinned Bedrock SDK uses the Smithy Node HTTP/2 handler for this client. Inspection of the installed SDK and handler found no configured per-request or default stream inactivity timeout for this path. The isolated HTTP/2 session defaults to 300 seconds of inactivity, so it does not cut short the 120-second CLI allowance. The adapter forwards the CLI abort signal to Converse and keeps SDK maximum attempts at one. This was verified from the installed code without contacting AWS.

M5d.2a changed only `apps/api/scripts/evaluate-bedrock.ts`, `apps/api/test/evaluation-cli.test.ts` and this report. All 23 focused CLI tests passed. The temporary-ledger regression confirms one reservation and one Converse dispatch with either deadline, followed by rejection without dispatch when the ledger is exhausted. Seven invalid cold-start invocations are rejected before configuration.

| Check                                     | M5d.2a result                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm run check`                           | Passed. 860 standard tests, lint, formatting, type checks and production build.                 |
| `npm run check:database`                  | Passed. 126 tests against the established isolated synthetic PostgreSQL on loopback port 15435. |
| `npm run smoke:api`                       | Passed. Compiled liveness and graceful shutdown.                                                |
| `npm audit --audit-level=high`            | Passed. Zero vulnerabilities reported.                                                          |
| `npm audit --omit=dev --audit-level=high` | Passed. Zero vulnerabilities reported.                                                          |
| `git diff --check`                        | Passed.                                                                                         |

The combined **986-test** result preserves the 978-test baseline and adds eight CLI regressions. All three ledger metadata snapshots matched before and after validation. The owner subsequently completed the live gates recorded in the final acceptance report.
