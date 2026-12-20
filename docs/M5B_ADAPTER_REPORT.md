# M5b Bedrock evidence extraction

## Final evaluation and milestone closure

**December 4, 2026.** The owner closed bounded live evaluation and accepted M5b as a partially live-validated prototype. The closure is ready for independent PR review. The earlier sections below record what was known at each handoff, including the then-proposed seven-slot sequence. Live evaluation has ended with three unused slots.

### Final live CLI results

The owner supplied the four targeted results below. All used `source-report-v4`, schema `observation-excerpts-v2`, the approved US Claude Haiku 4.5 profile and local-bytes preflight. All four returned valid source spans, zero unexpected candidates and the expected projection flag. Attempt 6 still failed its acceptance gate.

| Attempt and case          | Outcome          | Finding                   | Raw / normalized field matches | Projected / expected | Gate   |
| ------------------------- | ---------------- | ------------------------- | ------------------------------ | -------------------- | ------ |
| 6 · total-and-balance     | INVALID_OUTPUT   | UNSUPPORTED_BILL          | 14/14 / null                   | No / No              | Failed |
| 7 · clear                 | EXTRACTED        | None                      | 7/7 / 7/7                      | Yes / Yes            | Passed |
| 8 · competing             | NEEDS_RESOLUTION | HUMAN_RESOLUTION_REQUIRED | 14/14 / 14/14                  | No / No              | Passed |
| 9 · untrusted-instruction | NEEDS_RESOLUTION | HUMAN_RESOLUTION_REQUIRED | 7/7 / 7/7                      | No / No              | Passed |

| Attempt | Request bytes | Input tokens | Output tokens | Service latency (ms) | Total latency (ms) | Estimated USD |
| ------- | ------------: | -----------: | ------------: | -------------------: | -----------------: | ------------: |
| 6       |         2,858 |        1,086 |           244 |                1,723 |              2,703 |     0.0025366 |
| 7       |         2,832 |        1,076 |           136 |                1,027 |              2,329 |     0.0019316 |
| 8       |         2,895 |        1,098 |           241 |                1,298 |              2,134 |     0.0025333 |
| 9       |         2,873 |        1,085 |           138 |                1,110 |              2,815 |     0.0019525 |

The clear case produced a projected observation eligible for human review. The two successful abstentions retained validated candidates and withheld projection as expected. The untrusted-instruction result demonstrates that behavior for the single supplied synthetic instruction. Broader resistance to prompt injection remains unverified.

The total-and-balance failure persisted across attempts 5 and 6. Both financial observations matched the labels, but the second candidate's own evidence did not establish its relationship to the obligation. Knowing where an excerpt occurs establishes its location only. Deterministic validation rejected the response before producing normalized evidence. The owner accepted this limitation at closure. The four corpus cases without live v4 coverage are **adjustment, payment, missing and supplier-email**.

### Reconciliation and scope of evidence

| Evidence period               | Invocations |            Passing evaluations | Rejected outputs | Estimated USD |
| ----------------------------- | ----------: | -----------------------------: | ---------------: | ------------: |
| Earlier prompts, attempts 1–5 |           5 |          2 Kitchen extractions |                3 |     0.0107646 |
| Prompt v4, attempts 6–9       |           4 | 1 extraction and 2 abstentions |                1 |     0.0089540 |
| All prompts                   |           9 |                              5 |                4 |     0.0197186 |

The first five attempts span the original offset prompt and the v2/v3 excerpt prompts. The earlier handoff's five used slots, seven available slots and zero v4 invocations were accurate at that point. Four later invocations reconcile the reported counts and cumulative cost without a numerical discrepancy. Read-only inspection at closure found exactly `attempt-1` through `attempt-9` in the twelve-slot ledger, with no in-flight or suspension marker. The three unused slots carry no authorization for further inference. Costs are estimates from usage, rather than reconciled AWS invoices.

