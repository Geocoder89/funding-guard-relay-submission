CREATE SCHEMA fg_workspace_binding;
REVOKE ALL ON SCHEMA fg_workspace_binding FROM PUBLIC;

CREATE TABLE fg_workspace_binding.identity (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  workspace_id uuid NOT NULL,
  generation integer NOT NULL CHECK (generation > 0)
);
REVOKE ALL ON fg_workspace_binding.identity FROM PUBLIC;
