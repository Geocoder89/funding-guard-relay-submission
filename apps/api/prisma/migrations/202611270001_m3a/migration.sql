-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "Currency" AS ENUM ('USD');

-- CreateEnum
CREATE TYPE "ObligationStatus" AS ENUM ('OPEN', 'PAID', 'CANCELLED');

-- CreateEnum
CREATE TYPE "MilestoneStatus" AS ENUM ('PENDING', 'IN_PROGRESS', 'COMPLETED');

-- CreateEnum
CREATE TYPE "ReceiptStatus" AS ENUM ('EXPECTED', 'RECEIVED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "EvidenceStatus" AS ENUM ('PENDING_REVIEW', 'CONFIRMED', 'DISMISSED');

-- CreateEnum
CREATE TYPE "DependencyFromType" AS ENUM ('OBLIGATION', 'MILESTONE');

-- CreateEnum
CREATE TYPE "DependencyToType" AS ENUM ('MILESTONE', 'RECEIPT');

-- CreateEnum
CREATE TYPE "DependencyRelationship" AS ENUM ('COMPLETION_PREREQUISITE');

-- CreateTable
CREATE TABLE "Business" (
    "id" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "snapshotVersion" BIGINT NOT NULL,
    "asOf" DATE NOT NULL,
    "horizonEnd" DATE NOT NULL,
    "currentPolicyVersion" BIGINT NOT NULL,
    "createdAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Business_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Project" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,

    CONSTRAINT "Project_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "Account" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "projectId" TEXT,
    "currency" "Currency" NOT NULL,
    "asOf" DATE NOT NULL,
    "settledBalanceCents" BIGINT NOT NULL,
    "outgoingTransfersAllowed" BOOLEAN NOT NULL,

    CONSTRAINT "Account_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "Obligation" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "fundingAccountId" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "status" "ObligationStatus" NOT NULL,
    "currentRevisionId" TEXT NOT NULL,

    CONSTRAINT "Obligation_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "ObligationRevision" (
    "businessId" TEXT NOT NULL,
    "obligationId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "version" BIGINT NOT NULL,
    "outstandingAmountCents" BIGINT NOT NULL,
    "dueDate" DATE,
    "mandatory" BOOLEAN NOT NULL,
    "sourceReference" TEXT NOT NULL,
    "evidenceId" TEXT,
    "verifiedAt" TIMESTAMPTZ(6) NOT NULL,
    "recordedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ObligationRevision_pkey" PRIMARY KEY ("businessId","obligationId","id")
);

-- CreateTable
CREATE TABLE "Milestone" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "targetDate" DATE,
    "status" "MilestoneStatus" NOT NULL,

    CONSTRAINT "Milestone_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "ExpectedReceipt" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "destinationAccountId" TEXT NOT NULL,
    "currency" "Currency" NOT NULL,
    "amountCents" BIGINT NOT NULL,
    "expectedDate" DATE,
    "status" "ReceiptStatus" NOT NULL,

    CONSTRAINT "ExpectedReceipt_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "Dependency" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "fromNodeType" "DependencyFromType" NOT NULL,
    "toNodeType" "DependencyToType" NOT NULL,
    "relationship" "DependencyRelationship" NOT NULL,
    "fromObligationId" TEXT,
    "fromMilestoneId" TEXT,
    "toMilestoneId" TEXT,
    "toReceiptId" TEXT,

    CONSTRAINT "Dependency_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "FundingPolicy" (
    "businessId" TEXT NOT NULL,
    "version" BIGINT NOT NULL,
    "currency" "Currency" NOT NULL,
    "recordedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FundingPolicy_pkey" PRIMARY KEY ("businessId","version")
);

-- CreateTable
CREATE TABLE "AccountReserve" (
    "businessId" TEXT NOT NULL,
    "policyVersion" BIGINT NOT NULL,
    "accountId" TEXT NOT NULL,
    "hardReserveCents" BIGINT NOT NULL,
    "softReserveCents" BIGINT NOT NULL,

    CONSTRAINT "AccountReserve_pkey" PRIMARY KEY ("businessId","policyVersion","accountId")
);

-- CreateTable
CREATE TABLE "TransferPermission" (
    "businessId" TEXT NOT NULL,
    "policyVersion" BIGINT NOT NULL,
    "sourceAccountId" TEXT NOT NULL,
    "destinationAccountId" TEXT NOT NULL,
    "allowed" BOOLEAN NOT NULL,

    CONSTRAINT "TransferPermission_pkey" PRIMARY KEY ("businessId","policyVersion","sourceAccountId","destinationAccountId")
);

