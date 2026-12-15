-- AlterTable
ALTER TABLE "Puzzle" ADD COLUMN     "notes" TEXT,
ADD COLUMN     "ownerId" TEXT,
ADD COLUMN     "setName" TEXT,
ADD COLUMN     "setOrder" INTEGER,
ALTER COLUMN "lichessId" DROP NOT NULL;

-- AlterTable
ALTER TABLE "DrillSession" ADD COLUMN     "setName" TEXT;

-- CreateIndex
CREATE INDEX "Puzzle_ownerId_setName_setOrder_idx" ON "Puzzle"("ownerId", "setName", "setOrder");

-- AddForeignKey
ALTER TABLE "Puzzle" ADD CONSTRAINT "Puzzle_ownerId_fkey" FOREIGN KEY ("ownerId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;

