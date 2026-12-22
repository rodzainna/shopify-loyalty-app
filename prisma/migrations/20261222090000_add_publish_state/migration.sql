-- The id of the "Loyalty rewards" discount in Shopify, null until the first publish, and
-- the two counts that tell whether the discount is up to date (see schema.prisma)
ALTER TABLE "ShopSettings" ADD COLUMN "discountId" TEXT;
ALTER TABLE "ShopSettings" ADD COLUMN "changeSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ShopSettings" ADD COLUMN "publishedSeq" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ShopSettings" ADD CONSTRAINT "ShopSettings_seq_check" CHECK ("publishedSeq" >= 0 AND "publishedSeq" <= "changeSeq");

-- A shop that already has campaigns has changes checkout never heard of: count one, so
-- the app shows them as unpublished. Shops that never touched the settings have no row.
INSERT INTO "ShopSettings" ("shop", "changeSeq")
SELECT DISTINCT "shop", 1 FROM "Campaign" WHERE "archivedAt" IS NULL
ON CONFLICT ("shop") DO UPDATE SET "changeSeq" = 1;
