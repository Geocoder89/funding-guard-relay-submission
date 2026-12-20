-- Run explicitly as the owner of a newly migrated dedicated workspace database.
-- Pass expected_db, runtime_role, workspace_id and generation as psql variables.
\set ON_ERROR_STOP on
BEGIN;
SELECT current_database() = :'expected_db'
   AND current_database() ~ '^fg_[a-z0-9_]+_workspace$'
   AND :'runtime_role' = current_database() || '_runtime'
   AND current_user <> :'runtime_role' AS target_ok \gset
\if :target_ok
\else
    \echo Refusing an unmatched workspace database
    ROLLBACK;
    \quit 3
\endif
REVOKE ALL ON DATABASE :"expected_db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"expected_db" TO :"runtime_role";
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public, fg_workspace_binding TO :"runtime_role";
INSERT INTO fg_workspace_binding.identity(workspace_id, generation) VALUES (:'workspace_id', :'generation');
GRANT SELECT ON fg_workspace_binding.identity TO :"runtime_role";
GRANT SELECT ON ALL TABLES IN SCHEMA public TO :"runtime_role";
GRANT INSERT ON "DecisionEvaluation", "DecisionSelection", "Evidence", "ObligationRevision" TO :"runtime_role";
GRANT UPDATE ("snapshotVersion") ON "Business" TO :"runtime_role";
GRANT UPDATE ("currentRevisionId") ON "Obligation" TO :"runtime_role";
GRANT UPDATE ("status", "humanCorrections", "reviewReason", "reviewedAt", "comparedRevisionId", "matchedObligationId") ON "Evidence" TO :"runtime_role";
COMMIT;