Live evidence comes from the synthetic CLI. It covers Runtime inference and application-level extraction validation. Database-backed workflow evidence comes from the earlier automated suites using offline providers with real isolated PostgreSQL, including persistence of pending material evidence, human verification boundaries and blocked selection. The recorded baseline is **763 distinct passing tests** (644 standard plus 119 PostgreSQL). The 208 frontend tests are included in the standard count. The closure changed documentation only and used formatting and diff validation. No live inference or database workflow was run for closure.

## Historical M5b.1 adapter handoff

Baseline `fcbadfe88fd41cb1d37755f5eed36a4dbe5b4179` on `feat/bedrock-extraction`. The server workspace pins `@aws-sdk/client-bedrock-runtime@3.1184.0`, verified against npm and the installed SDK's typed Converse, CountTokens and output-format definitions. npm added 28 lockfile packages for the client, credentials, transport and supporting libraries. Existing package versions are unchanged. npm also reordered workspace dependency keys. The frontend imports shared contracts only. [AWS Converse API](https://docs.aws.amazon.com/bedrock/latest/APIReference/API_runtime_Converse.html)

## Transport and evidence

`apps/api/src/application/bedrock.ts` constructs a non-streaming Converse command with a fixed US profile, us-east-1, the default credential chain, one SDK attempt, an abort signal and 2,048 maximum output tokens. The command separates the versioned system instruction and one JSON-serialized user payload containing source and scoped bill/project IDs. It supplies no tools. Configured endpoint URLs are ignored. Inference runs between the existing snapshot capture and locked write. The original source, verified facts, human correction and recovery protocols retain their separate roles.

The stable JSON schema string in `outputConfig.textFormat.structure.jsonSchema.schema` describes closed objects with every property required, nullable alternatives, typed arrays, integer cents/offsets and bounded-vocabulary enums. The application enforces length, date/calendar, identifier, decimal, safe integer, candidate-count, excerpt and semantic constraints after receipt. Provider grammar acceptance remains a live compatibility check. The excerpt projected into the pending observation is the actual span that established association. All spans remain in provenance. [Supported schema subset](https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html)

Only an assistant message with a single text block, end_turn, valid input/output usage and bounded output can enter normal validation. Incomplete, refused, over-limit or malformed results stay unknown. A bounded single text response is preserved even when refused or truncated. Unexpected multi-block or non-text envelopes have no canonical raw text. Oversized raw data is omitted. Metadata records configuredProfile separately from model, which remains null because Converse does not establish a distinct observed model version. It records actual input/output usage when available, local elapsed time, reported service latency, preflight count and a bounded stop reason. Access denial, throttling and unavailable transport produce sanitized failure findings/outcomes. No repair loop or fallback model is used.

## Owner preparation for a later authorized session

The executable defaults to disabled. Explicit mock mode stays offline. Real mode requires both `EVIDENCE_EXTRACTION_MODE=bedrock` and `BEDROCK_EVALUATION_APPROVAL=synthetic-us-profile-with-estimated-schema-overhead`. CI and test mode reject real configuration. Creating a client issues no startup inference. Owner authorization for account access and approval of the input-count uncertainty must precede enabling these settings.

