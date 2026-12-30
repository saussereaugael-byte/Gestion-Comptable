-- AlterTable
ALTER TABLE "Exercice" ADD COLUMN "etatCloture" TEXT;

-- AlterTable
ALTER TABLE "LigneEcriture" ADD COLUMN "dateLettrage" TEXT;
ALTER TABLE "LigneEcriture" ADD COLUMN "lettrage" TEXT;

-- CreateTable
CREATE TABLE "TrancheIS" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "anneeApplication" INTEGER NOT NULL,
    "ordre" INTEGER NOT NULL,
    "seuilCaHtMax" REAL,
    "taux" REAL NOT NULL,
    "plafondBenefice" REAL
);

-- CreateTable
CREATE TABLE "ModeleOD" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "nom" TEXT NOT NULL,
    "frequence" TEXT NOT NULL DEFAULT 'MENSUELLE',
    "prochaineDate" TEXT NOT NULL,
    "journalCode" TEXT NOT NULL DEFAULT 'OD',
    "lignes" TEXT NOT NULL,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "ProfilRegularisation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "nom" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "lignes" TEXT NOT NULL,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "FluxBancaire" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "compteIban" TEXT NOT NULL DEFAULT 'FR76-****',
    "date" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "montant" REAL NOT NULL,
    "devise" TEXT NOT NULL DEFAULT 'EUR',
    "reference" TEXT,
    "pieceNom" TEXT,
    "statut" TEXT NOT NULL DEFAULT 'A_AFFECTER',
    "ecritureId" INTEGER,
    "suggestion" TEXT,
    "tiers" TEXT,
    "lienInterneId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FluxBancaire_ecritureId_fkey" FOREIGN KEY ("ecritureId") REFERENCES "Ecriture" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ConnexionBanque" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "banque" TEXT NOT NULL,
    "compteIban" TEXT NOT NULL,
    "consentementDu" TEXT NOT NULL,
    "consentementExpireLe" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'ACTIF',
    "dernierRafraichissement" TEXT,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Facture" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "exerciceId" INTEGER,
    "numero" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'FACTURE',
    "clientNom" TEXT NOT NULL,
    "clientSiren" TEXT,
    "date" TEXT NOT NULL,
    "echeance" TEXT,
    "statut" TEXT NOT NULL DEFAULT 'BROUILLON',
    "mentionTva" TEXT,
    "totalHt" REAL NOT NULL DEFAULT 0,
    "totalTva" REAL NOT NULL DEFAULT 0,
    "totalTtc" REAL NOT NULL DEFAULT 0,
    "contenu" TEXT,
    "envoi" TEXT,
    "ecritureId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Facture_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LigneFacture" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "factureId" INTEGER NOT NULL,
    "libelle" TEXT NOT NULL,
    "quantite" REAL NOT NULL DEFAULT 1,
    "prixUnitaire" REAL NOT NULL,
    "tauxTva" REAL NOT NULL DEFAULT 20,
    "compteVente" TEXT,
    CONSTRAINT "LigneFacture_factureId_fkey" FOREIGN KEY ("factureId") REFERENCES "Facture" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "DeclarationTva" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "exerciceId" INTEGER NOT NULL,
    "periode" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'BROUILLON',
    "caHt" REAL NOT NULL DEFAULT 0,
    "tvaCollectee" REAL NOT NULL DEFAULT 0,
    "tvaDeductible" REAL NOT NULL DEFAULT 0,
    "tvaDue" REAL NOT NULL DEFAULT 0,
    "creditTva" REAL NOT NULL DEFAULT 0,
    "acompte" REAL NOT NULL DEFAULT 0,
    "solde" REAL NOT NULL DEFAULT 0,
    "detail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "DeclarationTva_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "DeclarationTva_exerciceId_fkey" FOREIGN KEY ("exerciceId") REFERENCES "Exercice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LotTransmission" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "nom" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'A_TRANSMETTRE',
    "ecritureIds" TEXT NOT NULL DEFAULT '[]',
    "pieceIds" TEXT NOT NULL DEFAULT '[]',
    "createdBy" INTEGER,
    "envoyeLe" TEXT,
    "accuse" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LotTransmission_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "JetonReinitialisation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "utilisateurId" INTEGER NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expireLe" DATETIME NOT NULL,
    "usedAt" DATETIME,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "LiasseEdi" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "exerciceId" INTEGER NOT NULL,
    "type" TEXT NOT NULL,
    "statut" TEXT NOT NULL DEFAULT 'BROUILLON',
    "contenu" TEXT,
    "controles" TEXT,
    "accuse" TEXT,
    "envoyeLe" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "LiasseEdi_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LiasseEdi_exerciceId_fkey" FOREIGN KEY ("exerciceId") REFERENCES "Exercice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "_PieceEcritures" (
    "A" INTEGER NOT NULL,
    "B" INTEGER NOT NULL,
    CONSTRAINT "_PieceEcritures_A_fkey" FOREIGN KEY ("A") REFERENCES "Ecriture" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "_PieceEcritures_B_fkey" FOREIGN KEY ("B") REFERENCES "Piece" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Ecriture" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "exerciceId" INTEGER NOT NULL,
    "journalId" INTEGER NOT NULL,
    "numero" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "origine" TEXT NOT NULL DEFAULT 'MANUELLE',
    "statut" TEXT NOT NULL DEFAULT 'BROUILLARD',
    "statutJustification" TEXT NOT NULL DEFAULT 'NON_JUSTIFIEE',
    "exonerationJustificatif" BOOLEAN NOT NULL DEFAULT false,
    "empreinte" TEXT,
    "createdBy" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Ecriture_exerciceId_fkey" FOREIGN KEY ("exerciceId") REFERENCES "Exercice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Ecriture_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "Journal" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Ecriture_createdBy_fkey" FOREIGN KEY ("createdBy") REFERENCES "Utilisateur" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Ecriture" ("createdAt", "date", "empreinte", "exerciceId", "id", "journalId", "libelle", "numero", "origine", "statut") SELECT "createdAt", "date", "empreinte", "exerciceId", "id", "journalId", "libelle", "numero", "origine", "statut" FROM "Ecriture";
