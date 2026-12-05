-- CreateTable
CREATE TABLE "Societe" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "denomination" TEXT NOT NULL,
    "siren" TEXT NOT NULL,
    "formeJuridique" TEXT NOT NULL DEFAULT 'SCI',
    "regimeFiscal" TEXT NOT NULL DEFAULT 'IS',
    "regimeTva" TEXT NOT NULL DEFAULT 'REEL_NORMAL',
    "typeSociete" TEXT NOT NULL DEFAULT 'NUMERIQUE',
    "seuilImmobilisation" REAL NOT NULL DEFAULT 500,
    "dateOuvertureExercice" TEXT NOT NULL,
    "guideInterne" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- CreateTable
CREATE TABLE "Utilisateur" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "email" TEXT NOT NULL,
    "passwordHash" TEXT NOT NULL,
    "totpSecret" TEXT,
    "role" TEXT NOT NULL DEFAULT 'SAISIE',
    "societeId" INTEGER NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Utilisateur_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Exercice" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "annee" INTEGER NOT NULL,
    "dateOuverture" TEXT NOT NULL,
    "dateCloture" TEXT,
    "verrouille" BOOLEAN NOT NULL DEFAULT false,
    "planVersion" TEXT NOT NULL DEFAULT '2026',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Exercice_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Compte" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "exerciceId" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "classe" INTEGER NOT NULL,
    "sensUsuel" TEXT NOT NULL DEFAULT 'mixte',
    CONSTRAINT "Compte_exerciceId_fkey" FOREIGN KEY ("exerciceId") REFERENCES "Exercice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Journal" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "code" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    CONSTRAINT "Journal_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Ecriture" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "exerciceId" INTEGER NOT NULL,
    "journalId" INTEGER NOT NULL,
    "numero" TEXT NOT NULL,
    "date" TEXT NOT NULL,
    "libelle" TEXT NOT NULL,
    "origine" TEXT NOT NULL DEFAULT 'MANUELLE',
    "statut" TEXT NOT NULL DEFAULT 'BROUILLARD',
    "empreinte" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Ecriture_exerciceId_fkey" FOREIGN KEY ("exerciceId") REFERENCES "Exercice" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Ecriture_journalId_fkey" FOREIGN KEY ("journalId") REFERENCES "Journal" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "LigneEcriture" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ecritureId" INTEGER NOT NULL,
    "compteId" INTEGER NOT NULL,
    "auxiliaire" TEXT,
    "libelle" TEXT NOT NULL,
    "debit" REAL NOT NULL DEFAULT 0,
    "credit" REAL NOT NULL DEFAULT 0,
    "analytique" TEXT,
    CONSTRAINT "LigneEcriture_ecritureId_fkey" FOREIGN KEY ("ecritureId") REFERENCES "Ecriture" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "LigneEcriture_compteId_fkey" FOREIGN KEY ("compteId") REFERENCES "Compte" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Piece" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "ecritureId" INTEGER NOT NULL,
    "nom" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "empreinte" TEXT NOT NULL,
    "stockage" TEXT NOT NULL DEFAULT 'LOCAL',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "Piece_ecritureId_fkey" FOREIGN KEY ("ecritureId") REFERENCES "Ecriture" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RegleAffectation" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "nom" TEXT NOT NULL,
    "critere" TEXT NOT NULL,
    "valeur" TEXT NOT NULL,
    "compteCode" TEXT NOT NULL,
    "actif" BOOLEAN NOT NULL DEFAULT true,
    CONSTRAINT "RegleAffectation_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "CleApi" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "societeId" INTEGER NOT NULL,
    "service" TEXT NOT NULL,
    "valeurChiffree" TEXT NOT NULL,
    "dateExpiration" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "CleApi_societeId_fkey" FOREIGN KEY ("societeId") REFERENCES "Societe" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "date" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "utilisateurId" INTEGER,
    "action" TEXT NOT NULL,
    "entite" TEXT NOT NULL,
    "empreintePrecedente" TEXT,
    CONSTRAINT "AuditLog_utilisateurId_fkey" FOREIGN KEY ("utilisateurId") REFERENCES "Utilisateur" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Utilisateur_email_key" ON "Utilisateur"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Exercice_societeId_annee_key" ON "Exercice"("societeId", "annee");

-- CreateIndex
CREATE UNIQUE INDEX "Compte_exerciceId_code_key" ON "Compte"("exerciceId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Journal_societeId_code_key" ON "Journal"("societeId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "Ecriture_exerciceId_numero_key" ON "Ecriture"("exerciceId", "numero");
