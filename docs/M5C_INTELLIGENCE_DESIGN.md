# M5c Grounded Financial Intelligence

M5c.2 implements the owner-approved offline backend amendment. It explains whether the saved proposal closes the destination gap, whether it adds shortfalls or contingent receipt exposure, how that exposure follows recorded dependencies, and how a stored alternative compares. Funding proposals, policy, money arithmetic, verified evidence, and selection remain under the existing deterministic and human controls. Arbitrary prompts and independent recommendations are outside scope.

## Contracts and grounding

`POST /api/decisions/:id/intelligence` accepts a strict object with `expectedSnapshotVersion` and optional `comparisonPlanId`. The service loads the decision and business together under repeatable read and checks version, policy, engine, currency, as-of date and horizon. The comparison defaults to the first engine-ranked candidate and resolves its canonical transfer hash against stored plan roles and transfers. An explicitly supplied plan must resolve to an existing alternative.

The `decision-intelligence-v1` fact package includes decision and version identity, movement and eligibility, per-account baseline and resulting shortfalls and reserve deficiencies, gap changes, receipt exposure and deduplicated receipt IDs, typed reachable edges, comparison coverage, soft reserve use, excluded donors, uncertainty and pending evidence IDs. Only authoritative types enter the package, without names, source documents, provider extraction output, credentials, arbitrary prompts or the full snapshot. Account gaps describe account totals. Paths describe recorded dependencies among potentially affected nodes and contingent receipts. The system does not allocate unpaid bills, predict delays, or guarantee losses. Reachable edges retain convergent paths without adding receipt totals twice.

The claim catalogue binds complete server-authored statements to fact paths, plan IDs and proposal, comparison or decision scope. Comparison uses a common target where applicable and reports existing coverage and constraints without declaring a global winner. Critical warnings and the proposal objective and comparison summary are included by the server. Invalid and prohibited proposals remain diagnostic.

The separate injected provider returns JSON with the contract version, focus and up to twelve unique catalogue IDs. It can order claims within one focus plus decision warnings and must include that focus's objective or comparison. A comparison focus requires an actual comparison. Unsupported, duplicate, out-of-scope or malformed output is rejected as a whole. Provider text never enters rendered sections. Deterministic rendering uses the complete catalogue on fallback.

## Local resource and concurrency bounds

One process-local runtime serves all application calls. It retains up to 64 successful orderings for ten minutes from completion, evicting the oldest insertion at capacity. Cache keys bind business and decision, snapshot and policy versions, engine, resolved comparison, a SHA-256 digest of the canonical structured package, prompt protocol, schema and provider identity. Matching in-flight requests coalesce. Other work can fall back while the provider is occupied. Provider input has a 12 KiB UTF-8 ceiling and provider output a 4 KiB ceiling. The fact package for deterministic fallback retains decision-critical information even when it exceeds the inference cap.

A 25-second deadline aborts the provider signal. If the provider ignores it, the execution slot stays occupied until settlement. Late results after timeout are discarded. No transaction or lock spans provider execution. The service rechecks current compatibility before caching successful work and before responding, including cache hits and coalesced callers. A changed decision context returns a conflict. Financial mutations use their original protocols and never consult the cache. Cache and concurrency limits coordinate a single process.

## Evaluation

The labelled offline cases cover the revised Kitchen scenario, split funding, convergent receipt paths, partial coverage, existing gaps, reserves, donor restrictions, no feasible alternative and unresolved evidence. Acceptance requires exact engine values, complete mandatory warnings, valid supported scope and safe deterministic fallback. Real PostgreSQL tests verify read-only workflow and conflict on a concurrent financial update.

A later approved live evaluation should compare provider ordering with the deterministic baseline using the same saved decisions and facts. Score financial correctness, grounding completeness and warning preservation as gates. Then compare prioritization relevance, comparison quality, clarity and practical usefulness with independent human review. Mock results establish correctness of the control boundary. Live Bedrock inference and claims about customer impact remain deferred.

## Independent review remediation

A dependency statement uses the engine's affected milestone set and active typed edges. An edge from an affected milestone to a receipt in the engine's exposed receipt set supports a contingent receipt explanation. Milestone-only paths and paths with received or cancelled terminal receipts identify potential obligation impact and affected milestones only.

The mandatory comparison resolves its alternative by canonical stored plan identity. A shared objective requires the proposal to have one destination matching the alternative target, comparable baseline funding gaps and evaluated target balances. The statement renders canonical transfers, target coverage, new or worsened account gaps, obligation shortfalls and reserve deficiencies from the saved results. It compares each plan's engine-deduplicated newly exposed expected receipts. Separate mandatory claims preserve remaining portfolio gaps, evidence, reserves and restrictions. Different destinations receive separate target descriptions and an explicit limit on comparison.

The public API uses the strict shared `decision-intelligence-response-v1` schema, with nested financial facts and origin-specific focus and fallback fields. The backend checks its generated response against that contract. Provider output continues to use the existing `decision-intelligence-v1` ordering protocol.

## M5c.4a Bedrock provider boundary

The separately gated intelligence adapter uses native structured output with the existing ordering protocol. The configured provider supplies the trusted origin. Complete Bedrock output still passes the same strict grounding checks before caching or rendering. The analysis stays deterministic if configuration is disabled or inference fails. Bedrock-enabled operation requires the owner-approved synthetic environment and an independently initialized 30-attempt local ledger. The request-size ceiling and reported-usage suspension rules constrain the evaluation but cannot impose a pre-dispatch token or invoice cap. [Adapter and governance report](M5C_BEDROCK_REPORT.md)