DROP TABLE "Ecriture";
ALTER TABLE "new_Ecriture" RENAME TO "Ecriture";
CREATE UNIQUE INDEX "Ecriture_exerciceId_numero_key" ON "Ecriture"("exerciceId", "numero");
CREATE TABLE "new_Piece" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ecritureId" INTEGER,
    "fluxId" INTEGER,
    "societeId" INTEGER NOT NULL,
    "nom" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "empreinte" TEXT NOT NULL,
    "stockage" TEXT NOT NULL DEFAULT 'LOCAL',
    "chemin" TEXT,
    "texteExtrait" TEXT,
    "categorie" TEXT,
    "datePiece" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Piece_ecritureId_fkey" FOREIGN KEY ("ecritureId") REFERENCES "Ecriture" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "Piece_fluxId_fkey" FOREIGN KEY ("fluxId") REFERENCES "FluxBancaire" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Piece" ("createdAt", "ecritureId", "empreinte", "id", "nom", "stockage", "type") SELECT "createdAt", "ecritureId", "empreinte", "id", "nom", "stockage", "type" FROM "Piece";
DROP TABLE "Piece";
ALTER TABLE "new_Piece" RENAME TO "Piece";
CREATE INDEX "Piece_societeId_idx" ON "Piece"("societeId");
CREATE TABLE "new_Societe" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "denomination" TEXT NOT NULL,
    "siren" TEXT NOT NULL,
    "adresse" TEXT,
    "formeJuridique" TEXT NOT NULL DEFAULT 'SCI',
    "regimeFiscal" TEXT NOT NULL DEFAULT 'IS',
    "regimeTva" TEXT NOT NULL DEFAULT 'REEL_NORMAL',
    "typeSociete" TEXT NOT NULL DEFAULT 'NUMERIQUE',
    "seuilImmobilisation" REAL NOT NULL DEFAULT 500,
    "dateOuvertureExercice" TEXT NOT NULL,
    "guideInterne" TEXT,
    "tvaDateEffet" TEXT,
    "dureeConservationAn" INTEGER NOT NULL DEFAULT 10,
    "controleClotureJustificatifs" TEXT NOT NULL DEFAULT 'ALERTE',
    "cleIaBloquante" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
INSERT INTO "new_Societe" ("adresse", "createdAt", "dateOuvertureExercice", "denomination", "formeJuridique", "guideInterne", "id", "regimeFiscal", "regimeTva", "seuilImmobilisation", "siren", "typeSociete") SELECT "adresse", "createdAt", "dateOuvertureExercice", "denomination", "formeJuridique", "guideInterne", "id", "regimeFiscal", "regimeTva", "seuilImmobilisation", "siren", "typeSociete" FROM "Societe";
DROP TABLE "Societe";
ALTER TABLE "new_Societe" RENAME TO "Societe";
CREATE TABLE "new_Utilisateur" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "totpSecret" TEXT,
    "role" TEXT NOT NULL DEFAULT 'SAISIE',
    "statut" TEXT NOT NULL DEFAULT 'ACTIF',
    "societeId" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Utilisateur_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Utilisateur" ("createdAt", "email", "id", "passwordHash", "role", "societeId", "totpSecret") SELECT "createdAt", "email", "id", "passwordHash", "role", "societeId", "totpSecret" FROM "Utilisateur";
DROP TABLE "Utilisateur";
ALTER TABLE "new_Utilisateur" RENAME TO "Utilisateur";
CREATE UNIQUE INDEX "Utilisateur_email_key" ON "Utilisateur"("email");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "TrancheIS_anneeApplication_idx" ON "TrancheIS"("anneeApplication");

-- CreateIndex
CREATE UNIQUE INDEX "TrancheIS_anneeApplication_ordre_key" ON "TrancheIS"("anneeApplication", "ordre");

-- CreateIndex
CREATE UNIQUE INDEX "ProfilRegularisation_societeId_nom_key" ON "ProfilRegularisation"("societeId", "nom");

-- CreateIndex
CREATE UNIQUE INDEX "Facture_societeId_numero_key" ON "Facture"("societeId", "numero");

-- CreateIndex
CREATE UNIQUE INDEX "DeclarationTva_exerciceId_periode_key" ON "DeclarationTva"("exerciceId", "periode");

-- CreateIndex
CREATE UNIQUE INDEX "LiasseEdi_exerciceId_type_key" ON "LiasseEdi"("exerciceId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "_PieceEcritures_AB_unique" ON "_PieceEcritures"("A", "B");

-- CreateIndex
CREATE INDEX "_PieceEcritures_B_index" ON "_PieceEcritures"("B");

-- CreateIndex
CREATE UNIQUE INDEX "CleApi_societeId_service_key" ON "CleApi"("societeId", "service");

