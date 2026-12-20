# M2a — deterministic dependency and risk analysis handoff

Status: M2a passed independent review; PR #3 is merged into main at `8cfcdab` (owner-confirmed).
This report preserves the historical M2a contract and validation record. Current authorization is
M3a persistence foundation on `feat/persistence-api`; see [M3a handoff](M3A_REPORT.md). M3b remains unauthorized.
Historical M2a scope: R04 only; no planner, persistence, API, UI, AI, projections or infrastructure.

## Baseline and authorization

Before editing, the working tree was clean and both HEAD and local main were
`649655b9ceaaa0a85b0a3bce101976c72128250c`, the merge of PR #2. The owner reports that M1 passed
independent review. No remote query was needed or performed. The unchanged baseline passed
`npm test`: 162 tests in five files. The pasted M2a instruction superseded the prior M1-only gate;
AGENTS.md, README and milestone documentation now reflect M2a authorization. M1_REPORT.md retains
its historical implementation and validation record with an updated status pointer.

## Product-owner explanation

A contractor can have enough cash to make a transfer while leaving a supplier bill underfunded.
If that supplier's materials are needed to complete a job, the transfer may also put a much larger
customer payment at risk. Showing the bill → installation → receipt relationship explains why a
$2,000 funding shortfall can matter to a $15,000 expected payment.

That $15,000 is contingent exposure, not a $15,000 loss. The engine does not know which bill will
actually go unpaid, whether the supplier will delay delivery, whether the job will finish late,
or whether the customer will pay. It identifies recorded dependencies worth reviewing. It never
adds the expected payment to settled cash or treats eliminating identified exposure as a payment
guarantee. A reserve-only deficiency still matters financially but does not prove a supplier bill
or receipt is affected.

## Contract and architecture decisions

The public functions remain `evaluateSnapshot(unknown)` and `evaluateTransfers(unknown, unknown)`.
The engine version is now `m2a.0`; consumers must re-evaluate older snapshots/results. Readonly
public types are exported through the existing `export type *` in `index.ts`. Helpers in
`dependencies.ts` are internal and assume validated inputs; callers should use public evaluators.
No dependencies or external services were added.

Snapshots now require `milestones` and `dependencies` arrays. Explicit empty arrays are valid;
omitted, null, sparse or malformed arrays fail closed. Unknown extra object fields retain the M1
normalization behavior, but these graph fields are parsed, validated and preserved.

Milestones require ID, business ID, project ID, nonblank name (maximum 200 characters), nullable
ISO target date, and `PENDING`, `IN_PROGRESS` or `COMPLETED` status. Names are preserved verbatim.
There is no inferred cancelled-milestone behavior. Dates use the existing calendar validator.

Edges require globally unique ID, business ID, `fromNodeType`, `fromNodeId`, `toNodeType`,
`toNodeId`, and `relationship: COMPLETION_PREREQUISITE`. The only supported directed pairs are:

- `OBLIGATION -> MILESTONE`
- `MILESTONE -> MILESTONE`
- `MILESTONE -> RECEIPT`

Each endpoint must resolve in its declared entity type within the same business. Cross-project
edges within that business are allowed. IDs share the existing global namespace, including
business, projects, accounts, obligations, receipts and evidence. Duplicate edges with different
IDs are rejected by endpoint pair, since only one relationship is supported. Self-loops,
unsupported endpoint types/relationships and all cycles are rejected.

New reason codes are `INVALID_DEPENDENCY`, `DUPLICATE_DEPENDENCY`, `SELF_DEPENDENCY`, and
`CYCLIC_DEPENDENCY`. Missing/wrongly typed references use `UNKNOWN_REFERENCE`; duplicate IDs,
business mismatch, invalid dates/statuses/shapes retain existing reason codes. Validation returns
the first issue and path, as M1 did; invalid-input error ordering may depend on input order.

Valid snapshot results add `exposure`. Valid transfer results add `baselineExposure`,
`postTransferExposure`, and `exposureChanges`. Each exposure contains:

- `potentiallyAffectedObligationIds`: positive included bills on shortfall accounts.
- `affectedMilestoneIds`: reachable incomplete milestones.
- `receipts`: sorted distinct receipt IDs and checked `totalAmountCents`.
- `dependencies`: active reachable typed edges, sorted by edge ID, preserving converging paths.

IDs resolve against the normalized snapshot; funding positions provide the account shortfall
amounts. The retained edges let a future UI reconstruct which origins reach which receipts
without an exponentially large list of every path. These are diagnostic results, not selections.

## Algorithms and failure cases

