# M5c Financial Intelligence V2 live acceptance

The owner accepted three Claude Haiku 4.5 V2 invocations across two synthetic scenarios and two environments, the evaluation CLI and local browser. The live evaluation is closed. This record combines owner-reported execution results with a read-only ledger check and offline regression validation. [V2 preflight](M5C_INTELLIGENCE_V2_LIVE_PREFLIGHT_REPORT.md) · [V1 evaluation history](M5C_LIVE_EVALUATION_REPORT.md)

## Owner-operated results

| Attempt   | Scenario and surface    | Request bytes | Input tokens | Output tokens | Provider elapsed | Service latency | Estimated USD |
| --------- | ----------------------- | ------------: | -----------: | ------------: | ---------------: | --------------: | ------------: |
| 1         | Revised Kitchen CLI     |         3,447 |        1,030 |            28 |         2,923 ms |        2,305 ms |      0.001287 |
| 2         | Revised Kitchen browser |         3,447 |        1,030 |            28 |         1,567 ms |          739 ms |      0.001287 |
| 3         | Pending evidence CLI    |         3,347 |          999 |            28 |         1,494 ms |          805 ms |     0.0012529 |
| **Total** |                         |               |    **3,059** |        **84** |     **5,984 ms** |                 | **0.0038269** |

All three had accepted Bedrock origin, COMPLETE transport and an end_turn stop, with no fallback or rejection reported.

- **Revised Kitchen CLI.** The accepted emphasis matched the deterministic obligation-shortfall baseline. Authoritative facts and mandatory warnings matched exactly. Dependency attribution was proposal-scoped with one edge. Review coverage was the mandatory proposal restriction.
- **Revised Kitchen browser.** The deterministic narrative returned in 111 ms. The intelligence request returned HTTP 200 in 1,703 ms at snapshot version 3. The accepted explanation kept the obligation-shortfall headline, financial comparison, recorded dependencies, warnings and simulated selection eligibility. Both plans closed Bathroom's USD 4,000 gap. The original transfer added a USD 2,000 Kitchen shortfall and newly exposed USD 15,000 in expected receipts. The stored split added neither.
- **Pending evidence CLI.** Bedrock chose obligation shortfall while the deterministic baseline emphasized material evidence. Authoritative facts and mandatory warnings matched exactly. Proposal dependency attribution contained one edge and the mandatory decision-level evidence review remained present. This is an observed change in emphasis within the allowed catalogue. The run did not test user comprehension or establish that the new emphasis was preferable.

## Matched V1 and V2 observations

Pairs use the same synthetic scenario and execution surface. CLI V1 request bytes are the previously measured complete command envelopes for the corresponding fixtures. V1 browser attempt 5 returned a complete transport but failed application ordering validation. Attempt 6 is excluded from the comparison because it timed out and usage is unknown. The recorded V1 CLI timing was total elapsed and V2 records provider elapsed. These are observed run latencies, and the small sample and timing boundaries limit direct attribution.

| Scenario and surface    | Request bytes V1 → V2        | Input tokens V1 → V2  | Output tokens V1 → V2 | Reported elapsed V1 → V2 | Estimated USD V1 → V2         |
| ----------------------- | ---------------------------- | --------------------- | --------------------- | ------------------------ | ----------------------------- |
| Revised Kitchen CLI     | 10,728 → 3,447 (67.9% lower) | 3,628 → 1,030 (71.6%) | 278 → 28 (89.9%)      | 8,502 → 2,923 ms (65.6%) | 0.0055198 → 0.001287 (76.7%)  |
| Revised Kitchen browser | 10,739 → 3,447 (67.9% lower) | 3,658 → 1,030 (71.8%) | 257 → 28 (89.1%)      | 3,640 → 1,567 ms (57.0%) | 0.0054373 → 0.001287 (76.3%)  |
| Pending evidence CLI    | 11,736 → 3,347 (71.5% lower) | 3,989 → 999 (75.0%)   | 370 → 28 (92.4%)      | 5,696 → 1,494 ms (73.8%) | 0.0064229 → 0.0012529 (80.5%) |

The V2 catalogue removes the need to send the full fact graph and request an ordering across the full claim inventory. The server still owns claim text, money, eligibility and mandatory warnings. This evidence covers two scenarios only and leaves customer usefulness and production reliability unproved. [V1 command-envelope measurements](M5C_BEDROCK_REPORT.md) · [V2 implementation](M5C_INTELLIGENCE_V2_IMPLEMENTATION_REPORT.md)

