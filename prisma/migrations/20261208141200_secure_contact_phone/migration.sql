-- Existing contacts contain test data only; discard them rather than retain
-- plaintext identifiers during the schema transition.
DELETE FROM "Contact";

-- AlterTable
ALTER TABLE "Contact"
DROP COLUMN "identifier",
ADD COLUMN "label" TEXT NOT NULL,
ADD COLUMN "phoneEncrypted" TEXT NOT NULL,
ADD COLUMN "phoneHmac" TEXT NOT NULL,
ADD COLUMN "hmacKeyVersion" TEXT NOT NULL,
ALTER COLUMN "trustLevel" SET DEFAULT 'en_validation';

-- CreateIndex
CREATE INDEX "Contact_spaceId_hmacKeyVersion_phoneHmac_idx"
ON "Contact"("spaceId", "hmacKeyVersion", "phoneHmac");
