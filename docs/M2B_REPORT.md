# M2b — alternative funding planner handoff

Current status: M2b passed independent review and PR #4 merged at `239e5cf`. M3a is now authorized on `feat/persistence-api`; see [M3a handoff](M3A_REPORT.md). The report below preserves the historical M2b scope and validation record.

Status: implemented for independent review on `feat/funding-planner`. Scope: R05 only.
M3 and subsequent milestones remain unauthorized. No commits, pushes, merges, dependency
installations, persistence, APIs, UI, AI, forecasting, services or infrastructure were added.

## Baseline and preparation

The initial working tree was clean. HEAD and local main both resolved to
`8cfcdaba057a8f84ce3aeb7fc1d690c8628cdbd1`, the PR #3 merge. M2a independent review is
owner-confirmed. `npm test` passed the existing 225 tests in seven files before implementation.
The repository contracts, M1/M2a handoffs, domain implementation, fixtures and tests were inspected.
The new authorization supersedes the old M2a-only gate; historical reports retain their earlier
contracts/check records and now point to the current milestone.

## Product-owner explanation

A contractor who cannot safely fund one job from a single account needs to know whether smaller
contributions from other permitted accounts can cover the bill without putting those jobs at risk.
The planner answers that narrow question using recorded obligations, required reserves and settled
cash. It first preserves preferred buffers where possible, then discloses any buffer consumption
needed to fund the target. If only part can be covered, the remaining amount stays explicit.

For the revised main scenario, taking $4,000 entirely from Kitchen creates a $2,000 shortfall and
exposes a possible $15,000 receipt. The generated Kitchen $2,000 plus Office $2,000 plan covers
Bathroom's gap without creating those consequences. This does not guarantee that the customer
will pay: receipt exposure remains contingent operational risk, not financial loss or usable cash.
Nor does the plan authorize a bank transfer. Selection and persistence are later milestones.

## Public contract and status refinement

```ts
generateFundingAlternatives(snapshotInput: unknown, requestInput: unknown): FundingAlternatives
// Request shape: { destinationAccountId: string }
```

The function is exported from the domain index; `FundingRequest` documents the readonly request.
It validates snapshots with `evaluateSnapshot` and destination IDs using the existing validators.
Malformed input returns the existing `InvalidInput` shape with structured issues and blocked
selection. A valid underfunded snapshot with insufficient permitted capacity is a diagnostic result,
not invalid input. Extra request fields follow existing normalization behavior and are ignored.
There is no requested-transfer amount or post-transfer funding parameter.

The target is the destination's **original baseline funding gap**, including any hard reserve
requirement. The public result includes versions, destination, target, model maximum funding,
first-ranked funded/residual amounts, baseline funding/exposure, uncertainty findings, evidence,
donor diagnostics, candidates and defensive rejected-candidate diagnostics. Engine version is
`m2b.0`; prior candidate results must be reevaluated before future consumers use them.

Each non-destination account reports raw/preferred financial capacities and destination-specific
permitted capacities. `exclusionReasons` is empty for usable donors, otherwise includes every
applicable stable reason: `TRANSFER_PERMISSION_MISSING`, `TRANSFER_PERMISSION_DENIED`,
`OUTGOING_TRANSFERS_RESTRICTED`, or `INSUFFICIENT_SURPLUS`. Excluded donors are therefore visible
within the same sorted donor list, with zero permitted capacity. A positive-capacity donor may
remain unused because the target was already covered; that does not make it excluded.

The existing statuses are retained with one explicit refinement:

| Field/value                   | Meaning                                                                              |
| ----------------------------- | ------------------------------------------------------------------------------------ |
| `coverage: FULL_PLAN`         | The destination target is fully funded; unrelated gaps may remain.                   |
| `coverage: PARTIAL_PLAN`      | A nonempty maximum-permitted partial allocation is available.                        |
| `coverage: NO_PLAN_FOUND`     | Positive target, but no candidate passed revalidation. Normally no eligible surplus. |
| `coverage: NO_FUNDING_NEEDED` | Original target gap is zero; no transfer is generated.                               |
| `status: BLOCKED_BY_EVIDENCE` | Diagnostic coverage remains visible, but unresolved uncertainty prevents selection.  |