Validation builds typed reference sets, normalizes entity/edge copies by ID, then uses iterative
Kahn cycle detection over every edge-bearing component. A queue removes zero-indegree nodes; if
not every node is removed, a cycle exists. Disconnected cycles and cycles through completed
milestones remain invalid. Isolated nodes cannot form a cycle. No recursive call stack is used.

Exposure analysis reuses `includedObligationIds` from account funding positions with positive
`obligationShortfallCents`, then excludes zero-outstanding bills. This preserves the exact M1
horizon rules: overdue and horizon-end OPEN obligations are included, undated OPEN obligations
are conservatively included, and paid/cancelled/outside-horizon bills are excluded. Unknown dates
still block selection. When allocation is unknown, every relevant positive bill on a shortfall
account is potentially affected; the engine does not allocate the deficit or claim each bill fails.

An adjacency map and multi-source iterative BFS visit each reached node once. Every active
incoming edge is retained even when the dependent node was already visited. Entering a completed
milestone is blocked: completion has satisfied its incoming prerequisites for this analysis.
Completed milestones are neither marked affected nor propagated through. An independent bypass
can still reach downstream nodes. Received/cancelled receipts and their incoming edges are
excluded. Sets deduplicate receipts reached by multiple paths or multiple origins before summing
amounts with checked integer-cent arithmetic.

The horizon restricts originating obligations, not downstream receipt or milestone dates. Null,
overdue and beyond-horizon downstream dates remain descriptive. Explicit graph relationships
establish exposure; dates alone neither create nor remove it. A zero-value EXPECTED receipt can
be identified but contributes zero cents. There are no probability, severity or timing estimates.

For allowed movement, the same analysis runs on post-transfer funding using the same snapshot
facts. Receipt sets define `newlyExposed = after - before`, `preExistingRemaining = after ∩ before`,
and `noLongerIdentified = before - after`, each with a checked total. A worsened shortfall or a
changed originating obligation does not make an already exposed receipt new. Baseline and
post-transfer funding still show changes in shortfall severity separately.

For prohibited movement, baseline diagnostics are retained and post-transfer exposure and changes
are null, matching the null financial simulation. Overflow fails closed as `MONEY_OVERFLOW` and
blocks selection; it does not return a partial or rounded exposure. Aggregate paths retain M1's
`snapshot.aggregates` / `proposal.aggregates` convention, including baseline/post-transfer exposure
overflow respectively. A structurally valid but unrepresentable baseline is invalid input, not a
prohibited-transfer diagnostic.

With V graph nodes and E edges, cycle detection is O(V + E) time and space. Each exposure pass
builds maps/scans funding and entities in O(A + O + M + R + E), where A is accounts, O obligations,
M milestones and R receipts; BFS is O(V + E). Canonical output sorting adds at most
O((O + M + R + E) log(O + M + R + E)). Set comparisons and receipt aggregation use linear scans
plus output sorting. Existing M1 funding calculation complexity is unchanged. This favors readable
code and reconstructable paths over per-origin path enumeration; indexes are rebuilt for each
pass rather than cached across evaluations.

## Main scenario results

Synthetic USD; as-of 2026-11-26 through 2026-12-25 inclusive; total settled cash stays $23,000.
Bathroom starts with a $4,000 obligation shortfall but has no downstream receipt edge in this fixture.

| Snapshot and supplied proposal                                                 | Post-transfer Kitchen / Bathroom / Office | Kitchen obligation shortfall |  Newly exposed receipts |
| ------------------------------------------------------------------------------ | ----------------------------------------- | ---------------------------: | ----------------------: |
| Recorded Kitchen bill $8,000; Kitchen → Bathroom $4,000                        | $8,000 / $7,000 / $8,000                  |                           $0 |                      $0 |
| Confirmed replacement Kitchen bill $10,000; same transfer                      | $8,000 / $7,000 / $8,000                  |                       $2,000 | Kitchen receipt $15,000 |
| Confirmed Kitchen bill; Kitchen → Bathroom $2,000 and Office → Bathroom $2,000 | $10,000 / $7,000 / $6,000                 |                           $0 |                      $0 |

The split is explicitly supplied to the evaluator. There is no donor selection or planner.
Pending material evidence still blocks selection even when diagnostic exposure can be calculated.
The revised-bill scenario replaces the recorded amount; no evidence confirmation workflow is added.

## Changed files

