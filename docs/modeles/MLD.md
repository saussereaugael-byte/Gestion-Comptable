# MLD — Modèle Logique de Données (relationnel)

Traduction du [MCD](MCD.md) en relations. Notation : **PK** = clé primaire, `FK` = clé étrangère.
Source de vérité : `app/api/prisma/schema.prisma` (19 relations).

## Vue d'ensemble (diagramme Mermaid)

```mermaid
erDiagram
  SOCIETE {
    int id PK
    string siren
    string? adresse // adresse postale (encart exports PDF)
    string controleClotureJustificatifs "ALERTE|BLOQUANT (JUS-33)"
    boolean cleIaBloquante "DOC-07/CFG-02"
  }
  UTILISATEUR {
    int id PK
    string email UK
    int societe_id FK "nullable tant que EN_ATTENTE (AUT-01)"
    string statut "EN_ATTENTE|ACTIF|REFUSE (AUT-01)"
  }
  EXERCICE {
    int id PK
    int societe_id FK
    int annee
    string? etatCloture "JSON snapshot clôture (HIS-12) : { [annee]: { dateCloture, soldes67 } }"
  }
  COMPTE {
    int id PK
    int exercice_id FK
    string code
  }
  JOURNAL {
    int id PK
    int societe_id FK
    string code
  }
  ECRITURE {
    int id PK
    int exercice_id FK
    int journal_id FK
    string numero
    string statut
    string statutJustification "JUSTIFIEE|NON_JUSTIFIEE|EXONEREE (JUS-10)"
    boolean exonerationJustificatif "dérogation manuelle versement associé → 455 (JUS-27, v1.11 — migré, ECART-SCHEMA-JUS27 levé)"
  }
  LIGNE_ECRITURE {
    int id PK
    int ecriture_id FK
    int compte_id FK
    float debit
    float credit
  }
  PIECE {
    int id PK
    int ecriture_id FK "nullable — rattachement principal"
    int flux_id FK "nullable"
    int societe_id FK
  }
  PIECE_ECRITURE {
    int piece_id PK, FK
    int ecriture_id PK, FK
  }
  REGLE_AFFECTATION {
    int id PK
    int societe_id FK
  }
  CLE_API {
    int id PK
    int societe_id FK
    string service "IA/BANQUE/FACTURATION/EDI + BANQUE_INTEGRATEUR (v1.22)"
  }
  AUDIT_LOG {
    int id PK
    int utilisateur_id FK "nullable"
  }
  TRANCHE_IS {
    int id PK
    int anneeApplication "année d'application du barème (HIS-11)"
    int ordre
    float? seuilCaHtMax "null = sans limite"
    float taux "% d'IS"
    float? plafondBenefice "null = illimité"
  }
  FLUX_BANCAIRE {
    int id PK
    int societe_id FK
    int ecriture_id FK "nullable"
    int lienInterneId "nullable"
  }
  CONNEXION_BANQUE {
    int id PK
    int societe_id
    string referenceExterne "nullable — id compte chez l'intégrateur (BAN-19/20, v1.22)"
    string sessionIntegrateur "nullable — session de consentement (BAN-22, v1.22)"
  }
  MODELE_OD {
    int id PK
    int societe_id
  }
  PROFIL_REGULARISATION {
    int id PK
    int societe_id
  }
  FACTURE {
    int id PK
    int societe_id FK
    string numero
    int ecriture_id "nullable"
  }
  LIGNE_FACTURE {
    int id PK
    int facture_id FK
  }
  DECLARATION_TVA {
    int id PK
    int societe_id FK
    int exercice_id FK
    string periode
  }
  LIASSE_EDI {
    int id PK
    int societe_id FK
    int exercice_id FK
    string type
  }
  LOT_TRANSMISSION {
    int id PK
    int societe_id FK
    string statut "A_TRANSMETTRE|TRANSMIS|ACCUSE_RECEPTION_RECU (JUS-30)"
    string ecritureIds "JSON"
    string pieceIds "JSON"
  }
  JETON_REINITIALISATION {
    int id PK
    int utilisateur_id FK
    string tokenHash "SHA-256 (AUT-04/05)"
    datetime expireLe
    datetime? usedAt
  }
  SOCIETE ||--o{ UTILISATEUR : ""
  SOCIETE ||--o{ EXERCICE : ""
  SOCIETE ||--o{ JOURNAL : ""
  SOCIETE ||--o{ PIECE : ""
  SOCIETE ||--o{ FLUX_BANCAIRE : ""
  SOCIETE ||--o{ FACTURE : ""
  SOCIETE ||--o{ DECLARATION_TVA : ""
  SOCIETE ||--o{ LIASSE_EDI : ""
  EXERCICE ||--o{ COMPTE : ""
  EXERCICE ||--o{ ECRITURE : ""
  EXERCICE ||--o{ DECLARATION_TVA : ""
  EXERCICE ||--o{ LIASSE_EDI : ""
  JOURNAL ||--o{ ECRITURE : ""
  ECRITURE ||--o{ LIGNE_ECRITURE : ""
  COMPTE ||--o{ LIGNE_ECRITURE : ""
  UTILISATEUR ||--o{ ECRITURE : "crée"
  UTILISATEUR ||--o{ AUDIT_LOG : ""
  ECRITURE }o--o{ PIECE : "rattachement principal (ecriture_id)"
  ECRITURE }o--o{ PIECE_ECRITURE : "justificatif commun"
  PIECE }o--o{ PIECE_ECRITURE : ""
  FLUX_BANCAIRE ||--o{ PIECE : ""
  FLUX_BANCAIRE }o--o| ECRITURE : "affecté à"
  FACTURE ||--o{ LIGNE_FACTURE : ""
```