When no uncertainty exists, `status` equals `coverage`. `BLOCKED_BY_EVIDENCE` includes unknown
obligation dates as well as pending material evidence; typed `uncertainties` explain which applies.
The separate `evidence` field keeps the evaluator's narrower material-evidence meaning. Thus an
unknown date can yield `evidence: CLEAR` while selection remains blocked.

No-need and no-plan results have no candidates, never fabricated empty transfer proposals.
Their `selectionEligibility` is `BLOCKED` because there is nothing to select; `coverage` explains
why. With candidates, top-level selection eligibility is copied from the first ranked candidate.
All candidate evaluator findings and gates are preserved, including residual-gap acknowledgement
and uncertainty blocks. FULL_PLAN does not mean the portfolio is fully funded or evidence-clear.

Each candidate contains canonical transfers, funded/residual amounts, per-contributing-donor soft
buffer before/after/consumed cents, total incremental consumption, and the full transfer evaluation.
That evaluation contains every remaining account funding position and total portfolio gaps,
findings, M2a baseline/post-transfer exposure and receipt-set comparisons. Without a candidate,
baseline positions describe the unchanged remaining portfolio gaps. No receipt exposure is used
as a probability-weighted optimization score.

## Allocation, revalidation and ranking

1. Validate/copy/canonicalize the snapshot and request. Read the destination gap and each account's
   raw surplus/preferred capacity from M1 funding results; do not duplicate financial formulas.
2. Exclude the destination. Require explicit donor-to-destination permission and account-wide
   outgoing permission. An account with an existing funding gap has no raw surplus to contribute.
3. For the primary candidate, visit donors in ascending account ID order and allocate preferred
   capacity first. Only if a target residual remains, visit them again and use remaining raw
   surplus. Each allocation is the minimum of remaining target and current permitted capacity.
4. Generate one optional candidate using descending available capacity in each pass, with account
   ID ties. The second pass sorts remaining capacity after that candidate's first pass.
5. Merge both passes' allocations per donor and sort transfers by source ID. No zero transfers,
   chains, destination debits or incoming-transfer-funded donations are possible. Deduplicate
   identical canonical transfer lists before revalidation.
6. Pass every nonempty unique candidate to the existing `evaluateTransfers`. Invalid, prohibited,
   null-post-transfer or new/worsened-gap results are excluded from candidates and retained only
   under `rejectedCandidates`. No separate weaker validator is maintained. Uncertainty-blocked
   but otherwise safe candidates remain diagnostic, with their selection block intact.
7. Rank by funded cents descending, incremental soft-buffer consumption ascending, transfer count
   ascending, then canonical transfer tuples lexicographically. Account IDs use ASCII comparison;
   monetary tuple components compare numerically, not as decimal strings.

All monetary sums and differences use checked integer-cent utilities. Comparisons and `min` only
select already-validated integer amounts. Total eligible capacity is bounded by original total
settled cash, which snapshot validation already checks; total allocation cannot exceed that cash
or the target. Destination balance additions still receive the evaluator's checked arithmetic.
Soft reserve targets are not summed unnecessarily; their aggregate could exceed the safe range
while actual available cash and incremental consumption remain representable.

For a contributing donor:

```text
beforeBuffer = min(softReserve, baselineRawSurplus)
afterBuffer  = min(softReserve, postTransferRawSurplus)
consumed     = beforeBuffer - afterBuffer
```

This measures consumption of actual funded buffer, not the entire preferred reserve target.
For example, a donor with $50 surplus and a $100 soft preference already lacks $50 of its desired
buffer. A $20 contribution consumes $20, not $70. Consumption is reported for every contributing
donor, including zero-consumption contributions.

## Maximum-funding reasoning and limits

Let T be the original target and cᵢ each eligible donor's original raw surplus. Every valid direct
plan is bounded by T and by Σcᵢ. The two-pass allocation exhausts preferred capacity, then every
remaining eligible capacity until either T is covered or capacity is exhausted. It therefore
attains `min(T, Σcᵢ)` under this model. Revalidation is still mandatory and authoritative.
`maximumFundableCents` reports the capacity bound; actual funded cents report an accepted
candidate. Defensive revalidation failures cannot silently become recommendations.

