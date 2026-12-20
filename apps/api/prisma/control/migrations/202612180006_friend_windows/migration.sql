-- Extend the existing constrained lineage; preserve every prior deployment,
-- attempt, allowance, event, usage observation, index and immutability trigger.
ALTER TABLE fg_inference.deployment
  DROP CONSTRAINT deployment_operating_window,
  ADD CONSTRAINT deployment_operating_window CHECK (
    (singleton IS NOT NULL AND operating_sequence IS NULL AND operating_kind IS NULL
      AND operating_grants IS NULL
      AND ((singleton AND predecessor_id IS NULL) OR
        (NOT singleton AND predecessor_id IS NOT NULL AND predecessor_id <> id
          AND policy = 'mvp-estimated-risk-v1' AND eligible_dispatches = 4)))
    OR
    (singleton IS NULL AND operating_sequence IS NOT NULL AND operating_sequence > 0
      AND operating_kind IS NOT NULL AND operating_kind IN ('OWNER', 'RELAY', 'FRIEND')
      AND operating_grants IS NOT NULL AND jsonb_typeof(operating_grants) = 'array'
      AND jsonb_array_length(operating_grants) BETWEEN 1 AND 4
      AND (operating_kind <> 'FRIEND' OR
        (jsonb_array_length(operating_grants) <= 3
          AND eligible_dispatches BETWEEN 1 AND 8))
      AND predecessor_id IS NOT NULL AND predecessor_id <> id
      AND policy = 'mvp-estimated-risk-v1'
      AND ends_at - starts_at <= interval '30 days')
  );
