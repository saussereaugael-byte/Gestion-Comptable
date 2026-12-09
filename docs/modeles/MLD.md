# MLD — Modèle Logique de Données (relationnel)

Traduction du [MCD](MCD.md) en relations. Notation : **PK** = clé primaire, `FK` = clé étrangère.

## Vue d'ensemble (diagramme Mermaid)

```mermaid
erDiagram
  SOCIETE {
    int id PK
    string denomination
    string siren
  }
  UTILISATEUR {
    int id PK
    string email UK
    string role
    int societe_id FK
  }
  EXERCICE {
    int id PK
    int societe_id FK
    int annee
    boolean verrouille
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
    int ecriture_id FK "nullable"
    int flux_id FK "nullable"
    int societe_id FK
    string empreinte
  }
  REGLE_AFFECTATION {
    int id PK
    int societe_id FK
    string critere
    string compteCode
  }
  CLE_API {
    int id PK
    int societe_id FK
    string service
    string valeurChiffree
  }
  AUDIT_LOG {
    int id PK
    int utilisateur_id FK "nullable"
    string action
    string empreintePrecedente
  }
  FLUX_BANCAIRE {
    int id PK
    int societe_id FK
    string compteIban
    float montant
    string statut
    int ecriture_id FK "nullable"
  }
  SOCIETE ||--o{ UTILISATEUR : ""
  SOCIETE ||--o{ EXERCICE : ""
  SOCIETE ||--o{ JOURNAL : ""
  SOCIETE ||--o{ REGLE_AFFECTATION : ""
  SOCIETE ||--o{ CLE_API : ""
  SOCIETE ||--o{ FLUX_BANCAIRE : ""
  SOCIETE ||--o{ PIECE : ""
  EXERCICE ||--o{ COMPTE : ""
  EXERCICE ||--o{ ECRITURE : ""
  JOURNAL ||--o{ ECRITURE : ""
  ECRITURE ||--o{ LIGNE_ECRITURE : ""
  COMPTE ||--o{ LIGNE_ECRITURE : ""
  UTILISATEUR ||--o{ ECRITURE : "crée"
  UTILISATEUR ||--o{ AUDIT_LOG : ""
  ECRITURE ||--o{ PIECE : ""
  FLUX_BANCAIRE ||--o{ PIECE : ""
  FLUX_BANCAIRE }o--o| ECRITURE : "affecté à"
```

## Dictionnaire des relations

| Relation | PK | FK | Contraintes d'unicité | Cardinalités traduites |
| --- | --- | --- | --- | --- |
| `SOCIETE` | id | — | — | racine |
| `UTILISATEUR` | id | societe_id → SOCIETE | email UNIQUE | n → 1 SOCIETE |
| `EXERCICE` | id | societe_id → SOCIETE | (societe_id, annee) UNIQUE | n → 1 SOCIETE |
| `COMPTE` | id | exercice_id → EXERCICE | (exercice_id, code) UNIQUE | n → 1 EXERCICE |
| `JOURNAL` | id | societe_id → SOCIETE | (societe_id, code) UNIQUE | n → 1 SOCIETE |
| `ECRITURE` | id | exercice_id → EXERCICE, journal_id → JOURNAL, createdBy → UTILISATEUR (nullable) | (exercice_id, numero) UNIQUE | n → 1 EXERCICE, n → 1 JOURNAL |
| `LIGNE_ECRITURE` | id | ecriture_id → ECRITURE, compte_id → COMPTE | — | n → 1 ECRITURE, n → 1 COMPTE |
| `PIECE` | id | ecriture_id → ECRITURE (nullable), flux_id → FLUX_BANCAIRE (nullable), societe_id → SOCIETE | empreinte (anti-doublon SHA-256) | n → 1 SOCIETE, 0..1 ECRITURE, 0..1 FLUX |
| `REGLE_AFFECTATION` | id | societe_id → SOCIETE | — | n → 1 SOCIETE |
| `CLE_API` | id | societe_id → SOCIETE | — | n → 1 SOCIETE |
| `AUDIT_LOG` | id | utilisateur_id → UTILISATEUR (nullable) | — | n → 0..1 UTILISATEUR |
| `FLUX_BANCAIRE` | id | societe_id → SOCIETE, ecriture_id → ECRITURE (nullable) | — | n → 1 SOCIETE, 0..1 ECRITURE |

## Règles de gestion portées au niveau logique

- **RG1** (équilibrage D=C) : contrainte applicative, vérifiée en transaction au niveau service.
- **RG2** (immutabilité écriture validée) : contrainte applicative ; `statut` + `origine` tracent l'annulation par OD inverse.
- **RG3** (compte du plan de l'exercice) : la cohérence `LIGNE_ECRITURE.compte_id` / `ECRITURE.exercice_id` est contrôlée applicativement.
- **RG6** (exercice verrouillé) : `EXERCICE.verrouille = true` bloque toute insertion/modification d'`ECRITURE` pour cet exercice.
