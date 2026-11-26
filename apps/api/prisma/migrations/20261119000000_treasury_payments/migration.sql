ALTER TYPE "PaymentRequestStatus" ADD VALUE IF NOT EXISTS 'PARTIALLY_PAID';
ALTER TYPE "PaymentRequestStatus" ADD VALUE IF NOT EXISTS 'PAID';
ALTER TYPE "PaymentRequestStatus" ADD VALUE IF NOT EXISTS 'CANCELLED';

CREATE TABLE "TreasuryAccount" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT,
    "description" TEXT,
    "currency" TEXT NOT NULL DEFAULT 'EGP',
    "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TreasuryAccount_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "TreasuryAccount_name_currency_key" ON "TreasuryAccount"("name", "currency");
CREATE UNIQUE INDEX "TreasuryAccount_code_key" ON "TreasuryAccount"("code");
CREATE INDEX "TreasuryAccount_currency_isActive_idx" ON "TreasuryAccount"("currency", "isActive");
ALTER TABLE "TreasuryAccount" ADD CONSTRAINT "TreasuryAccount_createdById_fkey"
    FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "PaymentRequest"
    ADD COLUMN "purpose" TEXT NOT NULL DEFAULT 'Contract payment',
    ADD COLUMN "method" TEXT,
    ADD COLUMN "notes" TEXT,
    ADD COLUMN "requestedById" TEXT,
    ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "PaymentRequest" ADD CONSTRAINT "PaymentRequest_requestedById_fkey"
    FOREIGN KEY ("requestedById") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "Payment"
    ADD COLUMN "paymentDate" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    ADD COLUMN "treasuryAccountId" TEXT,
    ADD COLUMN "transactionReference" TEXT,
    ADD COLUMN "notes" TEXT;

CREATE UNIQUE INDEX "Payment_treasuryAccountId_transactionReference_key" ON "Payment"("treasuryAccountId", "transactionReference");
CREATE INDEX "Payment_paymentDate_idx" ON "Payment"("paymentDate");
CREATE INDEX "Payment_treasuryAccountId_idx" ON "Payment"("treasuryAccountId");

ALTER TABLE "Payment" ADD CONSTRAINT "Payment_treasuryAccountId_fkey"
    FOREIGN KEY ("treasuryAccountId") REFERENCES "TreasuryAccount"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentProof"
    ADD COLUMN "mimeType" TEXT,
    ADD COLUMN "originalName" TEXT,
    ADD COLUMN "size" INTEGER;
ALTER TABLE "PaymentRequest" ADD COLUMN "rejectionReason" TEXT;

-- Granular Treasury permissions are assignable through the existing role editor.
INSERT INTO "Permission" ("id", "key", "description") VALUES
  (md5(random()::text || clock_timestamp()::text), 'treasury.accounts.view', 'View Treasury accounts and balances'),
  (md5(random()::text || clock_timestamp()::text), 'treasury.accounts.create', 'Create Treasury accounts'),
  (md5(random()::text || clock_timestamp()::text), 'treasury.accounts.manage', 'Activate or deactivate Treasury accounts'),
  (md5(random()::text || clock_timestamp()::text), 'treasury.requests.view', 'View authorized payment requests'),
  (md5(random()::text || clock_timestamp()::text), 'treasury.requests.review', 'Review and reject payment requests'),
  (md5(random()::text || clock_timestamp()::text), 'treasury.receipts.create', 'Confirm received customer payments'),
  (md5(random()::text || clock_timestamp()::text), 'treasury.transactions.view', 'View confirmed incoming transactions'),
  (md5(random()::text || clock_timestamp()::text), 'treasury.reports.view', 'View Treasury financial summaries')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id" FROM "Role" r JOIN "Permission" p ON p."key" IN (
  'treasury.accounts.view', 'treasury.requests.view', 'treasury.requests.review',
  'treasury.receipts.create', 'treasury.transactions.view', 'treasury.reports.view'
) WHERE r."name" = 'Treasury Employee'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT r."id", p."id" FROM "Role" r JOIN "Permission" p ON p."key" IN (
  'treasury.accounts.view', 'treasury.transactions.view', 'treasury.reports.view'
) WHERE r."name" = 'Accountant'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
