# MCD — Modèle Conceptuel de Données (Merise)

Niveau métier, indépendant de toute technique. 18 entités, 22 associations.
Source de vérité : `app/api/prisma/schema.prisma`.

## Vue d'ensemble (diagramme Mermaid)

```mermaid
erDiagram
  SOCIETE ||--o{ UTILISATEUR : "emploie"
  SOCIETE ||--o{ EXERCICE : "comprend"
  SOCIETE ||--o{ JOURNAL : "tient"
  SOCIETE ||--o{ REGLE_AFFECTATION : "définit"
  SOCIETE ||--o{ CLE_API : "détient"
  SOCIETE ||--o{ FLUX_BANCAIRE : "importe"
  SOCIETE ||--o{ CONNEXION_BANQUE : "configure"
  SOCIETE ||--o{ MODELE_OD : "définit"
  SOCIETE ||--o{ PROFIL_REGULARISATION : "définit"
  SOCIETE ||--o{ PIECE : "archive"
  SOCIETE ||--o{ FACTURE : "émet"
  SOCIETE ||--o{ DECLARATION_TVA : "établit"
  SOCIETE ||--o{ LIASSE_EDI : "télétransmet"
  EXERCICE ||--o{ COMPTE : "définit le plan"
  EXERCICE ||--o{ ECRITURE : "enregistre"
  EXERCICE ||--o{ DECLARATION_TVA : "concerne"
  EXERCICE ||--o{ LIASSE_EDI : "concerne"
  JOURNAL ||--o{ ECRITURE : "regroupe"
  ECRITURE ||--o{ LIGNE_ECRITURE : "compose"
  COMPTE ||--o{ LIGNE_ECRITURE : "impute"
  UTILISATEUR ||--o{ ECRITURE : "crée"
  UTILISATEUR ||--o{ AUDIT_LOG : "trace"
  ECRITURE }o--o{ PIECE : "justifie (one-to-many — JUS-20)"
  FLUX_BANCAIRE ||--o{ PIECE : "attache"
  FLUX_BANCAIRE }o--|| ECRITURE : "est affecté à (relation explicite ecriture/ecritureId)"
  SOCIETE ||--o{ LOT_TRANSMISSION : "constitue"
  UTILISATEUR ||--o{ JETON_REINITIALISATION : "demande"
  FACTURE ||--o{ LIGNE_FACTURE : "détaille"
```

## Dictionnaire des entités