## Ledger and cost reconciliation

| Ledger              | Verified reservation markers | Remaining reservations | Observed status                                       |
| ------------------- | ---------------------------- | ---------------------- | ----------------------------------------------------- |
| V1 intelligence     | Contiguous attempts 1–6      | Session suspended      | Suspension marker present, no in-flight marker        |
| V2 intelligence     | Contiguous attempts 1–3      | 3                      | No in-flight or suspension marker. Evaluation closed. |
| Evidence extraction | Contiguous attempts 1–9      | 3                      | No in-flight or suspension marker                     |

The counts match the owner-reported state. Known historical estimated inference spend of USD 0.0474914 plus the V2 estimate of USD 0.0038269 totals **USD 0.0513183**, plus the unknown charge for aborted V1 attempt six. Estimates apply the established planning rates of USD 1.10 per million input tokens and USD 5.50 per million output tokens to reported usage. AWS invoices were not reconciled. Preserve all ledgers and unused reservations.

## M6 handoff

- Keep mandatory evidence review and simulated selection restrictions prominent regardless of AI-selected emphasis. Pending evidence is the live case that demonstrated a shift away from evidence as the lead.
- Review information hierarchy, dependency visualization, repeated metrics and technical terminology. Preserve scope, contingent receipt semantics and authoritative values.
- Rehearse a clean development startup, including rebuilding shared contracts before Vite. An earlier local browser run failed on stale compiled contracts. The README now identifies that build step.
- Diagnose the previously observed read-only Docker PostgreSQL data mount separately. Final validation reused the established isolated native PostgreSQL 16 service on loopback. No Docker data or persistent demo data were reset.

## Validation

Regression commands explicitly set extraction, V1 intelligence and V2 intelligence to disabled. Automated provider tests use offline fixtures. No AWS requests were made.

| Check                                     | Actual result                                                                                                                                |
| ----------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `npm run check`                           | Passed with loopback access. 782 standard tests across 32 files, lint, formatting, type checks and build.                                    |
| `npm run check:database`                  | Passed. All 125 PostgreSQL tests across four files used an explicit `DATABASE_TEST_URL` on the established isolated native loopback service. |
| `npm run smoke:api`                       | Passed. The compiled backend responded to liveness and shut down gracefully.                                                                 |
| `npm audit --audit-level=high`            | Passed. Zero reported vulnerabilities.                                                                                                       |
| `npm audit --omit=dev --audit-level=high` | Passed. Zero reported vulnerabilities.                                                                                                       |
| `git diff --check`                        | Passed.                                                                                                                                      |

The 907-test baseline was preserved. The first sandboxed project check could not bind the HTTP test listener and reported 16 setup failures. The loopback-enabled rerun passed all 782 tests. The build emitted the existing Zod annotation warnings, and npm warned about the local `python` configuration.

### Release scope

The review covered tracked and untracked release candidates. The source changes relative to the branch base belong to the reviewed intelligence implementation and selection recovery work. This acceptance pass changed documentation only. The diff includes no dependency, lockfile, schema, migration or domain engine changes. Generated files and caches are ignored. The credential-pattern scan flagged one existing dummy URL in an HTTP log-redaction fixture. Documented database credentials are local synthetic values. The ten screenshots capture historical synthetic UI runs, and visual review found no exposed credentials. The PNGs contain no embedded text or EXIF metadata. Read-only before/after ledger metadata matched.

## Proposed pull request

**Title:** Add grounded financial intelligence to saved funding decisions

**Description:**

- Adds a deterministic narrative and optional, grounded V2 prioritization for saved funding decisions. Preserves exact financial facts, canonical comparisons, dependencies, warnings, human-review requirements and selection safeguards. Provides freshness checks and deterministic fallback.
- Preserves the 907-test baseline (782 standard and 125 PostgreSQL). Compiled API smoke, full and production dependency audits, and the diff check passed.
- Records three accepted owner-operated Bedrock invocations across Revised Kitchen and Pending evidence. The Pending evidence run changed emphasis while preserving mandatory review. The bounded evaluation is closed, and V1 history and unused reservations are preserved.
- Synthetic prototype only. Customer usefulness, production reliability and billing reconciliation remain open. Live execution is disabled by default.
