# MCD — Modèle Conceptuel de Données (Merise)

Niveau métier, indépendant de toute technique. 12 entités, 15 associations.

## Vue d'ensemble (diagramme Mermaid)

```mermaid
erDiagram
  SOCIETE ||--o{ UTILISATEUR : "emploie"
  SOCIETE ||--o{ EXERCICE : "comprend"
  SOCIETE ||--o{ JOURNAL : "tient"
  SOCIETE ||--o{ REGLE_AFFECTATION : "définit"
  SOCIETE ||--o{ CLE_API : "détient"
  SOCIETE ||--o{ FLUX_BANCAIRE : "importe"
  SOCIETE ||--o{ PIECE : "archive"
  EXERCICE ||--o{ COMPTE : "définit le plan"
  EXERCICE ||--o{ ECRITURE : "enregistre"
  JOURNAL ||--o{ ECRITURE : "regroupe"
  ECRITURE ||--o{ LIGNE_ECRITURE : "compose"
  COMPTE ||--o{ LIGNE_ECRITURE : "impute"
  UTILISATEUR ||--o{ ECRITURE : "crée"
  UTILISATEUR ||--o{ AUDIT_LOG : "trace"
  ECRITURE ||--o{ PIECE : "justifie"
  FLUX_BANCAIRE ||--o{ PIECE : "attache"
  FLUX_BANCAIRE }o--|| ECRITURE : "est affecté à"
```

## Dictionnaire des entités

| Entité | Rôle métier | Attributs principaux |
| --- | --- | --- |
| `SOCIETE` | Société (SCI, TPE/PME) gérée | id, dénomination, siren, formeJuridique, regimeFiscal (IS/IR), regimeTva, typeSociete, seuilImmobilisation, dateOuvertureExercice, guideInterne |
| `UTILISATEUR` | Compte d'accès | id, email (unique), passwordHash (Argon2id), totpSecret (2FA), role (SAISIE/VALIDATION/CLOTURE) |
| `EXERCICE` | Exercice comptable | id, annee, dateOuverture, dateCloture, verrouille, planVersion (PCG 2023–2026) |
| `COMPTE` | Compte du plan comptable | id, code, libelle, classe (1–8), sensUsuel (debit/credit/mixte) |
| `JOURNAL` | Journal comptable | id, code (BQ, CA, AC, VE, OD), libelle |
| `ECRITURE` | Écriture comptable | id, numero, date (JJ/MM/AAAA), libelle, origine (MANUELLE/REGLE/BANQUE/OD/EDI), statut (BROUILLARD/VALIDEE/ANNULEE), empreinte (hash chaîné) |
| `LIGNE_ECRITURE` | Ligne d'écriture (imputation) | id, auxiliaire, libelle, debit, credit, analytique |
| `PIECE` | Justificatif (facture, reçu…) | id, nom, type, empreinte (SHA-256 anti-doublon), stockage (LOCAL/S3), chemin, texteExtrait |
| `REGLE_AFFECTATION` | Règle d'affectation bancaire automatique | id, nom, critere (libelle_contient/montant/tiers/frequence), valeur, compteCode, actif |
| `CLE_API` | Clé API chiffrée (IA, banque, facturation, EDI) | id, service, valeurChiffree (AES-256-GCM), dateExpiration |
| `AUDIT_LOG` | Piste d'audit (hash chaîné) | id, date, action, entite, empreintePrecedente |
| `FLUX_BANCAIRE` | Ligne de relevé bancaire importée | id, compteIban, date, libelle, montant (négatif = débit), devise, reference, pieceNom, statut (A_AFFECTER/AFFECTE), suggestion (JSON IA), tiers |

## Dictionnaire des associations et cardinalités

| Association | Cardinalités | Signification |
| --- | --- | --- |
| SOCIETE — UTILISATEUR | 1,n / 1,1 | une société emploie 1 à n utilisateurs ; un utilisateur appartient à 1 société |
| SOCIETE — EXERCICE | 1,n / 1,1 | une société comprend 1 à n exercices (unicité (société, année)) |
| SOCIETE — JOURNAL | 1,n / 1,1 | une société tient 1 à n journaux (unicité (société, code)) |
| SOCIETE — REGLE_AFFECTATION | 1,n / 1,1 | une société définit 0 à n règles actives |
| SOCIETE — CLE_API | 1,n / 1,1 | une société détient 0 à n clés API |
| SOCIETE — FLUX_BANCAIRE | 1,n / 1,1 | une société importe 0 à n flux |
| SOCIETE — PIECE | 1,n / 1,1 | une société archive 0 à n pièces |
| EXERCICE — COMPTE | 1,n / 1,1 | un exercice définit le plan de comptes (unicité (exercice, code)) |
| EXERCICE — ECRITURE | 1,n / 1,1 | un exercice enregistre 0 à n écritures (unicité (exercice, numéro)) |
| JOURNAL — ECRITURE | 1,n / 1,1 | un journal regroupe 0 à n écritures |
| ECRITURE — LIGNE_ECRITURE | 1,1 / 1,n | une écriture comporte 1 à n lignes |
| COMPTE — LIGNE_ECRITURE | 1,1 / 1,n | un compte est imputé par 0 à n lignes |
| UTILISATEUR — ECRITURE | 0,1 / 0,n | un utilisateur crée 0 à n écritures |
| UTILISATEUR — AUDIT_LOG | 0,1 / 0,n | un utilisateur trace 0 à n événements d'audit |
| ECRITURE — PIECE | 1,1 / 0,n | une écriture est justifiée par 0 à n pièces |
| FLUX_BANCAIRE — PIECE | 1,1 / 0,n | un flux bancaire attache 0 à n pièces |
| FLUX_BANCAIRE — ECRITURE | 0,1 / 0,1 | un flux est affecté à 0 ou 1 écriture |

## Règles de gestion (niveau conceptuel)

- **RG1** — Une écriture est toujours équilibrée : somme des débits = somme des crédits.
- **RG2** — Une écriture `VALIDEE` est immutable ; seule une OD inverse (`ANNULEE` tracée) la corrige.
- **RG3** — Les comptes imputés appartiennent au plan de l'exercice de l'écriture (PCG versionné).
- **RG4** — Une pièce justificative est unique par société (empreinte SHA-256 du contenu).
- **RG5** — La piste d'audit est un hash chaîné : chaque entrée référence l'empreinte de la précédente.
- **RG6** — Un exercice `verrouille` n'accepte plus d'écriture.