-- CreateTable
CREATE TABLE "Evidence" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "matchedObligationId" TEXT,
    "comparedRevisionId" TEXT,
    "status" "EvidenceStatus" NOT NULL,
    "material" BOOLEAN NOT NULL,
    "sourceType" TEXT NOT NULL,
    "sourceReference" TEXT NOT NULL,
    "originalText" TEXT NOT NULL,
    "observedAt" TIMESTAMPTZ(6) NOT NULL,
    "originalAiOutput" JSONB,
    "extractedFields" JSONB,
    "extractionMetadata" JSONB,
    "humanCorrections" JSONB,
    "reviewReason" TEXT,
    "reviewedAt" TIMESTAMPTZ(6),
    "recordedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Evidence_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "DecisionEvaluation" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "snapshotVersion" BIGINT NOT NULL,
    "policyVersion" BIGINT NOT NULL,
    "engineVersion" TEXT NOT NULL,
    "asOf" DATE NOT NULL,
    "horizonEnd" DATE NOT NULL,
    "inputs" JSONB NOT NULL,
    "results" JSONB NOT NULL,
    "recordedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionEvaluation_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateTable
CREATE TABLE "DecisionSelection" (
    "businessId" TEXT NOT NULL,
    "id" TEXT NOT NULL,
    "decisionId" TEXT NOT NULL,
    "operation" TEXT NOT NULL,
    "idempotencyKey" TEXT NOT NULL,
    "requestHash" TEXT NOT NULL,
    "planId" TEXT NOT NULL,
    "acknowledgements" JSONB NOT NULL,
    "selectedAt" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "DecisionSelection_pkey" PRIMARY KEY ("businessId","id")
);

-- CreateIndex
CREATE INDEX "Account_businessId_projectId_idx" ON "Account"("businessId", "projectId");

-- CreateIndex
CREATE INDEX "Obligation_businessId_projectId_idx" ON "Obligation"("businessId", "projectId");

-- CreateIndex
CREATE INDEX "Obligation_businessId_fundingAccountId_idx" ON "Obligation"("businessId", "fundingAccountId");

-- CreateIndex
CREATE INDEX "ObligationRevision_businessId_evidenceId_idx" ON "ObligationRevision"("businessId", "evidenceId");

-- CreateIndex
CREATE UNIQUE INDEX "ObligationRevision_businessId_id_key" ON "ObligationRevision"("businessId", "id");

-- CreateIndex
CREATE UNIQUE INDEX "ObligationRevision_businessId_obligationId_version_key" ON "ObligationRevision"("businessId", "obligationId", "version");

-- CreateIndex
CREATE INDEX "Milestone_businessId_projectId_idx" ON "Milestone"("businessId", "projectId");

-- CreateIndex
CREATE INDEX "ExpectedReceipt_businessId_projectId_idx" ON "ExpectedReceipt"("businessId", "projectId");

-- CreateIndex
CREATE INDEX "ExpectedReceipt_businessId_destinationAccountId_idx" ON "ExpectedReceipt"("businessId", "destinationAccountId");

-- CreateIndex
CREATE INDEX "Dependency_businessId_toMilestoneId_idx" ON "Dependency"("businessId", "toMilestoneId");

-- CreateIndex
CREATE INDEX "Dependency_businessId_toReceiptId_idx" ON "Dependency"("businessId", "toReceiptId");

-- CreateIndex
CREATE UNIQUE INDEX "Dependency_businessId_fromObligationId_toMilestoneId_key" ON "Dependency"("businessId", "fromObligationId", "toMilestoneId");

-- CreateIndex
CREATE UNIQUE INDEX "Dependency_businessId_fromMilestoneId_toMilestoneId_key" ON "Dependency"("businessId", "fromMilestoneId", "toMilestoneId");

-- CreateIndex
CREATE UNIQUE INDEX "Dependency_businessId_fromMilestoneId_toReceiptId_key" ON "Dependency"("businessId", "fromMilestoneId", "toReceiptId");

-- CreateIndex
CREATE INDEX "AccountReserve_businessId_accountId_idx" ON "AccountReserve"("businessId", "accountId");

