CREATE SCHEMA fg_inference;
REVOKE ALL ON SCHEMA fg_inference FROM PUBLIC;

CREATE TABLE fg_inference.deployment (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  id uuid NOT NULL UNIQUE,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL CHECK (ends_at > starts_at),
  dispatch_ceiling integer NOT NULL CHECK (dispatch_ceiling BETWEEN 1 AND 150),
  monetary_ceiling bigint NOT NULL CHECK (monetary_ceiling BETWEEN 1 AND 3000000),
  reservation bigint NOT NULL CHECK (reservation = 20000),
  policy text NOT NULL CHECK (policy = 'synthetic-proof-v1'),
  suspended boolean NOT NULL DEFAULT false
);
CREATE TABLE fg_inference.bucket (
  name text PRIMARY KEY CHECK (name IN ('OWNER', 'FRIEND', 'FRIEND_EXPANSION', 'RELAY', 'CONTINGENCY')),
  capacity integer NOT NULL CHECK (capacity BETWEEN 0 AND 60)
);
CREATE TABLE fg_inference.allowance (
  grant_id uuid PRIMARY KEY REFERENCES public.fg_grant(id),
  dispatches integer NOT NULL CHECK (dispatches BETWEEN 0 AND 150)
);
CREATE TABLE fg_inference.attempt (
  id uuid PRIMARY KEY,
  deployment_id uuid NOT NULL REFERENCES fg_inference.deployment(id),
  grant_id uuid NOT NULL REFERENCES public.fg_grant(id),
  workspace_id uuid NOT NULL REFERENCES public.fg_workspace(id),
  workspace_generation integer NOT NULL CHECK (workspace_generation > 0),
  access_group text NOT NULL CHECK (access_group IN ('OWNER', 'FRIEND', 'RELAY')),
  session_binding bytea NOT NULL CHECK (octet_length(session_binding) = 32),
  operation text NOT NULL CHECK (operation IN ('EXTRACTION', 'NARRATIVE_V2')),
  intent_digest text NOT NULL CHECK (intent_digest ~ '^[0-9a-f]{64}$'),
  request_digest text NOT NULL CHECK (request_digest ~ '^[0-9a-f]{64}$'),
  profile text NOT NULL,
  model text NOT NULL,
  region text NOT NULL,
  prompt_version text NOT NULL,
  schema_version text NOT NULL,
  policy text NOT NULL,
  proof_expires_at timestamptz NOT NULL,
  max_input integer NOT NULL CHECK (max_input > 0),
  max_output integer NOT NULL CHECK (max_output > 0),
  maximum_cost bigint NOT NULL CHECK (maximum_cost > 0),
  reserved bigint NOT NULL CHECK (reserved >= maximum_cost),
  state text NOT NULL DEFAULT 'RESERVED' CHECK (state IN ('RESERVED','SENDING','ACCOUNTED','UNSENT','UNCERTAIN')),
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  claimed_at timestamptz,
  worker_pid integer,
  worker_host text,
  finished_at timestamptz,
  input_tokens integer,
  output_tokens integer,
  actual_cost bigint,
  UNIQUE (deployment_id, workspace_id, workspace_generation, operation, intent_digest),
  CHECK ((state IN ('RESERVED','UNSENT')) = (claimed_at IS NULL)),
  CHECK ((claimed_at IS NULL AND worker_pid IS NULL AND worker_host IS NULL) OR
         (claimed_at IS NOT NULL AND worker_pid IS NOT NULL AND worker_pid > 0 AND worker_host IS NOT NULL)),
  CHECK ((state IN ('RESERVED','SENDING')) = (finished_at IS NULL)),
  CHECK ((state = 'ACCOUNTED') = (input_tokens IS NOT NULL AND output_tokens IS NOT NULL AND actual_cost IS NOT NULL)),
  CHECK (input_tokens BETWEEN 0 AND max_input AND output_tokens BETWEEN 0 AND max_output AND actual_cost BETWEEN 0 AND reserved)
);
CREATE UNIQUE INDEX fg_single_dispatch ON fg_inference.attempt ((true))
WHERE state IN ('RESERVED', 'SENDING');
CREATE TABLE fg_inference.event (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  attempt_id uuid REFERENCES fg_inference.attempt(id),
  kind text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}',
  occurred_at timestamptz NOT NULL DEFAULT clock_timestamp()
);

CREATE FUNCTION fg_inference.enforce_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF (to_jsonb(NEW) - ARRAY['state','claimed_at','worker_pid','worker_host','finished_at','input_tokens','output_tokens','actual_cost'])
    IS DISTINCT FROM
     (to_jsonb(OLD) - ARRAY['state','claimed_at','worker_pid','worker_host','finished_at','input_tokens','output_tokens','actual_cost']) THEN
    RAISE EXCEPTION 'Inference attempt identity is immutable' USING ERRCODE = '23514';
  END IF;
  IF NOT ((OLD.state = 'RESERVED' AND NEW.state IN ('SENDING','UNSENT')) OR
          (OLD.state = 'SENDING' AND NEW.state IN ('ACCOUNTED','UNCERTAIN'))) THEN
    RAISE EXCEPTION 'Invalid inference attempt transition' USING ERRCODE = '23514';
  END IF;
  IF OLD.state = 'SENDING' AND
     (NEW.claimed_at, NEW.worker_pid, NEW.worker_host) IS DISTINCT FROM
     (OLD.claimed_at, OLD.worker_pid, OLD.worker_host) THEN
    RAISE EXCEPTION 'Inference claim is immutable' USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END
$$;
CREATE TRIGGER fg_attempt_transition BEFORE UPDATE ON fg_inference.attempt
FOR EACH ROW EXECUTE FUNCTION fg_inference.enforce_transition();

CREATE FUNCTION fg_inference.reject_history_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Inference authorization history is append-only' USING ERRCODE = '23514';
END
$$;
CREATE TRIGGER fg_attempt_no_delete BEFORE DELETE ON fg_inference.attempt
FOR EACH ROW EXECUTE FUNCTION fg_inference.reject_history_change();
CREATE TRIGGER fg_event_append_only BEFORE UPDATE OR DELETE ON fg_inference.event
FOR EACH ROW EXECUTE FUNCTION fg_inference.reject_history_change();