| Files                                                                             | Change                                                                                                    |
| --------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| `AGENTS.md`, `README.md`, `docs/IMPLEMENTATION.md`, `docs/REQUIREMENTS.md`        | M2a authorization, current status and stop-for-review gate; R05 remains deferred.                         |
| `docs/DOMAIN.md`, `docs/ARCHITECTURE.md`                                          | Concrete graph, completion, horizon and exposure contracts; domain integration.                           |
| `docs/M1_REPORT.md`                                                               | Historical report status and pointer to the current milestone.                                            |
| `docs/M2A_REPORT.md`                                                              | This handoff, algorithms, evidence and review points.                                                     |
| `fixtures/README.md`, `fixtures/portfolios/main.json`                             | Explicit Kitchen milestone and two typed edges; financial baseline unchanged.                             |
| `packages/domain/src/types.ts`                                                    | Milestone/edge/result contracts and graph reason codes.                                                   |
| `packages/domain/src/validation.ts`                                               | Required graph parsing, membership/references/uniqueness/cycles, normalized copies and baseline exposure. |
| `packages/domain/src/dependencies.ts`                                             | Iterative cycle detection, BFS, checked deduplicated receipt totals and comparisons.                      |
| `packages/domain/src/evaluator.ts`                                                | Engine version and baseline/post-transfer exposure integration; financial gates preserved.                |
| `packages/domain/test/dependencies.test.ts`                                       | 61 focused acceptance and integrity cases, including a 12,000-milestone chain.                            |
| `packages/domain/test/dependencies.properties.test.ts`                            | Two properties with varied topology and independent reachability oracle.                                  |
| `packages/domain/test/evaluator.test.ts`, `packages/domain/test/snapshot.test.ts` | Fixtures deleting endpoints now remove incident edges; existing financial assertions retained.            |

## Verification record

| Command                                               | Result                                                                            |
| ----------------------------------------------------- | --------------------------------------------------------------------------------- |
| `npm test` before edits                               | PASS, exit 0: 162 tests in five files.                                            |
| `npm run typecheck --workspace @funding-guard/domain` | PASS, exit 0: domain source and tests.                                            |
| `npm run check`                                       | PASS, exit 0: lint, format, all workspace type checks, tests and build.           |
| ↳ `npm run lint`                                      | PASS, zero ESLint warnings.                                                       |
| ↳ `npm run format:check`                              | PASS, all matched files formatted.                                                |
| ↳ `npm run typecheck`                                 | PASS, root, four workspaces and domain tests.                                     |
| ↳ `npm test`                                          | PASS, 225 tests in seven files (224 domain tests plus one foundation smoke test). |
| ↳ `npm run build`                                     | PASS, existing blank Vite web entry; no product UI added or verified.             |
| `git diff --check`                                    | PASS, exit 0, no tracked whitespace errors.                                       |
| `git diff --exit-code -- package-lock.json`           | PASS, exit 0, lockfile unchanged.                                                 |

Nine property tests run 5,250 generated cases: 4,500 M1 cases and 750 M2a cases. M2a seed 2201
runs 500 DAGs with 2–6 accounts, multiple obligations per account, 1–12 milestones, 1–6 receipts,
varied bill/receipt statuses, dates, completed nodes and edges. An independent repeated-relaxation
oracle checks origins and reachability, BigInt totals, before/after partitions, permutation
invariance, input immutability and unchanged finances. Seed 2202 runs 250 disconnected cycles
of varying lengths and completion states. These tests supplement examples, not a formal proof.

One intermediate regression run failed because a maximum-cash fixture deleted obligations while
retaining their newly required edges (161 passed, one failed). The fixture now explicitly removes
those edges; the cash-conservation assertion was not changed. No test or validator was weakened.

Checks emit the pre-existing npm unknown `python` configuration warning. No configuration outside
the workspace was changed. New files are covered by lint, formatting, type checks and tests;
`git diff --check` itself does not inspect untracked files. No dependencies were installed and no
commit, push, merge, service start, provisioning, network query or deployment was performed.

## Limitations and independent review points

No known unresolved implementation or validation failures remain. Independent review is pending.
Review the conservative account-level origin rule, completion barrier semantics, downstream date
handling and receipt-set attribution before consumers depend on the new contract.

Required graph arrays intentionally break compatibility with snapshots that omit graph data;
callers must supply an explicit graph, including empty arrays when appropriate. No persistence
migration is part of M2a. Completed-state accuracy and dependency completeness remain caller-supplied
facts; the engine cannot detect missing real-world obligations or prove that a milestone is complete.

Financial totals, movement rules, evidence findings and selection gates remain M1 semantics for
valid representable inputs. New graph-invalid inputs and exposure overflow now fail closed. Selection
still records nothing, moves nothing and reserves nothing. There is no monetary-loss forecast,
payment allocation, graph editor, approval workflow or alternative generator. Stop here for independent
review; M2b/R05 requires separate explicit authorization.
