CREATE TABLE fg_workspace (
  id uuid PRIMARY KEY,
  database_key text NOT NULL UNIQUE CHECK (database_key ~ '^[a-z][a-z0-9_]{0,31}$'),
  generation integer NOT NULL DEFAULT 1 CHECK (generation > 0),
  active boolean NOT NULL DEFAULT true
);
CREATE TABLE fg_grant (
  id uuid PRIMARY KEY,
  slot text NOT NULL UNIQUE,
  workspace_id uuid NOT NULL UNIQUE REFERENCES fg_workspace(id),
  access_group text NOT NULL CHECK (access_group IN ('OWNER', 'FRIEND', 'RELAY')),
  generation integer NOT NULL DEFAULT 1 CHECK (generation > 0),
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  CHECK ((access_group = 'OWNER' AND slot = 'owner') OR
         (access_group = 'FRIEND' AND slot ~ '^friend-[1-9][0-9]{0,8}$') OR
         (access_group = 'RELAY' AND slot ~ '^relay-[1-9][0-9]{0,8}$'))
);
CREATE TABLE fg_invitation (
  id uuid PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES fg_grant(id),
  grant_generation integer NOT NULL,
  digest bytea NOT NULL UNIQUE CHECK (octet_length(digest) = 32),
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  consumed_at timestamptz,
  revoked_at timestamptz
);
CREATE INDEX fg_invitation_grant_idx ON fg_invitation(grant_id);
CREATE TABLE fg_session (
  digest bytea PRIMARY KEY CHECK (octet_length(digest) = 32),
  grant_id uuid NOT NULL UNIQUE REFERENCES fg_grant(id),
  grant_generation integer NOT NULL,
  workspace_generation integer NOT NULL,
  expires_at timestamptz NOT NULL,
  idle_until timestamptz NOT NULL,
  CHECK (idle_until <= expires_at)
);
CREATE TABLE fg_access_audit (
  id uuid PRIMARY KEY,
  grant_id uuid NOT NULL REFERENCES fg_grant(id),
  operation text NOT NULL CHECK (operation IN ('ISSUE', 'REPLACE', 'REVOKE')),
  operator text NOT NULL,
  reason text NOT NULL,
  invitation_id uuid REFERENCES fg_invitation(id),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
