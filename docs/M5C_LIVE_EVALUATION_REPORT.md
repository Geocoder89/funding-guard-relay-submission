# M5c live evaluation record

**Session suspended.** Preserve the existing intelligence ledger. The browser startup commands below are historical. No further live inference is authorized in this session.

## Owner-operated CLI evaluation

The owner reported four successful Claude Haiku 4.5 invocations on the approved US inference profile. Every case returned BEDROCK origin, PROPOSAL focus, accepted grounded ordering, identical authoritative financial facts, preserved mandatory warnings, COMPLETE transport, an end_turn stop and no fallback. These observations come from the owner’s CLI runs.

| Case             | Input tokens | Output tokens | Total latency | Service latency | Estimated USD |
| ---------------- | -----------: | ------------: | ------------: | --------------: | ------------: |
| Revised Kitchen  |        3,628 |           278 |      8,502 ms |        4,619 ms |     0.0055198 |
| Restricted       |        4,021 |           349 |     10,767 ms |        5,078 ms |     0.0063426 |
| Pending evidence |        3,989 |           370 |      5,696 ms |        5,095 ms |     0.0064229 |
| Initial          |        2,982 |           140 |      2,480 ms |        1,943 ms |     0.0040502 |
| Total            |       14,620 |         1,137 |     27,445 ms |       16,735 ms |     0.0223355 |

Average end-to-end latency was **6.86125 seconds**. Cost estimates use the prior planning rates of USD 1.10 per million input tokens and USD 5.50 per million output tokens. AWS invoices were not independently reconciled. The model changed relative order in three cases. Rendered claims totaled 42 in the deterministic baselines and 38 with provider ordering. Some omissions follow from the allowed narrative scope. This small synthetic sample demonstrates grounded ordering in the tested CLI cases. Production reliability, customer comprehension and incremental usefulness remain unproved.

Read-only inspection found contiguous intelligence markers `attempt-1` through `attempt-4` and extraction markers `attempt-1` through `attempt-9`. Neither ledger contained an in-flight or suspension marker. That leaves 26 intelligence slots and three extraction slots. The counts matched the expected state.

## Owner-operated browser attempts

| Attempt | Case            | Request bytes | Input tokens | Output tokens | Reported provider elapsed | Transport | Application result                                 | Estimated USD |
| ------- | --------------- | ------------: | -----------: | ------------: | ------------------------: | --------- | -------------------------------------------------- | ------------: |
| 5       | Revised Kitchen |        10,739 |        3,658 |           257 |                  3,640 ms | COMPLETE  | Invalid ordering, deterministic fallback           |     0.0054373 |
| 6       | Revised Kitchen |        10,739 |      Unknown |       Unknown |                 25,045 ms | ABORTED   | 25-second provider timeout, deterministic fallback |       Unknown |

Attempt 5 completed the transport. The rejected model output was not retained, so its validation branch is unknown. Attempt 6 was dispatched and exceeded the application's deadline. Its AWS latency cause and charged usage are unknown. Known usage across attempts 1–5 is 18,278 input and 1,394 output tokens, estimated at **USD 0.0277728**. The total for all six attempts is unknown. The estimated amounts use the prior planning rates and are not invoice reconciliation.

At M5c.4d inspection the intelligence ledger had six attempt markers and a suspension marker, with no in-flight marker. The extraction ledger had nine attempt markers, no in-flight or suspension marker and three unused slots. Neither ledger changed during offline investigation. See the [V2 proposal](M5C_INTELLIGENCE_V2_PROPOSAL.md) for the packet comparison and proposed future review.

## Prepared browser environment

The Docker PostgreSQL data mount remained read-only. Preparation used a new disposable native PostgreSQL 16 cluster on `127.0.0.1:15434`. Existing migrations and the standard synthetic seed applied to its fresh database. The persistent demo services on ports 3001 and 5173 and the Docker database were left untouched.

The prepared database URL is:

```text
postgresql://funding_guard:synthetic_local_only@127.0.0.1:15434/funding_guard_m3a_test
```

The validation API uses port 3004. The isolated Vite configuration keeps the existing development config and routes its port 5178 frontend to that API. The config is at `.cache/m5c/live-browser-vite.config.mts` in this checkout.

### Offline reconciliation

With both providers disabled, the local Express API accepted the synthetic Kitchen evidence as pending. An explicit human confirmation request recorded the USD 10,000 outstanding obligation at snapshot 3. The standard decision endpoint saved the original USD 4,000 Kitchen-to-Bathroom proposal and its canonical split alternative. The separate offline intelligence HTTP check returned DETERMINISTIC with PROVIDER_DISABLED, validated against the shared schema and recorded no selection.