(`CONNEXION_BANQUE`, `MODELE_OD`, `PROFIL_REGULARISATION` et `REGLE_AFFECTATION` portent `societe_id` en FK scalaire vers SOCIETE.)

## Dictionnaire des relations

| Relation | PK | FK | Contraintes d'unicité |
| --- | --- | --- | --- |
| `SOCIETE` | id | — | — |
| `UTILISATEUR` | id | societe_id → SOCIETE | email UNIQUE |
| `EXERCICE` | id | societe_id → SOCIETE | (societe_id, annee) UNIQUE ; `etatCloture` = snapshot JSON de clôture (HIS-12) |
| `COMPTE` | id | exercice_id → EXERCICE | (exercice_id, code) UNIQUE |
| `JOURNAL` | id | societe_id → SOCIETE | (societe_id, code) UNIQUE |
| `ECRITURE` | id | exercice_id → EXERCICE, journal_id → JOURNAL, createdBy → UTILISATEUR (nullable) | (exercice_id, numero) UNIQUE ; `statutJustification` indexé (filtre non justifiées, JUS-13) ; `exonerationJustificatif` BOOLEAN NOT NULL DEFAULT false (dérogation manuelle versement associé, JUS-27, v1.11) |
| `LIGNE_ECRITURE` | id | ecriture_id → ECRITURE, compte_id → COMPTE | — |
| `PIECE` | id | ecriture_id → ECRITURE (nullable, rattachement principal), flux_id → FLUX_BANCAIRE (nullable), societe_id → SOCIETE | empreinte (anti-doublon SHA-256) |
| `PIECE_ECRITURE` | (piece_id, ecriture_id) | piece_id → PIECE, ecriture_id → ECRITURE | rattachement one-to-many pièce → écritures (JUS-20, justificatif commun) — coexiste avec `PIECE.ecriture_id` |
| `REGLE_AFFECTATION` | id | societe_id → SOCIETE | — |
| `CLE_API` | id | societe_id → SOCIETE | (societe_id, service) UNIQUE ; **v1.22** : service étendu à `BANQUE_INTEGRATEUR` (URL + clé API de l'intégrateur en JSON chiffré dans `valeurChiffree` — BAN-19/CFG-05) |
| `AUDIT_LOG` | id | utilisateur_id → UTILISATEUR (nullable) | — |
| `TRANCHE_IS` | id | — (paramètre légal national, sans FK société — HIS-11) | (anneeApplication, ordre) UNIQUE ; index anneeApplication |
| `FLUX_BANCAIRE` | id | societe_id → SOCIETE, ecriture_id → ECRITURE (nullable) | — |
| `CONNEXION_BANQUE` | id | societe_id → SOCIETE | **v1.22 (spécifié SFD, application `schema.prisma` + migration au chantier connecteur BAN-19…22)** : colonnes nullables `referenceExterne` (id du compte chez l'intégrateur, requis pour la synchronisation BAN-20) et `sessionIntegrateur` (session de consentement en cours, BAN-22) ; index sur `referenceExterne` |
| `MODELE_OD` | id | societe_id → SOCIETE | — |
| `PROFIL_REGULARISATION` | id | societe_id → SOCIETE | (societe_id, nom) UNIQUE |
| `FACTURE` | id | societe_id → SOCIETE | (societe_id, numero) UNIQUE |
| `LIGNE_FACTURE` | id | facture_id → FACTURE | — |
| `DECLARATION_TVA` | id | societe_id → SOCIETE, exercice_id → EXERCICE | (exercice_id, periode) UNIQUE |
| `LIASSE_EDI` | id | societe_id → SOCIETE, exercice_id → EXERCICE | (exercice_id, type) UNIQUE |

## Règles de gestion portées au niveau logique

- **RG1** (équilibrage D=C) : contrainte applicative en transaction.
- **RG2** (immutabilité écriture validée) : applicative (`statut`, `origine`).
- **RG3** (compte du plan de l'exercice) : cohérence `LIGNE_ECRITURE.compte_id` / `ECRITURE.exercice_id` contrôlée applicativement.
- **RG6** (exercice verrouillé) : `EXERCICE.verrouille` bloque toute écriture de l'exercice.
- **RG7/RG8** : cycle de vie facture et renouvellement SCA 90 j tracés dans les statuts.
- **RG9** : `ECRITURE.statutJustification` recalculé à chaque rattachement/détachement/suppression de pièce (via `PIECE_ECRITURE` ou `PIECE.flux_id` lié à l'écriture) **et à chaque création/modification des lignes** — JUSTIFIEE si ≥ 1 pièce, NON_JUSTIFIEE sinon, EXONEREE si : journal ≠ BQ, **ou** une ligne impute le compte **455** (versement d'associé, JUS-26), **ou** `exonerationJustificatif = vrai` (dérogation manuelle, JUS-27) (SFD §6.14 v1.11).