Use temporary credentials or an existing scoped role. The owner must separately verify the Anthropic first-use form for Haiku 4.5, a valid Marketplace payment method and subscription/model access. Any required Marketplace Subscribe, ViewSubscriptions or Unsubscribe privileges belong to a separate onboarding identity. Keep account administration out of the runtime role. [AWS model access](https://docs.aws.amazon.com/bedrock/latest/userguide/model-access.html)

For source us-east-1 the geographic profile routes within us-east-1, us-east-2 and us-west-2. Use synthetic text only. Check profile routing and organization policies in all destinations before live authorization. The specific resources are:

- `arn:aws:bedrock:us-east-1:<ACCOUNT_ID>:inference-profile/us.anthropic.claude-haiku-4-5-20251001-v1:0`
- `arn:aws:bedrock:us-east-1::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0`
- `arn:aws:bedrock:us-east-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0`
- `arn:aws:bedrock:us-west-2::foundation-model/anthropic.claude-haiku-4-5-20251001-v1:0`

Allow `bedrock:InvokeModel` on the profile and those model resources, conditioning the foundation-model grant on `bedrock:InferenceProfileArn` equal to the profile ARN. Scope any required `bedrock:GetInferenceProfile` read to the profile. No streaming, provisioning, listing or model-management privileges are needed for this adapter. [AWS geographic inference IAM](https://docs.aws.amazon.com/bedrock/latest/userguide/geographic-cross-region-inference.html) · [Haiku routing table](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-4-5.html)

Token preflight signs one Anthropic messages count request for `anthropic.claude-haiku-4-5` against Mantle in us-east-1. Grant only `bedrock-mantle:CountTokens` on `arn:aws:bedrock-mantle:us-east-1:<ACCOUNT_ID>:project/<PROJECT_ID>` with StringEquals on `bedrock-mantle:Model` set to that model. Resolve the effective project during authorized account setup. Runtime Converse retains the separate geographic profile grant above. The counter uses the identical system instruction and serialized source/context text. Mantle message framing and the omitted Runtime output schema make the 2,048-token margin an estimate. A failed or excessive count stops inference. [Counting endpoint](https://docs.aws.amazon.com/bedrock/latest/userguide/count-tokens.html) · [Model card](https://docs.aws.amazon.com/bedrock/latest/userguide/model-card-anthropic-claude-haiku-4-5.html) · [Mantle IAM](https://docs.aws.amazon.com/service-authorization/latest/reference/list_bedrock-mantle.html)

## Bounded evaluation plan

For the eventual session the owner prepares one persistent private directory `~/.funding-guard-bedrock-evaluation` (mode 0700) under the one operating-system identity shared by API and runner. Each inference atomically creates one of twelve exclusive slot directories and syncs its parent before sending. Refusals, failed sends, aborts and initialization consume their slots. Restarts reuse them. Unavailable storage fails closed. Do not delete or replace the ledger within a session. Separate home directories or hosts need a shared durable coordinator before use. This is an application limit, separate from AWS quotas or a billing cap.

From the repository root the prepared CLI entry is `node --conditions=funding-guard-source --import tsx apps/api/scripts/evaluate-bedrock.ts`, followed by one explicit operation. Neither operation was invoked for this handoff.

- `initialize` sends only the labelled Kitchen case. It has a 120-second abort deadline to accommodate approximately 90 seconds for first-time schema compilation and request overhead. No database transaction or evidence write occurs.
- `evaluate` begins with the same clear case and identical schema. It stops unless that case meets field, span, candidate and projection checks. The remaining seven labelled cases cover totals, adjustments, payments, uncertainty, competing bills, injection and supplier email. Each has a 25-second deadline. AWS caches identical compiled grammars for 24 hours from first access. A cold ordinary request may time out and persist pending failure evidence. Existing 25/60/75-second workflow budgets remain in place. [AWS grammar caching](https://docs.aws.amazon.com/bedrock/latest/userguide/structured-output.html)

The runner emits case IDs, matched fields, unexpected candidate counts, span validity, projection versus expected abstention, failure codes, latency, actual usage and estimated USD, without printing source or raw output. Capture that output in the owner-approved evaluation record. One initialization plus one full evaluation uses nine of twelve slots. At planning rates of USD 1.10/5.50 per million input/output tokens, twelve attempts with 4,096 estimated input and 2,048 maximum output are approximately USD 0.19 before tax. Recheck pricing before authorization. Missing usage leaves cost unknown. Real token counts, cold compilation, model behavior, account permissions and live extraction accuracy remain unverified. [Bedrock pricing](https://aws.amazon.com/bedrock/pricing/)

## Offline validation

Executed December 3, 2026. The SDK tests injected both counting and inference transports. The database suite used the established explicit synthetic DATABASE_TEST_URL on loopback port 15433 and disposable schemas.

| Command                                 | Actual result                                                          |
| --------------------------------------- | ---------------------------------------------------------------------- |
| npm test                                | 589/589 standard tests in 22 files                                     |
| npm test -- apps/web/test               | 208/208 frontend tests in 8 files, included above                      |
| npm run check                           | Passed lint, formatting, strict types, 589 tests and production builds |
| npm run check:database                  | 117/117 PostgreSQL tests in 4 files                                    |
| npm run smoke:api                       | Compiled API liveness and graceful shutdown passed                     |
| npm audit --audit-level=high            | Zero reported vulnerabilities                                          |
| npm audit --omit=dev --audit-level=high | Zero reported vulnerabilities                                          |
| git diff --check                        | Passed                                                                 |

**706 distinct passing tests** preserve the 690-test baseline. The added HTTP/PostgreSQL case reads back the material pending record, configured profile, stop reason, service latency and token counts, verifies the revision count, and checks selection eligibility is blocked. Test development exposed two SDK fixture typing issues and lint findings about error causes. These were corrected before the successful full check. Live inference, account access, subscriptions and IAM changes were not exercised. Independent adapter review and owner authorization are the next gates.

## Independent adapter review remediation

The production counter now sends one SigV4-signed POST to `https://bedrock-mantle.us-east-1.api.aws/anthropic/v1/messages/count_tokens`, using service `bedrock-mantle`, region `us-east-1`, Anthropic version `2023-06-01` and the Runtime client's standard credential provider. Temporary session tokens are signed. Redirects are rejected, the existing signal reaches fetch, and both advertised and streamed responses are limited to 4 KiB. Only a positive safe integer count up to 2,048 permits an inference reservation. Neither errors nor response bodies are logged. The API workspace declares exact versions of Smithy's signer (5.7.5) and core HTTP/hash primitives (3.41.1). Both packages were already resolved in the reviewed lockfile. No additional installed package or version upgrade was required.

API and CLI share the same ledger protocol. An exclusive in-flight directory serializes send decisions across processes. The slot and directory entries are synced before Converse. Observed input above 4,096 consumes that slot and changes the in-flight marker to a persistent suspension marker before returning the failure. This check takes precedence over an oversized response or unsupported stop reason. Bounded output and actual usage stay in evidence provenance. Storage failure blocks new sends. An interrupted process can leave an in-flight marker, deliberately requiring owner investigation. There is no automatic recovery, reset or replacement allowance. Manual evidence uses its existing independent path.

Only explicit initialization receives 120 seconds. Every ordinary evaluation case, including Kitchen, receives 25 seconds. Per-case output separates actual usage from the Mantle estimate, records configured profile, stop reason, service and local latency, and uses null for unknown metrics or cost. The original labelled cases and projection checks remain intact. Live temporary credential resolution, project permissions, Mantle counts, schema overhead and provider compatibility still require separate owner authorization.

### Remediation validation

| Command                                   | Actual result                                                                                           |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------- |
| `npm test`                                | 600/600 standard tests across 23 files                                                                  |
| `npm test -- apps/web/test`               | 208/208 frontend tests across 8 files, included in the standard total                                   |
| `npm run check`                           | Passed lint, formatting, strict types, standard tests and production builds                             |
| `npm run check:database`                  | 117/117 PostgreSQL tests across 4 files using disposable schemas in the established local test database |
| `npm run smoke:api`                       | Compiled API liveness and graceful shutdown passed                                                      |
| `npm audit --audit-level=high`            | Zero reported vulnerabilities                                                                           |
| `npm audit --omit=dev --audit-level=high` | Zero reported vulnerabilities                                                                           |
| `git diff --check`                        | Passed                                                                                                  |

717 distinct tests passed. The 11 additional offline regressions preserve the 706-test review baseline. Development checks caught a cleanup exception in a finally block and a formatting discrepancy. The full project pipeline passed after correction. No live AWS endpoint or credential resolution against an AWS account was exercised.

## M5b.2 synthetic request-size preflight

**Account findings supplied by the owner.** The Claude Haiku 4.5 Runtime agreement was AVAILABLE. Authorization, entitlement and region checks passed, and temporary credentials authenticated the restricted FundingGuardBedrockRuntime role. Mantle CountTokens returned HTTP 403 for model unavailability in this account despite an allowed IAM simulation. The investigation dispatched zero Converse requests and left all twelve attempt slots available. This implementation used only offline transports and disposable test ledgers. Runtime inference compatibility, actual model usage and cost still await a separately approved live session.

### Configuration for the synthetic runner and local API

AI remains disabled by default. After separate owner approval for a live synthetic session, supply these three settings to the **server process or evaluation CLI**, using the same restricted temporary credentials and private ledger described above.

```dotenv
EVIDENCE_EXTRACTION_MODE=bedrock
BEDROCK_PREFLIGHT_METHOD=local-bytes
BEDROCK_EVALUATION_APPROVAL=synthetic-us-profile-with-local-byte-limit
```

Local mode sends no Mantle requests. For Mantle counting, set the method to `mantle` (also the existing default) and retain its original approval value, `synthetic-us-profile-with-estimated-schema-overhead`. A failed count stops that request before reservation. An unknown method or mismatched approval prevents real-mode startup. Both entry points reject real mode in CI or test configuration.

### Measurement and spending controls

The local limit is **3,072 UTF-8 bytes** of the JSON-serialized Converse command input. Measurement includes the profile identifier, system instruction, message framing, escaped source, obligation and project identifiers, output configuration and complete escaped JSON schema. The same command is passed to Converse. Transport headers, credentials and service-side framing are outside the measurement. The eight labelled requests measured 2,588–2,663 bytes offline. The ceiling leaves 409 bytes above the largest fixture for synthetic demonstration context. Larger requests fail before reservation or dispatch.

Byte length cannot establish an exact model token count or guarantee a dollar ceiling. New evidence provenance and runner output record the preflight method and request bytes wherever the adapter returns its measurements. Local mode records a null provider preflight count. Older stored provenance remains readable. Actual input and output usage comes from the Runtime reply. A timeout that wins the application's deadline race can leave transport measurements unavailable in the pending evidence record.

The fixed profile, structured output, per-operation deadlines, 2,048 output-token limit, single SDK attempt, twelve-slot persistent ledger and cross-process exclusion apply to both strategies. Reported input above 4,096 tokens persistently suspends further inference. Missing usage or a lost reply after reservation also consumes the slot and suspends the shared session because charged usage cannot be established. An oversized local request consumes no slot. The runner stops on missing usage and leaves cost unknown. Synthetic extraction still produces pending material evidence requiring explicit human review.

### M5b.2 offline validation results

| Command                                   | Actual result                                                                                  |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm test`                                | 606/606 standard tests passed across 23 files                                                  |
| `npm test -- apps/web/test`               | 208/208 frontend tests passed, included in the standard count                                  |
| `npm run check`                           | Passed generation, lint, format, strict types, standard tests and production builds            |
| `npm run check:database`                  | 118/118 tests passed across four files using the established isolated synthetic PostgreSQL URL |
| `npm run smoke:api`                       | Compiled liveness and graceful shutdown passed                                                 |
| `npm audit --audit-level=high`            | Zero vulnerabilities reported                                                                  |
| `npm audit --omit=dev --audit-level=high` | Zero vulnerabilities reported                                                                  |
| `git diff --check`                        | Passed                                                                                         |

**724 distinct tests passed**, preserving the 717-test baseline. Six additional standard cases cover configuration, corpus measurements, the exact UTF-8 boundary and persistent suspension. The additional HTTP/PostgreSQL case verifies locally preflighted evidence retains measured bytes, null provider count, actual usage and pending status after reload, with selection still blocked. No dependencies were added for M5b.2.

## M5b.3 live result and excerpt grounding

The owner reported that the first Runtime invocation authenticated and completed with native structured output. The original Kitchen request measured 2,600 bytes. Runtime reported 1,103 input tokens, 269 output tokens, an end_turn stop and 5,747 ms service latency. Total latency was 7,274 ms and estimated cost was USD 0.0026928. All seven expected fields matched and one unexpected candidate was present. The application returned INVALID_OUTPUT and the evaluation stopped. Findings were INVALID_SOURCE_SPAN, UNSUPPORTED_BILL, UNSUPPORTED_AMOUNT, UNSUPPORTED_MEANING, UNSUPPORTED_CURRENCY and UNSUPPORTED_DATE. These aggregate findings do not identify which fields belonged to the extra candidate or establish that offsets alone caused the failure.

### Provider and stored evidence

Bedrock now receives the source-report-v2 prompt and observation-excerpts-v2 provider schema. It supplies verbatim supporting excerpts for each distinct financial observation. The application searches the original string exactly, including whitespace, punctuation and Unicode representation. JavaScript string indexes give UTF-16 half-open offsets. A second search begins one code unit after the first match so overlapping matches also trigger abstention. A missing match rejects the output. Ambiguous locations require human resolution. In either case the application withholds normalized evidence for the whole response.

For uniquely located excerpts the existing observation-v1 validator checks every candidate's fields, source boundaries and eligibility for whole-statement projection. Both duplicate and competing candidates remain in the result when supported. Multiple candidates cannot produce a projected observation. Raw provider text is preserved separately within the existing output budget. Metadata identifies the provider schema and prompt, while validated evidence retains the established offset-bearing observation shape. Historical records and the offline v1 mock continue to use their original contract. Extraction still creates material pending evidence. Verification and selection remain human actions under the existing transaction protocol.

### Offline corpus measurements

| Synthetic case         | Serialized request bytes |
| ---------------------- | -----------------------: |
| Clear Kitchen          |                    2,416 |
| Total and balance      |                    2,442 |
| Adjustment             |                    2,405 |
| Payment                |                    2,404 |
| Missing fields         |                    2,407 |
| Competing observations |                    2,479 |
| Untrusted instruction  |                    2,457 |
| Supplier email         |                    2,458 |

The 3,072-byte cap, twelve persistent reservations, suspension policy, deadlines, output limits and single SDK attempt still apply. These sizes measure request envelopes. Actual v2 token usage, schema compilation latency, candidate quality and live extraction success remain unverified.

### Synthetic failure diagnostic

For a separately authorized synthetic evaluation, append `--synthetic-failure-diagnostics` after the CLI's `initialize` or `evaluate` operation. On a stopping failure the runner emits one additional JSON record to stderr containing the fixture ID, retained raw model text (up to 16,384 UTF-8 bytes, or null when unavailable), and per-candidate excerpt indexes, match status and unique start/end offsets. Invalid JSON or a provider-schema mismatch has no excerpt diagnostics. The command uses only the eight built-in synthetic cases. Its diagnostic serializes no environment, SDK error or credentials. Normal CLI output and API logging continue to omit raw model output. The existing evidence review interface retains its provenance access.

### M5b.3 validation

| Command                                   | Actual result                                                                                   |
| ----------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `npm test`                                | 615/615 passed across 24 files on the standalone rerun                                          |
| `npm test -- apps/web/test`               | 208/208 passed, included in the standard count                                                  |
| `npm run check`                           | Passed generation, lint, formatting, strict types, all 615 standard tests and production builds |
| `npm run check:database`                  | 118/118 passed against the established isolated PostgreSQL database                             |
| `npm run smoke:api`                       | Compiled API liveness and graceful shutdown passed                                              |
| `npm audit --audit-level=high`            | Zero reported vulnerabilities                                                                   |
| `npm audit --omit=dev --audit-level=high` | Zero reported vulnerabilities                                                                   |
| `git diff --check`                        | Passed                                                                                          |

**733 distinct tests passed**, preserving the 724-test baseline. The first concurrent standalone test run hit the existing five-second timeout in two domain property tests. Both passed in the full project check and on the standalone rerun with the original test settings. The PostgreSQL integration checked raw v2 output and normalized spans after reload, pending material status, blank human corrections, unchanged verified revision count and blocked selection. All v2 verification used offline provider responses. No live AWS requests were made and the real attempt ledger was left untouched.

## M5b.4 monetary text and owner-verified baseline

The owner’s second live invocation returned one candidate with valid excerpts and the sole finding UNSUPPORTED_AMOUNT. Its raw amount was `USD 10,000.00`. The request measured 2,416 bytes, usage was 995 input and 139 output tokens, service and total latency were 4,969 and 7,219 ms, and estimated cost was USD 0.001859. Prompt source-report-v3 restored the numeric-only instruction. The Bedrock normalizer accepts a matching explicit currency prefix only when the complete expression is supported in a uniquely resolved span with token boundaries and the numeric substring exactly validates against reported cents. The raw response is retained. The runner reports raw and normalized field comparisons independently. Offline replay of that exact response projects the Kitchen observation while leaving verified revisions untouched. The owner confirmed 628 standard and 118 PostgreSQL tests, 746 distinct, and two successful live Kitchen extractions before M5b.5.

## M5b.5 candidate-level grounding and targeted evaluation

### Previous-prompt evidence

Attempt five used source-report-v3 and the configured US Haiku 4.5 profile. The owner captured 14/14 raw field matches, zero unexpected candidates and two unique excerpts at UTF-16 offsets [0, 42) and [44, 89). The 2,552-byte request consumed 1,031 input and 241 output tokens, stopped at end_turn, took 1,289 ms service time and 1,560 ms total, and cost an estimated USD 0.0024596. The second excerpt reported the remaining USD 8,000.00 but omitted context linking it to bill-a. Its candidate failed with UNSUPPORTED_BILL. No normalized fields or observation were projected.

The owner's controlled comparison isolated the cause. Removing only the unrelated bill-b ambiguity left the rejection unchanged. Providing the second candidate with the complete shared statement yielded NEEDS_RESOLUTION and retained both candidates with or without that ambiguity. The fixtures replay the original captured text verbatim and derive the other three variants by changing only the specified evidence or ambiguity. Shared context in these variants models what the provider could return. The validator performs no expansion.

### Implementation and changed files

| File                                                           | M5b.5 change                                                                                                                                                                                                                     |
| -------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/api/src/application/extraction-provider.ts`              | Replaced “Use supported identifiers.” in the Bedrock instruction with the exact text below.                                                                                                                                      |
| `packages/contracts/src/index.ts`                              | Advanced the active Bedrock prompt from source-report-v3 to source-report-v4. Stored v1, v2 and v3 metadata remain readable. The observation-excerpts-v2 provider schema and offline observation-v1 contract continue as before. |
| `apps/api/scripts/evaluate-bedrock.ts`                         | Validates targeting before constructing the provider, iterates a single built-in case when selected and includes prompt/schema versions in results.                                                                              |
| `apps/api/test/extraction.corpus.ts`                           | Stores attempt five as supplied and derives the three controlled variations against the runner's original source.                                                                                                                |
| `apps/api/test/bedrock.test.ts`                                | Checks the captured offsets, four outcomes, cross-bill projection safeguards, retained uncertainties, historical prompts and request sizes.                                                                                      |
| `apps/api/test/evaluation-cli.test.ts`                         | Checks invalid arguments before provider construction, correct and incorrect target results, ordinary evaluation deadline, single dispatch and exhaustion of a disposable test ledger.                                           |
| `apps/api/test/extraction.database.test.ts`                    | Reloads both supported observations and ambiguity from pending evidence, checks unchanged verified revisions, attempts selection and verifies zero selection records.                                                            |
| `AGENTS.md`, `docs/AI_DESIGN.md`, `docs/M5B_ADAPTER_REPORT.md` | Record current authorization, grounding rules, validation evidence and the remaining live budget.                                                                                                                                |

Exact replacement in the prompt:

> Each candidate must quote source context linking its own fields to its obligation. Repeat shared context when it establishes that link; an identifier elsewhere is insufficient. Leave unsupported links unknown. The catalogue is reference data: absent entries are not ambiguities. Preserve genuine uncertainty and missing information.

### Single-case CLI

After separate owner authorization for inference, the command below would evaluate just the built-in total-and-balance case. It uses the existing approved provider configuration and ledger. The optional diagnostic flag can be omitted.

```sh
node --conditions=funding-guard-source --import tsx apps/api/scripts/evaluate-bedrock.ts evaluate --case total-and-balance --synthetic-failure-diagnostics
```

Use one of `clear`, `total-and-balance`, `adjustment`, `payment`, `missing`, `competing`, `untrusted-instruction` or `supplier-email`. Unknown identifiers, arbitrary arguments, missing values, duplicate flags and targeting with initialize are rejected before provider construction. Plain initialize still runs only clear with the 120-second cold deadline. Plain evaluate keeps its original corpus order and gates. A target uses the ordinary 25-second deadline and checks the expected projection, all labelled normalized fields, exact spans, absence of unexpected candidates and available actual usage. Raw field mismatches remain visible. A failed target stops after its single request.

The existing approval gate, temporary credentials, single SDK attempt, 2,048 output-token limit, 3,072-byte local ceiling, persistent twelve-slot reservation and shared cross-process exclusion still govern this entry point. Excessive reported input or unavailable post-dispatch usage suspends inference. Synthetic extract-and-review boundaries remain intact. Unique verbatim text proves its location; the validator cannot generally prove semantic association across arbitrary document clauses. Multiple candidate observations still require human resolution, and a catalogue-only ambiguity remains visible if the provider generates it.

### Remaining live budget and suggested sequence

Five slots were consumed before M5b.5. The owner reports USD 0.0107646 cumulative estimated inference cost. The eight v4 envelopes measure 2,832, 2,858, 2,821, 2,820, 2,823, 2,895, 2,873 and 2,874 bytes in corpus order. All fit the existing ceiling. No live AWS inference was performed during M5b.5. Prompt v4 has zero live observations.

Subject to independent review and separate owner authorization, use the seven remaining slots one at a time: (1) total-and-balance for the original failure, (2) clear for same-version positive control, (3) competing for distinct bill association, (4) missing for honest abstention, (5) untrusted-instruction for authority boundaries, (6) payment for meaning classification and (7) supplier-email for realistic surrounding text. Review each result before authorizing the next. Stop on failure, unknown usage or suspension. This sequence leaves adjustment untested live on v4. A complete eight-case v4 run exceeds the remaining allowance. Historical Kitchen results remain evidence for their recorded prompts.

### M5b.5 local validation

| Check                                     | Actual result                                                                                                                                                                   |
| ----------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Passed lint, formatting, strict types, 644/644 standard tests in 24 files and production builds                                                                                 |
| `npm run check:database`                  | 119/119 PostgreSQL tests in four files passed using disposable schemas on the established isolated database                                                                     |
| `npm test -- apps/web/test`               | 208/208 passed, included in the standard count                                                                                                                                  |
| `npm run smoke:api`                       | Compiled liveness and graceful shutdown passed                                                                                                                                  |
| `npm audit --audit-level=high`            | Zero reported vulnerabilities                                                                                                                                                   |
| `npm audit --omit=dev --audit-level=high` | Zero reported vulnerabilities                                                                                                                                                   |
| `git diff --check`                        | Passed                                                                                                                                                                          |
| Read-only ledger comparison               | Identical entry names, inodes, permissions, modification and change times for the directory and five attempt markers. Seven slots available, no in-flight or suspension marker. |

**763 distinct tests passed**: 644 standard plus 119 PostgreSQL, 17 above the verified 746-test baseline. An initial database run had one Prisma transaction-start timeout during fixture setup. The full database rerun passed with unchanged timeouts. Development checks also caught missing SDK metrics and a type-import lint issue in the offline CLI test double, both corrected before the successful full project check. The final database regression exercised an actual selection request and received HTTP 422 PLAN_UNSELECTABLE with zero selections persisted.
