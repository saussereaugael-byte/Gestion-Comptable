-- P1 incrément 1 lot 1 (STD §9.6, SFD v1.22 BAN-19…22, MCD/MLD/MPD) :
-- intégrateur bancaire universel — colonnes nullables sur ConnexionBanque
-- (referenceExterne : id du compte chez l'intégrateur, requis pour synchroniser RG10 ;
-- sessionIntegrateur : session de consentement SCA en cours, BAN-22) + index.
-- Additif pur : aucune reconstruction de table, données existantes préservées.

-- AlterTable
ALTER TABLE "ConnexionBanque" ADD COLUMN "referenceExterne" TEXT;
ALTER TABLE "ConnexionBanque" ADD COLUMN "sessionIntegrateur" TEXT;

-- CreateIndex
CREATE INDEX "ConnexionBanque_referenceExterne_idx" ON "ConnexionBanque"("referenceExterne");
