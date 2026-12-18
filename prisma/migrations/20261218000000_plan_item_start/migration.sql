-- Plan item Start button: optional link and puzzle/position target.
ALTER TABLE "PlanItem" ADD COLUMN "link" TEXT;
ALTER TABLE "PlanItem" ADD COLUMN "targetCount" INTEGER;
