# Synthetic fixtures

`portfolios/main.json` extends the reviewed M1 three-project snapshot with M2a dependencies: A $12,000/$8,000 obligations,
B $3,000/$7,000, C $8,000/$6,000, zero reserves, and explicit A-to-B/C-to-B permissions.
Kitchen bill → cabinet installation milestone → $15,000 expected receipt uses explicit typed
completion-prerequisite edges. The receipt remains separate from settled cash. No evidence is pending in this baseline.

Domain tests clone this fixture to model the $10,000 replacement bill, pending evidence,
restrictions, reserves and invalid inputs. Replacing the bill in a test models a new confirmed
snapshot; evidence confirmation and revision persistence are not implemented in M1.
Evidence source samples and labelled AI evaluation cases belong to later milestones.
Use synthetic USD data only. Fixed demo as-of: 2026-11-26; horizon end: 2026-12-25 inclusive.
Never place customer records, credentials or real account data here.

M2a tests vary statuses, graph topology, cross-project prerequisites and baseline/post-transfer
exposure. The $2,000 Kitchen + $2,000 Office split is supplied explicitly, never generated.
Required empty graph arrays must be provided when there are no dependencies; deleting an
endpoint requires removing its incident edges to retain a valid snapshot.

M2b synthetic portfolios are constructed in `packages/domain/test/planner.helpers.ts`: the revised
main scenario, restricted $4,000 residual, and parameterized account rows with explicit reserves
and directional permissions. The planner tests generate the split; the M2a supplied-plan tests
remain regression coverage. Property fixtures vary 1–12 accounts, statuses, dates, balances,
obligations, reserves and permissions. The shared JSON financial baseline remains unchanged.