This reasoning assumes one destination, divisible integer cents, no fees, no transfer minimums,
independent donor capacities and explicit permissions. It proves maximum achievable funding under
those constraints, not globally optimal financial planning. Both generated candidates exhaust
preferred capacity before consuming buffers, but their finite comparison does not prove a global
minimum transfer count or globally optimal preference ranking. The planner does not schedule
payments, prioritize which bills fail, search arbitrary combinations or forecast receipts.

Financial invariants are inherited and checked: cash conservation, nonnegative balances,
permissions, mandatory reserves, no new/worsened account gaps, no settled-cash use of expected
receipts, and unchanged evidence/selection rules. Partial plans and full-target plans with unrelated
residual gaps require acknowledgement when evidence is clear. Material evidence and unknown dates
block selection even if diagnostic target coverage is complete.

## Worked acceptance cases

All amounts are synthetic USD; fixed demo horizon remains 2026-11-26 through 2026-12-25 inclusive.

| Scenario                                                                        | Target | First ranked generated plan        | Target residual | Selection/result                                                                          |
| ------------------------------------------------------------------------------- | -----: | ---------------------------------- | --------------: | ----------------------------------------------------------------------------------------- |
| Confirmed Kitchen bill $10,000; A/B/C cash $12k/$3k/$8k, bills $10k/$7k/$6k     | $4,000 | A $2,000 + C $2,000 → B            |              $0 | FULL_PLAN, eligible; $23,000 conserved, no portfolio gaps or associated receipt exposure. |
| Restricted A/B/C cash $20k/$4k/$14k, bills $18k/$10k/$9k; C→B missing           | $6,000 | A $2,000 → B                       |          $4,000 | PARTIAL_PLAN; residual-gap acknowledgement required.                                      |
| Same balances, C→B permitted, A additional soft reserve $1,000                  | $6,000 | A $1,000 + C $5,000 → B            |              $0 | FULL_PLAN; no incremental soft-buffer consumption.                                        |
| Main recorded bills, C bill increased to $9,000                                 | $4,000 | A $4,000 → B                       |              $0 | FULL_PLAN; unrelated C $1,000 gap remains, acknowledgement required.                      |
| Destination already funded                                                      |     $0 | None                               |              $0 | NO_FUNDING_NEEDED; no candidate to select.                                                |
| Revised main scenario without donor permissions                                 | $4,000 | None                               |          $4,000 | NO_PLAN_FOUND; excluded donor reasons remain visible.                                     |
| Revised main scenario with material pending evidence or unknown obligation date | $4,000 | Diagnostic A $2,000 + C $2,000 → B |              $0 | BLOCKED_BY_EVIDENCE, coverage FULL_PLAN, selection blocked.                               |

A rejected $5,000 Kitchen transfer does not change the original $4,000 Bathroom target; the planner
still generates the $4,000 split from the original snapshot.

## Complexity and architecture trade-offs

Let A be accounts, P permissions, and EVAL the existing snapshot/transfer evaluation work
(including obligations, graph validation and exposure). Donor indexing/scans are O(A + P).
Each of two candidates uses O(A log A) sorting, linear allocation, canonicalization and deduplication.
At most two unique candidates are revalidated. Ranking compares at most two O(A)-length lists.
Total added planning work is O(A log A + P), plus baseline evaluation and at most two EVAL calls;
additional planner memory is O(A + P), plus retained evaluations. Existing evaluator complexity
and framework independence are unchanged.

Revalidating normalized snapshots repeats some validation deliberately: it keeps a single financial
and graph authority. The extra candidate can reduce transfer count in simple cases without adding
an optimizer or dependency. No cache, clock, randomness, services or I/O enter production domain code.

## Changed files

