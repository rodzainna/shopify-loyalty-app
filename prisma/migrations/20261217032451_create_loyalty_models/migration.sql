-- CreateTable
CREATE TABLE "Campaign" (
    "id" TEXT NOT NULL,
    "shop" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "measure" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "endDate" TEXT NOT NULL,
    "stackRewards" BOOLEAN NOT NULL,
    "shareProgress" BOOLEAN NOT NULL,
    "revision" INTEGER NOT NULL DEFAULT 1,
    "archivedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Campaign_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Level" (
    "campaignId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "threshold" BIGINT NOT NULL,
    "reward" JSONB NOT NULL,

    CONSTRAINT "Level_pkey" PRIMARY KEY ("campaignId","position")
);

-- CreateTable
CREATE TABLE "ShopSettings" (
    "shop" TEXT NOT NULL,
    "percentStacking" TEXT NOT NULL DEFAULT 'add_up',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ShopSettings_pkey" PRIMARY KEY ("shop")
);

-- CreateTable
CREATE TABLE "OrderContribution" (
    "shop" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "customerId" TEXT,
    "processedAt" TIMESTAMP(3) NOT NULL,
    "paidAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "spendMinor" BIGINT NOT NULL,
    "items" INTEGER NOT NULL,
    "sourceUpdatedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "OrderContribution_pkey" PRIMARY KEY ("shop","orderId")
);

-- CreateTable
CREATE TABLE "Refund" (
    "shop" TEXT NOT NULL,
    "refundId" TEXT NOT NULL,
    "orderId" TEXT NOT NULL,
    "spendMinor" BIGINT NOT NULL,
    "items" INTEGER NOT NULL,
    "processedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Refund_pkey" PRIMARY KEY ("shop","refundId")
);

-- CreateTable
CREATE TABLE "SyncTask" (
    "shop" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "version" INTEGER NOT NULL DEFAULT 1,
    "runAfter" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "lastError" TEXT,
    "lockedUntil" TIMESTAMP(3),
    "lockedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "SyncTask_pkey" PRIMARY KEY ("shop","customerId")
);

-- CreateIndex
CREATE INDEX "Campaign_shop_archivedAt_idx" ON "Campaign"("shop", "archivedAt");

-- CreateIndex
CREATE INDEX "OrderContribution_shop_customerId_idx" ON "OrderContribution"("shop", "customerId");

-- CreateIndex
CREATE INDEX "Refund_shop_orderId_idx" ON "Refund"("shop", "orderId");

-- CreateIndex
CREATE INDEX "SyncTask_runAfter_idx" ON "SyncTask"("runAfter");

-- AddForeignKey
ALTER TABLE "Level" ADD CONSTRAINT "Level_campaignId_fkey" FOREIGN KEY ("campaignId") REFERENCES "Campaign"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Checks Prisma cannot express. The app validates first; these catch the common
-- mistakes (a refund with the wrong sign, a mistyped measure, a wrong date format).
-- They do not replace the app's validation, which also checks a date is a real day. The
-- lists of measures and stacking modes and the two number limits repeat shared/loyalty;
-- shared/loyalty/database.test.ts fails if they drift apart.
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_revision_check" CHECK ("revision" >= 1);
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_measure_check" CHECK ("measure" IN ('spend', 'orders', 'items', 'cart_items'));
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_dates_check" CHECK ("startDate" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' AND "endDate" ~ '^[0-9]{4}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$');
ALTER TABLE "Campaign" ADD CONSTRAINT "Campaign_window_check" CHECK ("endDate" >= "startDate");
ALTER TABLE "Level" ADD CONSTRAINT "Level_position_check" CHECK ("position" >= 0);
ALTER TABLE "Level" ADD CONSTRAINT "Level_threshold_check" CHECK ("threshold" >= 1 AND "threshold" <= 1000000000000);
ALTER TABLE "Level" ADD CONSTRAINT "Level_reward_check" CHECK (jsonb_typeof("reward") = 'object');
ALTER TABLE "OrderContribution" ADD CONSTRAINT "OrderContribution_amounts_check" CHECK ("spendMinor" >= 0 AND "spendMinor" <= 9007199254740991 AND "items" >= 0);
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_amounts_check" CHECK ("spendMinor" >= 0 AND "spendMinor" <= 9007199254740991 AND "items" >= 0);
ALTER TABLE "SyncTask" ADD CONSTRAINT "SyncTask_counts_check" CHECK ("version" >= 1 AND "attempts" >= 0);
ALTER TABLE "SyncTask" ADD CONSTRAINT "SyncTask_lock_check" CHECK (("lockedUntil" IS NULL) = ("lockedBy" IS NULL));
ALTER TABLE "ShopSettings" ADD CONSTRAINT "ShopSettings_percentStacking_check" CHECK ("percentStacking" IN ('add_up', 'multiply'));
