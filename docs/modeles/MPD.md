# MPD — Modèle Physique de Données

Niveau SGBD. **Source de vérité** : `prisma/schema.prisma` (les migrations dans `prisma/migrations/` sont régénérées par `prisma migrate dev`).

- **MVP local** : SQLite (`provider = "sqlite"`, `DATABASE_URL=file:./dev.db`).
- **Production cible** : PostgreSQL 16 (changer uniquement le `provider` du `datasource`).

## Correspondance types Prisma → SQLite → PostgreSQL

| Prisma | SQLite (MVP) | PostgreSQL (cible) |
| --- | --- | --- |
| `Int` | `INTEGER` | `INTEGER` |
| `Float` | `REAL` | `DOUBLE PRECISION` |
| `String` | `TEXT` | `TEXT` |
| `Boolean` | `BOOLEAN` | `BOOLEAN` |
| `DateTime` | `DATETIME` | `TIMESTAMP(3)` |

Dates métier (`Ecriture.date`, `Exercice.dateOuverture`…) : `TEXT` au format `JJ/MM/AAAA` (convention applicative, identique dans les deux SGBD).

## DDL SQLite (MVP) — tables du schéma actuel

```sql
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

CREATE TABLE "Utilisateur" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "email" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "totpSecret" TEXT,
  "role" TEXT NOT NULL DEFAULT 'SAISIE',
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "Utilisateur_email_key" ON "Utilisateur"("email");

CREATE TABLE "Exercice" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "annee" INTEGER NOT NULL,
  "dateOuverture" TEXT NOT NULL,
  "dateCloture" TEXT,
  "verrouille" BOOLEAN NOT NULL DEFAULT false,
  "planVersion" TEXT NOT NULL DEFAULT '2026',
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "Exercice_societeId_annee_key" ON "Exercice"("societeId", "annee");

CREATE TABLE "Compte" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "exerciceId" INTEGER NOT NULL REFERENCES "Exercice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "code" TEXT NOT NULL,
  "libelle" TEXT NOT NULL,
  "classe" INTEGER NOT NULL,
  "sensUsuel" TEXT NOT NULL DEFAULT 'mixte'
);
CREATE UNIQUE INDEX "Compte_exerciceId_code_key" ON "Compte"("exerciceId", "code");

CREATE TABLE "Journal" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "code" TEXT NOT NULL,
  "libelle" TEXT NOT NULL
);
CREATE UNIQUE INDEX "Journal_societeId_code_key" ON "Journal"("societeId", "code");

CREATE TABLE "Ecriture" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "exerciceId" INTEGER NOT NULL REFERENCES "Exercice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "journalId" INTEGER NOT NULL REFERENCES "Journal"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "numero" TEXT NOT NULL,
  "date" TEXT NOT NULL,
  "libelle" TEXT NOT NULL,
  "origine" TEXT NOT NULL DEFAULT 'MANUELLE',
  "statut" TEXT NOT NULL DEFAULT 'BROUILLARD',
  "empreinte" TEXT,
  "createdBy" INTEGER REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "Ecriture_exerciceId_numero_key" ON "Ecriture"("exerciceId", "numero");

CREATE TABLE "LigneEcriture" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "ecritureId" INTEGER NOT NULL REFERENCES "Ecriture"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "compteId" INTEGER NOT NULL REFERENCES "Compte"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "auxiliaire" TEXT,
  "libelle" TEXT NOT NULL,
  "debit" REAL NOT NULL DEFAULT 0,
  "credit" REAL NOT NULL DEFAULT 0,
  "analytique" TEXT
);

CREATE TABLE "Piece" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "ecritureId" INTEGER REFERENCES "Ecriture"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "fluxId" INTEGER REFERENCES "FluxBancaire"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "nom" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "empreinte" TEXT NOT NULL,
  "stockage" TEXT NOT NULL DEFAULT 'LOCAL',
  "chemin" TEXT,
  "texteExtrait" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "RegleAffectation" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "nom" TEXT NOT NULL,
  "critere" TEXT NOT NULL,
  "valeur" TEXT NOT NULL,
  "compteCode" TEXT NOT NULL,
  "actif" BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE "CleApi" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "service" TEXT NOT NULL,
  "valeurChiffree" TEXT NOT NULL,
  "dateExpiration" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "AuditLog" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "date" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "utilisateurId" INTEGER REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "action" TEXT NOT NULL,
  "entite" TEXT NOT NULL,
  "empreintePrecedente" TEXT
);

CREATE TABLE "FluxBancaire" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "compteIban" TEXT NOT NULL DEFAULT 'FR76-****',
  "date" TEXT NOT NULL,
  "libelle" TEXT NOT NULL,
  "montant" REAL NOT NULL,
  "devise" TEXT NOT NULL DEFAULT 'EUR',
  "reference" TEXT,
  "pieceNom" TEXT,
  "statut" TEXT NOT NULL DEFAULT 'A_AFFECTER',
  "ecritureId" INTEGER REFERENCES "Ecriture"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "suggestion" TEXT,
  "tiers" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
```

## Index et contraintes remarquables

| Table | Contrainte | Justification |
| --- | --- | --- |
| `Utilisateur` | UNIQUE(email) | login unique |
| `Exercice` | UNIQUE(societeId, annee) | un exercice par année et par société |
| `Compte` | UNIQUE(exerciceId, code) | code PCG unique par exercice |
| `Journal` | UNIQUE(societeId, code) | code journal unique par société |
| `Ecriture` | UNIQUE(exerciceId, numero) | numéro unique par exercice |
| `Piece` | empreinte (SHA-256) | anti-doublon de justificatif (RG4) |
| `AuditLog.empreintePrecedente` | chaînage applicatif | piste d'audit NF Z 42-020 / NF 20-306 (RG5) |

## Mapping Prisma (référence rapide)

| Table SQL | Modèle Prisma | Particularités |
| --- | --- | --- |
| `Societe` | `Societe` | racine multi-sociétés |
| `Utilisateur` | `Utilisateur` | `passwordHash` Argon2id, `totpSecret` 2FA |
| `Exercice` | `Exercice` | `planVersion` = version PCG (2026) |
| `Compte` | `Compte` | plan de l'exercice |
| `Journal` | `Journal` | codes BQ/CA/AC/VE/OD |
| `Ecriture` | `Ecriture` | `empreinte` hash chaîné, relation nommée `EcritureCreateur` |
| `LigneEcriture` | `LigneEcriture` | debit/credit `REAL` |
| `Piece` | `Piece` | double rattachement (écriture ou flux) |
| `RegleAffectation` | `RegleAffectation` | moteur d'affectation bancaire |
| `CleApi` | `CleApi` | `valeurChiffree` AES-256-GCM |
| `AuditLog` | `AuditLog` | `ON DELETE SET NULL` sur utilisateur |
| `FluxBancaire` | `FluxBancaire` | `montant` négatif = débit, `suggestion` JSON |
