-- Legacy true/false rows retain their identities and immutable policy. Windows use
-- the same deployment IDs, attempt history, and aggregate budget.
ALTER TABLE fg_inference.deployment
  DROP CONSTRAINT deployment_pkey,
  DROP CONSTRAINT deployment_continuation_check,
  ALTER COLUMN singleton DROP NOT NULL,
  ADD PRIMARY KEY (id),
  ADD UNIQUE (singleton),
  ADD COLUMN operating_sequence integer UNIQUE,
  ADD COLUMN operating_kind text,
  ADD COLUMN operating_grants jsonb,
  ADD CONSTRAINT deployment_operating_window CHECK (
    (singleton IS NOT NULL AND operating_sequence IS NULL AND operating_kind IS NULL
      AND operating_grants IS NULL
      AND ((singleton AND predecessor_id IS NULL) OR
        (NOT singleton AND predecessor_id IS NOT NULL AND predecessor_id <> id
          AND policy = 'mvp-estimated-risk-v1' AND eligible_dispatches = 4)))
    OR
    (singleton IS NULL AND operating_sequence IS NOT NULL AND operating_sequence > 0
      AND operating_kind IS NOT NULL AND operating_kind IN ('OWNER', 'RELAY')
      AND operating_grants IS NOT NULL AND jsonb_typeof(operating_grants) = 'array'
      AND jsonb_array_length(operating_grants) BETWEEN 1 AND 4
      AND predecessor_id IS NOT NULL AND predecessor_id <> id
      AND policy = 'mvp-estimated-risk-v1'
      AND ends_at - starts_at <= interval '30 days')
  );

CREATE UNIQUE INDEX fg_one_live_operating_window ON fg_inference.deployment ((true))
WHERE operating_sequence IS NOT NULL AND NOT suspended;
CREATE UNIQUE INDEX fg_one_operating_successor ON fg_inference.deployment (predecessor_id)
WHERE operating_sequence IS NOT NULL;

ALTER TABLE fg_inference.deployment DROP CONSTRAINT governed_envelope,
  ADD CONSTRAINT governed_envelope CHECK (
    (policy = 'synthetic-proof-v1' AND reservation = 20000
      AND dispatch_ceiling BETWEEN 1 AND 150 AND monetary_ceiling BETWEEN 1 AND 3000000
      AND approval_digest IS NULL AND eligible_dispatches IS NULL)
    OR
    (policy = 'mvp-estimated-risk-v1' AND reservation = 240000
      AND dispatch_ceiling = 40 AND monetary_ceiling = 9600000
      AND approval_digest IS NOT NULL AND approval_digest ~ '^[0-9a-f]{64}$'
      AND eligible_dispatches IS NOT NULL
      AND ((operating_sequence IS NULL AND eligible_dispatches BETWEEN 4 AND 40)
        OR (operating_sequence IS NOT NULL AND eligible_dispatches BETWEEN 1 AND 12)))
  );

CREATE TRIGGER fg_operating_allocation_immutable BEFORE UPDATE ON fg_inference.deployment
FOR EACH ROW WHEN (OLD.operating_sequence IS NOT NULL
  AND OLD.eligible_dispatches IS DISTINCT FROM NEW.eligible_dispatches)
EXECUTE FUNCTION fg_inference.reject_history_change();
