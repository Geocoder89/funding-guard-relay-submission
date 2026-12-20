ALTER TABLE fg_inference.deployment
  DROP CONSTRAINT deployment_dispatch_ceiling_check,
  DROP CONSTRAINT deployment_monetary_ceiling_check,
  DROP CONSTRAINT deployment_reservation_check,
  DROP CONSTRAINT deployment_policy_check,
  ADD COLUMN approval_digest text,
  ADD COLUMN eligible_dispatches integer,
  ADD CONSTRAINT governed_envelope CHECK (
    (policy = 'synthetic-proof-v1' AND reservation = 20000
      AND dispatch_ceiling BETWEEN 1 AND 150 AND monetary_ceiling BETWEEN 1 AND 3000000
      AND approval_digest IS NULL AND eligible_dispatches IS NULL)
    OR
    (policy = 'mvp-estimated-risk-v1' AND reservation = 240000
      AND dispatch_ceiling = 40 AND monetary_ceiling = 9600000
      AND approval_digest IS NOT NULL AND approval_digest ~ '^[a-f0-9]{64}$'
      AND eligible_dispatches IS NOT NULL AND eligible_dispatches BETWEEN 4 AND 40)
  );

ALTER TABLE fg_inference.bucket DROP CONSTRAINT bucket_name_check,
  ADD CONSTRAINT bucket_name_check
    CHECK (name IN ('OWNER', 'OWNER_LATER', 'FRIEND', 'FRIEND_EXPANSION', 'RELAY', 'CONTINGENCY'));

ALTER TABLE fg_inference.attempt ADD COLUMN approval_digest text,
  ADD COLUMN config_version text NOT NULL DEFAULT 'synthetic-converse-v1',
  ADD CONSTRAINT attempt_approval_kind CHECK (
    (policy = 'synthetic-proof-v1' AND approval_digest IS NULL AND config_version = 'synthetic-converse-v1')
    OR (policy = 'mvp-estimated-risk-v1' AND approval_digest IS NOT NULL
      AND config_version = 'standard-converse-v1' AND approval_digest ~ '^[a-f0-9]{64}$')
  );

CREATE TABLE fg_inference.usage_observation (
  attempt_id uuid PRIMARY KEY REFERENCES fg_inference.attempt(id),
  observed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  evidence jsonb NOT NULL CHECK (jsonb_typeof(evidence) = 'object'
    AND octet_length(evidence::text) <= 2097152)
);
CREATE TRIGGER fg_usage_append_only BEFORE UPDATE OR DELETE ON fg_inference.usage_observation
FOR EACH ROW EXECUTE FUNCTION fg_inference.reject_history_change();

CREATE FUNCTION fg_inference.preserve_deployment_policy() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.policy <> OLD.policy OR (
    OLD.policy = 'mvp-estimated-risk-v1' AND (
      (to_jsonb(NEW) - ARRAY['eligible_dispatches', 'suspended'])
        IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['eligible_dispatches', 'suspended'])
      OR NEW.eligible_dispatches < OLD.eligible_dispatches
      OR (OLD.suspended AND NOT NEW.suspended)
    )) THEN
    RAISE EXCEPTION 'Inference policy changes require a separately reviewed migration' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER fg_policy_identity BEFORE UPDATE ON fg_inference.deployment
FOR EACH ROW EXECUTE FUNCTION fg_inference.preserve_deployment_policy();
