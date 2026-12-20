-- Keep the original singleton key. Its other Boolean value admits one successor only.
ALTER TABLE fg_inference.deployment
  DROP CONSTRAINT deployment_singleton_check,
  ADD COLUMN predecessor_id uuid REFERENCES fg_inference.deployment(id),
  ADD CONSTRAINT deployment_continuation_check CHECK (
    (singleton AND predecessor_id IS NULL)
    OR
    (NOT singleton AND predecessor_id IS NOT NULL AND predecessor_id <> id
      AND policy = 'mvp-estimated-risk-v1' AND eligible_dispatches = 4)
  );

CREATE TRIGGER fg_deployment_no_delete BEFORE DELETE ON fg_inference.deployment
FOR EACH ROW EXECUTE FUNCTION fg_inference.reject_history_change();
