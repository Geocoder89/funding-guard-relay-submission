-- Run explicitly as the owner of the newly migrated dedicated control database.
-- Pass expected_db, api_role, broker_role and monitor_role as psql variables.
\set ON_ERROR_STOP on
BEGIN;
SELECT current_database() = :'expected_db'
   AND current_database() ~ '^fg_[a-z0-9_]+_control$'
   AND :'api_role' = current_database() || '_runtime'
   AND :'broker_role' = regexp_replace(current_database(), '_control$', '_broker_runtime')
   AND :'monitor_role' = current_database() || '_monitor'
   AND current_user NOT IN (:'api_role', :'broker_role', :'monitor_role') AS target_ok \gset
\if :target_ok
\else
    \echo Refusing an unmatched control database
    ROLLBACK;
    \quit 3
\endif
REVOKE ALL ON DATABASE :"expected_db" FROM PUBLIC;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT CONNECT ON DATABASE :"expected_db" TO :"api_role", :"broker_role", :"monitor_role";
GRANT USAGE ON SCHEMA public TO :"api_role", :"broker_role";
GRANT SELECT ON fg_workspace, fg_grant, fg_session TO :"api_role", :"broker_role";
GRANT SELECT ON fg_invitation TO :"api_role";
GRANT UPDATE (consumed_at) ON fg_invitation TO :"api_role";
GRANT INSERT, DELETE ON fg_session TO :"api_role";
GRANT UPDATE (idle_until) ON fg_session TO :"api_role";
GRANT USAGE ON SCHEMA fg_inference TO :"broker_role", :"monitor_role";
GRANT SELECT (suspended) ON fg_inference.deployment TO :"monitor_role";
GRANT SELECT ON fg_inference.deployment, fg_inference.allowance, fg_inference.attempt TO :"broker_role";
GRANT UPDATE (suspended) ON fg_inference.deployment TO :"broker_role";
GRANT INSERT ON fg_inference.attempt, fg_inference.event, fg_inference.usage_observation TO :"broker_role";
GRANT USAGE ON SEQUENCE fg_inference.event_id_seq TO :"broker_role";
GRANT UPDATE (state, claimed_at, worker_pid, worker_host, finished_at, input_tokens, output_tokens, actual_cost) ON fg_inference.attempt TO :"broker_role";
COMMIT;