| Engine result                           | Original proposal      | Stored split alternative                         |
| --------------------------------------- | ---------------------- | ------------------------------------------------ |
| Bathroom baseline target gap            | USD 4,000              | USD 4,000                                        |
| Transfers into Bathroom                 | USD 4,000 from Kitchen | USD 2,000 from Kitchen and USD 2,000 from Office |
| Bathroom residual target gap            | USD 0                  | USD 0                                            |
| Additional Kitchen obligation shortfall | USD 2,000              | USD 0                                            |
| Newly exposed expected receipts         | USD 15,000             | USD 0                                            |

The deterministic response contained the new gap and receipt warnings and both recorded prerequisite edges. Firefox then evaluated the same proposal through the isolated frontend and confirmed the financial assessment and idle intelligence control. The browser did not click the explanation control.

The offline API, frontend and browser processes were stopped. The prepared database is still running for the owner’s check. No additional AWS requests were made. Both ledger snapshots matched before and after preparation. The 851-test acceptance baseline was carried forward. This documentation and environment handoff used the targeted offline HTTP and browser checks, documentation formatting and the diff check.

## Historical owner-operated browser instructions

Run from the repository root in two terminals. Use the already approved `funding-guard` profile. The commands below remove inherited static credential variables for this process so they do not shadow the profile. The API and frontend bind only to loopback.

**Terminal 1 — API**

```sh
env -u AWS_ACCESS_KEY_ID -u AWS_SECRET_ACCESS_KEY -u AWS_SESSION_TOKEN \
  AWS_PROFILE=funding-guard AWS_REGION=us-east-1 \
  EVIDENCE_EXTRACTION_MODE=disabled \
  FINANCIAL_INTELLIGENCE_MODE=bedrock \
  INTELLIGENCE_EVALUATION_APPROVAL=synthetic-ordering-local-bytes-v1 \
  DATABASE_URL=postgresql://funding_guard:synthetic_local_only@127.0.0.1:15434/funding_guard_m3a_test \
  PORT=3004 npm run dev --workspace @funding-guard/api
```

**Terminal 2 — frontend**

```sh
npm run dev --workspace @funding-guard/web -- --config "$PWD/.cache/m5c/live-browser-vite.config.mts"
```

1. Open `http://127.0.0.1:5178/`. In Funding decisions, add a $4,000 transfer from Kitchen renovation to Bathroom renovation, set Bathroom renovation as the alternative funding destination, and select **Evaluate proposal**. Evaluation uses the deterministic engine and dispatches no inference.
2. Confirm the pre-click assessment matches the offline reconciliation below. Record the current intelligence marker list with `ls -1 "$HOME/.funding-guard-intelligence-evaluation"`. It should still contain attempts 1–4 only.
3. For the one owner-approved invocation, click **Explain this decision** once. Check for **Bedrock-prioritized intelligence**. Confirm both plans close Bathroom’s $4,000 gap, and that the original adds a $2,000 Kitchen shortfall and $15,000 in newly exposed expected receipts while the split adds neither.
4. Check **Warnings and constraints** for blocked original selection and the authoritative gap and receipt warnings. Expand **Downstream dependencies → Original proposal paths** to inspect the recorded Kitchen obligation → Cabinet installation complete milestone → Kitchen expected receipt edges. Exposure remains contingent. Expand **Supporting explanation** to inspect the provider-prioritized supporting claims. The server appends mandatory coverage, so the full displayed order includes both provider ordering and deterministic additions.
5. In Terminal 1, inspect the `INTELLIGENCE_TRANSPORT` line for request bytes, input/output tokens, local and service latency, COMPLETE and end_turn on a successful attempt. The correlated HTTP operation should complete successfully. Inspect the intelligence ledger read-only and expect exactly one new `attempt-5` marker with no in-flight or suspension marker after success. The extraction ledger should still show attempts 1–9. If fallback, suspension or unexpected accounting occurs, record the result and stop instead of retrying.

### Shutdown and cleanup

Stop both terminal processes with Ctrl-C. Stop the disposable database with:

```sh
pg_ctl -D /tmp/fg-m5c4c.VkzBMf/data -m fast -w stop
```

After shutdown, the optional cleanup below removes only this disposable cluster. Retain it if the browser run still needs to be reviewed.

```sh
rm -r /tmp/fg-m5c4c.VkzBMf
```

The separate intelligence and extraction ledgers are outside this cleanup.
