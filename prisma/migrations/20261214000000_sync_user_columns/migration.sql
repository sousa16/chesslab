-- These User changes reached the schema (and production, via
-- `prisma db push`) without a migration, so a database built from
-- migrations alone drifted from schema.prisma. Idempotent: a no-op where
-- they already exist.

-- AlterTable
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "dailyReminder" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN IF NOT EXISTS "image" TEXT,
ALTER COLUMN "email" SET NOT NULL;
