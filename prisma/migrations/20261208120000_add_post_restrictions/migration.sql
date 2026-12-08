-- AlterTable
ALTER TABLE "GlobalSettings" ADD COLUMN     "blockedIpRanges" TEXT NOT NULL DEFAULT '';

-- AlterTable
ALTER TABLE "Board" ADD COLUMN     "blockIpRanges" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "verifiedOnly" BOOLEAN NOT NULL DEFAULT false;