-- CreateIndex
CREATE INDEX "TransferPermission_businessId_sourceAccountId_idx" ON "TransferPermission"("businessId", "sourceAccountId");

-- CreateIndex
CREATE INDEX "TransferPermission_businessId_destinationAccountId_idx" ON "TransferPermission"("businessId", "destinationAccountId");

-- CreateIndex
CREATE INDEX "Evidence_businessId_matchedObligationId_idx" ON "Evidence"("businessId", "matchedObligationId");

-- CreateIndex
CREATE INDEX "Evidence_businessId_status_material_idx" ON "Evidence"("businessId", "status", "material");

-- CreateIndex
CREATE INDEX "DecisionEvaluation_businessId_recordedAt_idx" ON "DecisionEvaluation"("businessId", "recordedAt");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionSelection_businessId_decisionId_key" ON "DecisionSelection"("businessId", "decisionId");

-- CreateIndex
CREATE UNIQUE INDEX "DecisionSelection_businessId_operation_idempotencyKey_key" ON "DecisionSelection"("businessId", "operation", "idempotencyKey");

-- AddForeignKey
ALTER TABLE "Business" ADD CONSTRAINT "Business_id_currentPolicyVersion_fkey" FOREIGN KEY ("id", "currentPolicyVersion") REFERENCES "FundingPolicy"("businessId", "version") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Project" ADD CONSTRAINT "Project_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Account" ADD CONSTRAINT "Account_businessId_projectId_fkey" FOREIGN KEY ("businessId", "projectId") REFERENCES "Project"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Obligation" ADD CONSTRAINT "Obligation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Obligation" ADD CONSTRAINT "Obligation_businessId_projectId_fkey" FOREIGN KEY ("businessId", "projectId") REFERENCES "Project"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Obligation" ADD CONSTRAINT "Obligation_businessId_fundingAccountId_fkey" FOREIGN KEY ("businessId", "fundingAccountId") REFERENCES "Account"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Obligation" ADD CONSTRAINT "Obligation_businessId_id_currentRevisionId_fkey" FOREIGN KEY ("businessId", "id", "currentRevisionId") REFERENCES "ObligationRevision"("businessId", "obligationId", "id") ON DELETE NO ACTION ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ObligationRevision" ADD CONSTRAINT "ObligationRevision_businessId_obligationId_fkey" FOREIGN KEY ("businessId", "obligationId") REFERENCES "Obligation"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ObligationRevision" ADD CONSTRAINT "ObligationRevision_businessId_evidenceId_fkey" FOREIGN KEY ("businessId", "evidenceId") REFERENCES "Evidence"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_businessId_projectId_fkey" FOREIGN KEY ("businessId", "projectId") REFERENCES "Project"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ExpectedReceipt" ADD CONSTRAINT "ExpectedReceipt_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ExpectedReceipt" ADD CONSTRAINT "ExpectedReceipt_businessId_projectId_fkey" FOREIGN KEY ("businessId", "projectId") REFERENCES "Project"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "ExpectedReceipt" ADD CONSTRAINT "ExpectedReceipt_businessId_destinationAccountId_fkey" FOREIGN KEY ("businessId", "destinationAccountId") REFERENCES "Account"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Dependency" ADD CONSTRAINT "Dependency_businessId_fromObligationId_fkey" FOREIGN KEY ("businessId", "fromObligationId") REFERENCES "Obligation"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Dependency" ADD CONSTRAINT "Dependency_businessId_fromMilestoneId_fkey" FOREIGN KEY ("businessId", "fromMilestoneId") REFERENCES "Milestone"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Dependency" ADD CONSTRAINT "Dependency_businessId_toMilestoneId_fkey" FOREIGN KEY ("businessId", "toMilestoneId") REFERENCES "Milestone"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Dependency" ADD CONSTRAINT "Dependency_businessId_toReceiptId_fkey" FOREIGN KEY ("businessId", "toReceiptId") REFERENCES "ExpectedReceipt"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "FundingPolicy" ADD CONSTRAINT "FundingPolicy_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AccountReserve" ADD CONSTRAINT "AccountReserve_businessId_policyVersion_fkey" FOREIGN KEY ("businessId", "policyVersion") REFERENCES "FundingPolicy"("businessId", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "AccountReserve" ADD CONSTRAINT "AccountReserve_businessId_accountId_fkey" FOREIGN KEY ("businessId", "accountId") REFERENCES "Account"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "TransferPermission" ADD CONSTRAINT "TransferPermission_businessId_policyVersion_fkey" FOREIGN KEY ("businessId", "policyVersion") REFERENCES "FundingPolicy"("businessId", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "TransferPermission" ADD CONSTRAINT "TransferPermission_businessId_sourceAccountId_fkey" FOREIGN KEY ("businessId", "sourceAccountId") REFERENCES "Account"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "TransferPermission" ADD CONSTRAINT "TransferPermission_businessId_destinationAccountId_fkey" FOREIGN KEY ("businessId", "destinationAccountId") REFERENCES "Account"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_businessId_matchedObligationId_fkey" FOREIGN KEY ("businessId", "matchedObligationId") REFERENCES "Obligation"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_businessId_matchedObligationId_comparedRevisionId_fkey" FOREIGN KEY ("businessId", "matchedObligationId", "comparedRevisionId") REFERENCES "ObligationRevision"("businessId", "obligationId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "DecisionEvaluation" ADD CONSTRAINT "DecisionEvaluation_businessId_fkey" FOREIGN KEY ("businessId") REFERENCES "Business"("id") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "DecisionEvaluation" ADD CONSTRAINT "DecisionEvaluation_businessId_policyVersion_fkey" FOREIGN KEY ("businessId", "policyVersion") REFERENCES "FundingPolicy"("businessId", "version") ON DELETE RESTRICT ON UPDATE NO ACTION;

-- AddForeignKey
ALTER TABLE "DecisionSelection" ADD CONSTRAINT "DecisionSelection_businessId_decisionId_fkey" FOREIGN KEY ("businessId", "decisionId") REFERENCES "DecisionEvaluation"("businessId", "id") ON DELETE RESTRICT ON UPDATE NO ACTION;


-- These PostgreSQL invariants are intentionally maintained in SQL migrations.
-- Cyclic creation requires a transaction; a committed obligation always has a current revision.
ALTER TABLE "Business" ALTER CONSTRAINT "Business_id_currentPolicyVersion_fkey" DEFERRABLE INITIALLY DEFERRED;
ALTER TABLE "Obligation" ALTER CONSTRAINT "Obligation_businessId_id_currentRevisionId_fkey" DEFERRABLE INITIALLY DEFERRED;

ALTER TABLE "Business" ADD CONSTRAINT "Business_versions_dates_check" CHECK (
  "snapshotVersion" > 0 AND "currentPolicyVersion" > 0 AND "horizonEnd" = "asOf" + 29
  AND "asOf" BETWEEN DATE '0001-01-01' AND DATE '9999-12-02');
ALTER TABLE "Account" ADD CONSTRAINT "Account_balance_date_check" CHECK (
  "settledBalanceCents" >= 0 AND "asOf" BETWEEN DATE '0001-01-01' AND DATE '9999-12-31');
ALTER TABLE "ObligationRevision" ADD CONSTRAINT "Revision_values_check" CHECK (
  "version" > 0 AND "outstandingAmountCents" >= 0 AND
  ("dueDate" IS NULL OR "dueDate" BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'));
ALTER TABLE "ExpectedReceipt" ADD CONSTRAINT "Receipt_values_check" CHECK (
  "amountCents" >= 0 AND ("expectedDate" IS NULL OR "expectedDate" BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'));
ALTER TABLE "Milestone" ADD CONSTRAINT "Milestone_values_check" CHECK (
  length(btrim("name")) BETWEEN 1 AND 200 AND
  ("targetDate" IS NULL OR "targetDate" BETWEEN DATE '0001-01-01' AND DATE '9999-12-31'));
ALTER TABLE "FundingPolicy" ADD CONSTRAINT "Policy_version_check" CHECK ("version" > 0);
ALTER TABLE "AccountReserve" ADD CONSTRAINT "Reserve_values_check" CHECK ("hardReserveCents" >= 0 AND "softReserveCents" >= 0);
ALTER TABLE "TransferPermission" ADD CONSTRAINT "Permission_distinct_check" CHECK ("sourceAccountId" <> "destinationAccountId");
ALTER TABLE "Dependency" ADD CONSTRAINT "Dependency_shape_check" CHECK (
  (("fromNodeType" = 'OBLIGATION' AND "fromObligationId" IS NOT NULL AND "fromMilestoneId" IS NULL)
   OR ("fromNodeType" = 'MILESTONE' AND "fromMilestoneId" IS NOT NULL AND "fromObligationId" IS NULL))
  AND (("toNodeType" = 'MILESTONE' AND "toMilestoneId" IS NOT NULL AND "toReceiptId" IS NULL)
   OR ("toNodeType" = 'RECEIPT' AND "toReceiptId" IS NOT NULL AND "toMilestoneId" IS NULL))
  AND NOT ("fromNodeType" = 'OBLIGATION' AND "toNodeType" = 'RECEIPT')
  AND ("fromMilestoneId" IS NULL OR "toMilestoneId" IS NULL OR "fromMilestoneId" <> "toMilestoneId")
);
ALTER TABLE "Evidence" ADD CONSTRAINT "Evidence_compared_revision_check" CHECK (
  "comparedRevisionId" IS NULL OR "matchedObligationId" IS NOT NULL);
ALTER TABLE "DecisionEvaluation" ADD CONSTRAINT "Decision_values_check" CHECK (
  "snapshotVersion" > 0 AND "policyVersion" > 0 AND "horizonEnd" = "asOf" + 29
  AND "asOf" BETWEEN DATE '0001-01-01' AND DATE '9999-12-02'
  AND jsonb_typeof("inputs") = 'object' AND jsonb_typeof("results") = 'object');
ALTER TABLE "DecisionSelection" ADD CONSTRAINT "Selection_values_check" CHECK (
  "operation" = 'SELECT_DECISION' AND length("idempotencyKey") BETWEEN 1 AND 200
  AND length("requestHash") > 0 AND length("planId") > 0
  AND jsonb_typeof("acknowledgements") = 'object');

CREATE FUNCTION reject_history_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Immutable history cannot be changed' USING ERRCODE = '55000';
END;
$$;
CREATE TRIGGER immutable_revision BEFORE UPDATE OR DELETE ON "ObligationRevision" FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE TRIGGER immutable_policy BEFORE UPDATE OR DELETE ON "FundingPolicy" FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE TRIGGER immutable_reserve BEFORE UPDATE OR DELETE ON "AccountReserve" FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE TRIGGER immutable_permission BEFORE UPDATE OR DELETE ON "TransferPermission" FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE TRIGGER immutable_evaluation BEFORE UPDATE OR DELETE ON "DecisionEvaluation" FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();
CREATE TRIGGER immutable_selection BEFORE UPDATE OR DELETE ON "DecisionSelection" FOR EACH ROW EXECUTE FUNCTION reject_history_mutation();

CREATE FUNCTION preserve_evidence_originals() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Evidence must be preserved' USING ERRCODE = '55000';
  END IF;
  IF ROW(NEW."businessId", NEW.id, NEW."sourceType", NEW."sourceReference", NEW."originalText", NEW."observedAt", NEW."recordedAt")
    IS DISTINCT FROM ROW(OLD."businessId", OLD.id, OLD."sourceType", OLD."sourceReference", OLD."originalText", OLD."observedAt", OLD."recordedAt")
    OR (OLD."originalAiOutput" IS NOT NULL AND NEW."originalAiOutput" IS DISTINCT FROM OLD."originalAiOutput")
    OR (OLD."extractedFields" IS NOT NULL AND NEW."extractedFields" IS DISTINCT FROM OLD."extractedFields")
    OR (OLD."extractionMetadata" IS NOT NULL AND NEW."extractionMetadata" IS DISTINCT FROM OLD."extractionMetadata")
    OR (OLD."humanCorrections" IS NOT NULL AND NEW."humanCorrections" IS DISTINCT FROM OLD."humanCorrections")
    OR (OLD."reviewedAt" IS NOT NULL AND ROW(NEW."reviewReason", NEW."reviewedAt", NEW.status, NEW."matchedObligationId", NEW."comparedRevisionId")
      IS DISTINCT FROM ROW(OLD."reviewReason", OLD."reviewedAt", OLD.status, OLD."matchedObligationId", OLD."comparedRevisionId")) THEN
    RAISE EXCEPTION 'Original evidence and recorded review cannot be overwritten' USING ERRCODE = '55000';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER preserve_evidence BEFORE UPDATE OR DELETE ON "Evidence" FOR EACH ROW EXECUTE FUNCTION preserve_evidence_originals();
