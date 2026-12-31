# MPD — Modèle Physique de Données

Niveau SGBD. **Source de vérité** : `app/api/prisma/schema.prisma` (19 modèles ; migrations régénérées par `prisma migrate dev`).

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

Dates métier : `TEXT` au format `JJ/MM/AAAA` (convention applicative, identique dans les deux SGBD).

## DDL SQLite (MVP) — tables du schéma actuel

```sql
CREATE TABLE "Societe" (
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
  "controleClotureJustificatifs" TEXT NOT NULL DEFAULT 'ALERTE', -- ALERTE | BLOQUANT (JUS-33)
  "cleIaBloquante" BOOLEAN NOT NULL DEFAULT false, -- DOC-07 / CFG-02
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE "Utilisateur" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "email" TEXT NOT NULL,
  "passwordHash" TEXT NOT NULL,
  "totpSecret" TEXT,
  "role" TEXT NOT NULL DEFAULT 'SAISIE',
  "statut" TEXT NOT NULL DEFAULT 'ACTIF', -- EN_ATTENTE | ACTIF | REFUSE (AUT-01)
  "societeId" INTEGER REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE, -- nullable tant que EN_ATTENTE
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
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "etatCloture" TEXT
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
  "statutJustification" TEXT NOT NULL DEFAULT 'NON_JUSTIFIEE', -- JUSTIFIEE | NON_JUSTIFIEE | EXONEREE (SFD §6.14, JUS-10)
  "exonerationJustificatif" BOOLEAN NOT NULL DEFAULT false, -- dérogation manuelle versement d'associé → compte courant 455 (SFD §6.14 v1.11, JUS-27 — migré, ECART-SCHEMA-JUS27 levé)
  "empreinte" TEXT,
  "createdBy" INTEGER REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "Ecriture_exerciceId_numero_key" ON "Ecriture"("exerciceId", "numero");
CREATE INDEX "Ecriture_statutJustification_idx" ON "Ecriture"("statutJustification"); -- filtre « non justifiées » (JUS-13)

CREATE TABLE "LigneEcriture" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "ecritureId" INTEGER NOT NULL REFERENCES "Ecriture"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "compteId" INTEGER NOT NULL REFERENCES "Compte"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "auxiliaire" TEXT,
  "libelle" TEXT NOT NULL,
  "debit" REAL NOT NULL DEFAULT 0,
  "credit" REAL NOT NULL DEFAULT 0,
  "analytique" TEXT,
  "lettrage" TEXT,
  "dateLettrage" TEXT
);

CREATE TABLE "Piece" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "ecritureId" INTEGER REFERENCES "Ecriture"("id") ON DELETE SET NULL ON UPDATE CASCADE, -- rattachement principal (conservé)
  "fluxId" INTEGER REFERENCES "FluxBancaire"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "nom" TEXT NOT NULL,
  "type" TEXT NOT NULL,
  "empreinte" TEXT NOT NULL,
  "stockage" TEXT NOT NULL DEFAULT 'LOCAL',
  "chemin" TEXT,
  "texteExtrait" TEXT,
  "categorie" TEXT,
  "datePiece" TEXT, -- chantier 1 FEC : date métier du document (JJ/MM/AAAA), alimente PieceDate
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Table de liaison one-to-many : un justificatif commun (tableau d'amortissement,
-- contrat d'assurance) peut justifier plusieurs écritures (SFD §6.14, JUS-20).
CREATE TABLE "PieceEcriture" (
  "pieceId" INTEGER NOT NULL REFERENCES "Piece"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "ecritureId" INTEGER NOT NULL REFERENCES "Ecriture"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  PRIMARY KEY ("pieceId", "ecritureId")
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
CREATE UNIQUE INDEX "CleApi_societeId_service_key" ON "CleApi"("societeId", "service");
-- Appliqué P1 (BAN-19/CFG-05) : service étendu à 'BANQUE_INTEGRATEUR' —
-- "valeurChiffree" = JSON {"urlApi": ..., "cleApi": ...} chiffré AES-256-GCM (aucune valeur en dur).

CREATE TABLE "AuditLog" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "date" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "utilisateurId" INTEGER REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "action" TEXT NOT NULL,
  "entite" TEXT NOT NULL,
  "empreintePrecedente" TEXT
);

CREATE TABLE "TrancheIS" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "anneeApplication" INTEGER NOT NULL,
  "ordre" INTEGER NOT NULL,
  "seuilCaHtMax" REAL,
  "taux" REAL NOT NULL,
  "plafondBenefice" REAL
);
CREATE UNIQUE INDEX "TrancheIS_anneeApplication_ordre_key" ON "TrancheIS"("anneeApplication", "ordre");
CREATE INDEX "TrancheIS_anneeApplication_idx" ON "TrancheIS"("anneeApplication");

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
  "ecritureId" INTEGER REFERENCES "Ecriture"("id") ON DELETE SET NULL ON UPDATE CASCADE, -- relation explicite "ecriture" (JUS-10/12)
  "suggestion" TEXT,
  "tiers" TEXT,
  "lienInterneId" INTEGER,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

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
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "referenceExterne" TEXT,     -- id du compte chez l'intégrateur (requis pour synchroniser, BAN-20)
  "sessionIntegrateur" TEXT    -- id de session de consentement en cours (BAN-22)
);
CREATE INDEX "ConnexionBanque_referenceExterne_idx" ON "ConnexionBanque"("referenceExterne");
-- referenceExterne / sessionIntegrateur + index : appliqués P1 lot 1 (migration
-- 20261231174500_integrateur_universel, BAN-19…22).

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

CREATE TABLE "ProfilRegularisation" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL,
  "nom" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "lignes" TEXT NOT NULL,
  "actif" BOOLEAN NOT NULL DEFAULT true,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "ProfilRegularisation_societeId_nom_key" ON "ProfilRegularisation"("societeId", "nom");

CREATE TABLE "Facture" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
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
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "Facture_societeId_numero_key" ON "Facture"("societeId", "numero");

CREATE TABLE "LigneFacture" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "factureId" INTEGER NOT NULL REFERENCES "Facture"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "libelle" TEXT NOT NULL,
  "quantite" REAL NOT NULL DEFAULT 1,
  "prixUnitaire" REAL NOT NULL,
  "tauxTva" REAL NOT NULL DEFAULT 20,
  "compteVente" TEXT
);

CREATE TABLE "DeclarationTva" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "exerciceId" INTEGER NOT NULL REFERENCES "Exercice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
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
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "DeclarationTva_exerciceId_periode_key" ON "DeclarationTva"("exerciceId", "periode");

CREATE TABLE "LiasseEdi" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "exerciceId" INTEGER NOT NULL REFERENCES "Exercice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "type" TEXT NOT NULL,
  "statut" TEXT NOT NULL DEFAULT 'BROUILLON',
  "contenu" TEXT,
  "controles" TEXT,
  "accuse" TEXT,
  "envoyeLe" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX "LiasseEdi_exerciceId_type_key" ON "LiasseEdi"("exerciceId", "type");

-- Lots de justificatifs à transmettre (SFD §6.14, JUS-30/34)
CREATE TABLE "LotTransmission" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "societeId" INTEGER NOT NULL REFERENCES "Societe"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "nom" TEXT NOT NULL,
  "statut" TEXT NOT NULL DEFAULT 'A_TRANSMETTRE', -- A_TRANSMETTRE | TRANSMIS | ACCUSE_RECEPTION_RECU
  "ecritureIds" TEXT NOT NULL DEFAULT '[]', -- JSON
  "pieceIds" TEXT NOT NULL DEFAULT '[]', -- JSON
  "createdBy" INTEGER REFERENCES "Utilisateur"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  "envoyeLe" TEXT,
  "accuse" TEXT,
  "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
);

-- Jetons de réinitialisation de mot de passe (SFD §6.13, AUT-04/05) : hash uniquement, jamais le jeton en clair
CREATE TABLE "JetonReinitialisation" (
  "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
  "utilisateurId" INTEGER NOT NULL REFERENCES "Utilisateur"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "tokenHash" TEXT NOT NULL,
  "expireLe" DATETIME NOT NULL,
  "usedAt" DATETIME,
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
| `Ecriture` | UNIQUE(exerciceId, numero) ; INDEX(statutJustification) | numéro unique par exercice ; filtre « non justifiées » (JUS-13) |
| `CleApi` | UNIQUE(societeId, service) | une clé par service et par société |
| `ProfilRegularisation` | UNIQUE(societeId, nom) | nom de profil unique par société |
| `Facture` | UNIQUE(societeId, numero) | séquence de numérotation FE/TRV-01 |
| `DeclarationTva` | UNIQUE(exerciceId, periode) | une déclaration par période |
| `LiasseEdi` | UNIQUE(exerciceId, type) | un exemplaire par type de liasse |
| `Piece` | empreinte (SHA-256) | anti-doublon de justificatif (RG4) |
| `AuditLog.empreintePrecedente` | chaînage applicatif | piste d'audit NF Z 42-020 / NF 20-306 (RG5) |

## Mapping Prisma (référence rapide)

| Table SQL | Modèle Prisma | Particularités |
| --- | --- | --- |
| `Societe` | `Societe` | racine multi-sociétés ; `tvaDateEffet`, `dureeConservationAn` |
| `Utilisateur` | `Utilisateur` | `passwordHash` Argon2id, `totpSecret` 2FA |
| `Exercice` | `Exercice` | `planVersion` = version PCG (2026) ; `etatCloture` = snapshot JSON de clôture (HIS-12) |
| `Compte` | `Compte` | plan de l'exercice |
| `Journal` | `Journal` | codes BQ/CA/AC/VE/OD |
| `Ecriture` | `Ecriture` | `empreinte` hash chaîné, `statutJustification` (JUS-10), `exonerationJustificatif` (dérogation manuelle versement associé → 455, JUS-27, v1.11), relation nommée `EcritureCreateur` |
| `LigneEcriture` | `LigneEcriture` | debit/credit `REAL`, `lettrage`/`dateLettrage` (AFF-04) |
| `Piece` | `Piece` | rattachement principal `ecritureId` + flux `fluxId` + table de liaison `PieceEcriture` (JUS-20), `categorie` BAN-13/14, `datePiece` (chantier 1 FEC : date métier du document → colonne FEC `PieceDate`) |
| `PieceEcriture` | table implicite many-to-many `@relation("PieceEcritures")` | justificatif commun rattaché à N écritures (JUS-20), coexiste avec `Piece.ecritureId` |
| `RegleAffectation` | `RegleAffectation` | moteur d'affectation bancaire |
| `CleApi` | `CleApi` | `valeurChiffree` AES-256-GCM, unicité (societeId, service) ; **P1** : service `BANQUE_INTEGRATEUR` (JSON URL + clé chiffré, BAN-19/CFG-05) |
| `AuditLog` | `AuditLog` | `ON DELETE SET NULL` sur utilisateur |
| `TrancheIS` | `TrancheIS` | barème IS paramétrable par année d'application (HIS-11) — **sans `societeId`** (paramètre légal national), UNIQUE(anneeApplication, ordre) |
| `FluxBancaire` | `FluxBancaire` | `montant` négatif = débit, `suggestion` JSON, `lienInterneId` BAN-07 |
| `ConnexionBanque` | `ConnexionBanque` | consentement PSD2, SCA 90 j (BAN-02) ; **appliqué P1 lot 1** : `referenceExterne` + `sessionIntegrateur` nullables + index (BAN-19…22, migration `20261231174500_integrateur_universel`) |
| `ModeleOD` | `ModeleOD` | OD récurrentes (OD-02), `lignes` JSON |
| `ProfilRegularisation` | `ProfilRegularisation` | profils de régularisation, `lignes` JSON |
| `Facture` | `Facture` | cycle de vie FE-02, `contenu`/`envoi` JSON |
| `LigneFacture` | `LigneFacture` | `tauxTva`, `compteVente` (707) |
| `DeclarationTva` | `DeclarationTva` | CA3/CA12, comptes 44571/44566/44551 |
| `LiasseEdi` | `LiasseEdi` | liasse fiscale EDI, accusé archivé |