| Files                                                                      | Purpose                                                                                   |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| `packages/domain/src/planner.ts`                                           | New pure planner, donor diagnostics, allocation, revalidation, deduplication and ranking. |
| `packages/domain/src/types.ts`                                             | Readonly request, donor, candidate, status and result contracts.                          |
| `packages/domain/src/validation.ts`                                        | Destination request parsing using existing shape/ID/reference rules.                      |
| `packages/domain/src/index.ts`                                             | Export the planner function; public types use existing type exports.                      |
| `packages/domain/src/evaluator.ts`                                         | Engine version changes to `m2b.0`; financial behavior unchanged.                          |
| `packages/domain/test/planner.helpers.ts`                                  | Synthetic revised/restricted and parameterized portfolios.                                |
| `packages/domain/test/planner.test.ts`                                     | 55 focused acceptance, ranking, uncertainty, input and boundary cases.                    |
| `packages/domain/test/planner.properties.test.ts`                          | Two independent BigInt properties, 1,500 generated cases.                                 |
| `packages/domain/test/dependencies.test.ts`                                | Update the explicit engine-version expectation; graph assertions unchanged.               |
| `AGENTS.md`, `README.md`, `docs/REQUIREMENTS.md`, `docs/IMPLEMENTATION.md` | M2b authorization and independent-review gate; M3 remains unauthorized.                   |
| `docs/DOMAIN.md`, `docs/ARCHITECTURE.md`                                   | Concrete planner API, status refinements, metrics and domain integration.                 |
| `docs/M1_REPORT.md`, `docs/M2A_REPORT.md`                                  | Historical-report status pointers, preserving prior implementation records.               |
| `fixtures/README.md`                                                       | Describe synthetic planner fixture helpers; shared JSON remains unchanged.                |
| `docs/M2B_REPORT.md`                                                       | This handoff and verification record.                                                     |

## Verification record

| Command                                               | Result                                                          |
| ----------------------------------------------------- | --------------------------------------------------------------- |
| `npm test` before edits                               | PASS, exit 0: 225 tests in seven files.                         |
| `npm run typecheck --workspace @funding-guard/domain` | PASS after matcher correction, exit 0: domain source and tests. |
| `npm run check`                                       | PASS, exit 0: all five checks below.                            |
| ↳ `npm run lint`                                      | PASS, zero ESLint warnings.                                     |
| ↳ `npm run format:check`                              | PASS, all matched files formatted.                              |
| ↳ `npm run typecheck`                                 | PASS, root, four workspaces and domain tests.                   |
| ↳ `npm test`                                          | PASS, 282 tests in nine files.                                  |
| ↳ `npm run build`                                     | PASS, existing blank Vite entry only; no product UI verified.   |
| `git diff --check`                                    | PASS, exit 0, no tracked whitespace errors.                     |
| `git diff --exit-code -- package-lock.json`           | PASS, exit 0, lockfile unchanged.                               |

The final handoff-only documentation update was followed by another `npm run format:check` and
`git diff --check`. New files are covered by lint, formatting, type checks and tests; Git's whitespace
check alone does not inspect untracked files. The pre-existing npm unknown `python` configuration
warning remains; no configuration outside the workspace was changed. No network, install, Git-write,
service-start or billable-resource commands were run.

Existing tests were not weakened.
The only prior-test change is the new engine-version assertion. One intermediate type check
caught a readonly-array mismatch in a new Vitest matcher; passing a copied array fixed it without
changing the assertion. The production planner did not require a financial-rule correction.

The suite contains 282 tests across nine files (281 domain tests and the foundation smoke test).
Eleven property tests exercise 6,750 generated cases: 5,250 existing plus 1,500 M2b cases.
Seed 2301 runs 1,000 portfolios with 1–12 accounts, varied balances, obligations, hard/soft
reserves, permissions, account restrictions, bill statuses and due dates. An independent BigInt
oracle checks the maximum-funding bound, actual funding and residual, capacities, incremental
buffer use, conservation, absence of new/worsened gaps, revalidation equality, selection gates,
canonical order, deduplication, permutation invariance and input immutability. Seed 2302 runs
500 full-safe-range cent cases, checking exact funding, residual and cash conservation.

## Remaining issues and review points

Independent review is pending; no known unresolved domain defects remain. Review the status
refinement, no-candidate selection interpretation, funded-buffer metric, numeric lexicographic
ordering and the limited maximum-funding proof before building consumers. Snapshots and graph
facts remain caller-supplied; M3 freshness, locking, idempotency and persistence are not implemented.
The planner cannot establish that all real obligations or contractual restrictions were supplied.

No global optimization, minimum-transfer proof, live account connection or payment authorization is
claimed. Stop here for independent review. M3 and subsequent work require explicit authorization.