| Entité | Rôle métier | Attributs principaux |
| --- | --- | --- |
| `SOCIETE` | Société (SCI, TPE/PME) gérée | id, dénomination, siren, adresse (postale), formeJuridique, regimeFiscal (IS/IR), regimeTva, tvaDateEffet (TVA-03), typeSociete, seuilImmobilisation, dateOuvertureExercice, guideInterne, dureeConservationAn (BAN-09, 10 ans), **controleClotureJustificatifs (ALERTE\|BLOQUANT, JUS-33)**, **cleIaBloquante (DOC-07/CFG-02)** |
| `UTILISATEUR` | Compte d'accès | id, email (unique), passwordHash (Argon2id), totpSecret (2FA), role (SAISIE/VALIDATION/CLOTURE/ADMINISTRATEUR), **statut (EN_ATTENTE/ACTIF/REFUSE — AUT-01 ; societeId null tant que EN_ATTENTE)** |
| `EXERCICE` | Exercice comptable | id, annee, dateOuverture, dateCloture, verrouille, planVersion (PCG 2023–2026), **etatCloture (JSON — HIS-12 : snapshot par année clôturée `{ [annee]: { dateCloture, soldes67: { compte: { libelle, debit, credit } } } }`, soldes 6/7 HORS soldation)** |
| `COMPTE` | Compte du plan comptable | id, code, libelle, classe (1–8), sensUsuel (debit/credit/mixte) |
| `JOURNAL` | Journal comptable | id, code (BQ, CA, AC, VE, OD), libelle |
| `ECRITURE` | Écriture comptable | id, numero, date (JJ/MM/AAAA), libelle, origine (MANUELLE/REGLE/BANQUE/OD/EDI), statut (BROUILLARD/VALIDEE/ANNULEE), empreinte (hash chaîné), **statutJustification (JUSTIFIEE/NON_JUSTIFIEE/EXONEREE — JUS-10, SFD §6.14)**, **exonerationJustificatif (booléen — dérogation manuelle « versement d'associé → compte courant 455 », JUS-27, SFD §6.14 v1.11)** |
| `LIGNE_ECRITURE` | Ligne d'écriture (imputation) | id, auxiliaire, libelle, debit, credit, analytique, lettrage, dateLettrage (AFF-04) |
| `PIECE` | Justificatif (facture, relevé…) | id, nom, type, empreinte (SHA-256 anti-doublon), stockage (LOCAL/S3), chemin, texteExtrait, categorie (FACTURE/RELEVE, BAN-13/14), datePiece (JJ/MM/AAAA, date métier du document — FEC PieceDate, chantier 1) |
| `REGLE_AFFECTATION` | Règle d'affectation bancaire automatique | id, nom, critere (libelle_contient/montant/tiers/frequence), valeur, compteCode, actif |
| `CLE_API` | Clé API chiffrée (IA, banque, facturation, EDI, **intégrateur bancaire** BAN-19/CFG-05) | id, service (valeur étendue P1 : `BANQUE_INTEGRATEUR` — URL + clé API de l'intégrateur en JSON chiffré), valeurChiffree (AES-256-GCM), dateExpiration — unique par (société, service) |
| `AUDIT_LOG` | Piste d'audit (hash chaîné) | id, date, action, entite, empreintePrecedente |
| `TRANCHE_IS` | Tranche du barème de l'IS — paramètre légal **national** (HIS-11), indépendant de toute société | id, anneeApplication, ordre, seuilCaHtMax (CA HT max pour bénéficier de la tranche, null = sans limite), taux (%), plafondBenefice (bénéfice max à ce taux, null = illimité) — UNIQUE (anneeApplication, ordre) |
| `FLUX_BANCAIRE` | Ligne de relevé bancaire importée | id, compteIban, date, libelle, montant (négatif = débit), devise, reference, pieceNom, statut (A_AFFECTER/AFFECTE), suggestion (JSON IA), tiers, lienInterneId (virement interne, BAN-07) |
| `CONNEXION_BANQUE` | Connexion banque PSD2 (agrégateur ou **intégrateur universel**, BAN-19) | id, banque, compteIban, consentementDu, consentementExpireLe (SCA 90 j, BAN-02), statut (ACTIF/SCA_A_RENOUVELER/EXPIRE/REVOCATION), dernierRafraichissement, actif, **referenceExterne** (id du compte chez l'intégrateur — BAN-19/20), **sessionIntegrateur** (id de session de consentement en cours — BAN-22) — *appliqués P1 lot 1 (migration `20261231174500_integrateur_universel`, PR à venir)* |
| `MODELE_OD` | Modèle d'OD récurrente (OD-02) | id, nom, frequence (MENSUELLE…ANNUELLE), prochaineDate, journalCode, lignes (JSON), actif |
| `PROFIL_REGULARISATION` | Profil de régularisation prédéfini | id, nom (unique par société), description, lignes (JSON), actif |
| `FACTURE` | Facture/devis/avoir électronique (FE) | id, numero (unique par société), type (DEVIS/FACTURE/AVOIR), clientNom, clientSiren, date, echeance, statut (BROUILLON…ACCEPTEE, FE-02), mentionTva (TVA-02), totalHt/Tva/Ttc, contenu (JSON), envoi (JSON EDI), ecritureId |
| `LIGNE_FACTURE` | Ligne de facture | id, libelle, quantite, prixUnitaire, tauxTva (TVA-05), compteVente (707) |
| `DECLARATION_TVA` | Déclaration CA3/CA12 (TVA-04) | id, periode (AAAA-MM ou AAAA), type (CA3/CA12), statut (BROUILLON/VALIDEE/TRANSMISE), caHt, tvaCollectee (44571), tvaDeductible, tvaDue, creditTva, acompte, solde, detail (JSON) |
| `LIASSE_EDI` | Liasse fiscale télétransmise (EDI) | id, type (2050, 2033…), statut (BROUILLON…REJET), contenu, controles, accuse, envoyeLe |
| `LOT_TRANSMISSION` | Lot de justificatifs à transmettre (JUS-30/34) | id, nom, statut (A_TRANSMETTRE/TRANSMIS/ACCUSE_RECEPTION_RECU), ecritureIds (JSON), pieceIds (JSON), createdBy, envoyeLe, accuse |
| `JETON_REINITIALISATION` | Jeton de mot de passe oublié (AUT-04/05) | id, utilisateurId, tokenHash (SHA-256, jamais le jeton en clair), expireLe, usedAt |

## Dictionnaire des associations et cardinalités

| Association | Cardinalités | Signification |
| --- | --- | --- |
| SOCIETE — UTILISATEUR | 1,n / 1,1 | une société emploie 1 à n utilisateurs |
| SOCIETE — EXERCICE | 1,n / 1,1 | unicité (société, année) |
| SOCIETE — JOURNAL | 1,n / 1,1 | unicité (société, code) |
| SOCIETE — REGLE_AFFECTATION / CLE_API / PIECE / FLUX_BANCAIRE / CONNEXION_BANQUE / MODELE_OD / PROFIL_REGULARISATION / FACTURE / DECLARATION_TVA / LIASSE_EDI | 1,n / 1,1 | rattachement multi-sociétés |
| EXERCICE — COMPTE | 1,n / 1,1 | unicité (exercice, code) |
| EXERCICE — ECRITURE | 1,n / 1,1 | unicité (exercice, numéro) |
| EXERCICE — DECLARATION_TVA | 1,n / 1,1 | unicité (exercice, periode) |
| EXERCICE — LIASSE_EDI | 1,n / 1,1 | unicité (exercice, type) |
| JOURNAL — ECRITURE | 1,n / 1,1 | un journal regroupe 0 à n écritures |
| ECRITURE — LIGNE_ECRITURE | 1,1 / 1,n | une écriture comporte 1 à n lignes |
| COMPTE — LIGNE_ECRITURE | 1,1 / 1,n | un compte est imputé par 0 à n lignes |
| UTILISATEUR — ECRITURE | 0,1 / 0,n | créateur de l'écriture |
| UTILISATEUR — AUDIT_LOG | 0,1 / 0,n | trace des actions |
| ECRITURE — PIECE | 0,1 / 0,n (rattachement principal `ecritureId`) + 0,n / 0,n (table de liaison `PIECE_ECRITURE`) | justificatifs de l'écriture ; une pièce peut justifier plusieurs écritures (justificatif commun, JUS-20) |
| FLUX_BANCAIRE — PIECE | 1,1 / 0,n | pièces attachées au flux |
| FLUX_BANCAIRE — ECRITURE | 0,1 / 0,1 | affectation du flux à une écriture |
| FACTURE — LIGNE_FACTURE | 1,1 / 1,n | une facture détaille 1 à n lignes |

## Règles de gestion (niveau conceptuel)

- **RG1** — Écriture équilibrée : somme des débits = somme des crédits.
- **RG2** — Écriture `VALIDEE` immutable ; correction par OD inverse uniquement.
- **RG3** — Les comptes imputés appartiennent au plan de l'exercice de l'écriture (PCG versionné).
- **RG4** — Pièce justificative unique par empreinte SHA-256 du contenu.
- **RG5** — Piste d'audit en hash chaîné (NF Z 42-020 / NF 20-306).
- **RG6** — Exercice `verrouille` : plus aucune écriture.
- **RG7** — Cycle de vie facture électronique tracé (BROUILLON → … → ACCEPTEE/REJETEE), accusé EDI archivé.
- **RG8** — Consentement bancaire PSD2 renouvelé tous les 90 jours (SCA forte).
- **RG9** — `ECRITURE.statutJustification` recalculé à chaque rattachement / détachement / suppression d'une pièce (écriture ou flux lié) **et à chaque création/modification des lignes de l'écriture** : `JUSTIFIEE` si ≥ 1 pièce rattachée, `NON_JUSTIFIEE` sinon, `EXONEREE` si **l'une des trois conditions** (SFD §6.14 v1.11, JUS-10/11/26/27) :
  1. journal ≠ banque (512/BQ) ;
  2. **versement d'associé** : au moins une ligne de l'écriture impute un compte de la subdivision **455** (compte courant d'associé) — détection automatique ;
  3. **dérogation manuelle** : `ECRITURE.exonerationJustificatif = vrai` (case « Exonérer cette écriture (versement d'associé) », tracée dans la piste d'audit).
- **RG10** — Synchronisation via intégrateur universel (BAN-19…22, appliqué P1 lot 1) : une connexion intégrateur n'est synchronisable que si `CONNEXION_BANQUE.referenceExterne` est renseigné ; l'anti-doublon des flux importés s'appuie sur `FLUX_BANCAIRE.reference` (identifiant de transaction fourni par l'intégrateur, BAN-16).
