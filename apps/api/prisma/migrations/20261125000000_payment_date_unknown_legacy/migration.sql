-- paymentDate was introduced with DEFAULT CURRENT_TIMESTAMP, which assigned a
-- migration-time value to rows that existed before the column. That value is
-- not a trustworthy receipt date. Keep it unknown rather than infer from
-- reportedAt or confirmedAt; reportedAt is used only to identify the old cohort.
ALTER TABLE "Payment"
  ALTER COLUMN "paymentDate" DROP NOT NULL,
  ALTER COLUMN "paymentDate" DROP DEFAULT;

UPDATE "Payment" AS p
SET "paymentDate" = NULL
FROM "_prisma_migrations" AS m
WHERE m."migration_name" = '20261119000000_treasury_payments'
  AND m."finished_at" IS NOT NULL
  AND m."rolled_back_at" IS NULL
  AND p."reportedAt" < m."started_at";
