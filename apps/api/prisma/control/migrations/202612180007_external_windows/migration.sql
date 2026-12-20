-- Only the constraint envelopes change. Historical rows, lineage, independent
-- witness, immutability triggers, unique indexes and all budget buckets remain.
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
      AND operating_kind IS NOT NULL
      AND operating_kind IN ('OWNER', 'RELAY', 'FRIEND', 'EXTERNAL')
      AND operating_grants IS NOT NULL AND jsonb_typeof(operating_grants) = 'array'
      AND (
        (operating_kind <> 'EXTERNAL'
          AND jsonb_array_length(operating_grants) BETWEEN 1 AND 4
          AND (operating_kind <> 'FRIEND' OR
            (jsonb_array_length(operating_grants) <= 3 AND eligible_dispatches BETWEEN 1 AND 8)))
        OR
        (operating_kind = 'EXTERNAL'
          AND jsonb_array_length(operating_grants) BETWEEN 2 AND 7
          AND jsonb_array_length(jsonb_path_query_array(operating_grants,
            'strict $[*] ? (@.accessGroup == "FRIEND")'::jsonpath, '{}'::jsonb, true)) BETWEEN 1 AND 3
          AND jsonb_array_length(jsonb_path_query_array(operating_grants,
            'strict $[*] ? (@.accessGroup == "RELAY")'::jsonpath, '{}'::jsonb, true)) BETWEEN 1 AND 4
          AND jsonb_array_length(jsonb_path_query_array(operating_grants,
            'strict $[*] ? (@.accessGroup == "FRIEND" || @.accessGroup == "RELAY")'::jsonpath,
            '{}'::jsonb, true)) = jsonb_array_length(operating_grants)
          AND eligible_dispatches BETWEEN 2 AND 20
          AND ends_at - starts_at <= interval '7 days')
      )
      AND predecessor_id IS NOT NULL AND predecessor_id <> id
      AND policy = 'mvp-estimated-risk-v1'
      AND ends_at - starts_at <= interval '30 days')
  ),
  DROP CONSTRAINT governed_envelope,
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
        OR (operating_sequence IS NOT NULL AND operating_kind <> 'EXTERNAL'
          AND eligible_dispatches BETWEEN 1 AND 12)
        OR (operating_sequence IS NOT NULL AND operating_kind = 'EXTERNAL'
          AND eligible_dispatches BETWEEN 2 AND 20)))
  );
