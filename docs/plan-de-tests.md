# Plan de tests — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | **2.10** (12/2026 : **chantier 1 `revue-chantiers.md` — FEC PieceRef/PieceDate**) — export FEC aligné sur le format officiel art. A.47 A-1 LPF (18 colonnes, `PieceRef`/`PieceDate` en 9–10) ; `PieceRef` = « PJ- » + identifiant (zéro-complété 6), `PieceDate` = nouveau champ métier `Piece.datePiece` (JJ/MM/AAAA → AAAAMMJJ, saisissable au dépôt via `POST /pieces?datePiece=`, format validé 400 sinon) ; règle déterministe multi-pièces (principale puis justificatif commun par id) ; sans pièce → colonnes vides. `tests/etats-fec.test.ts` (en-tête officiel 18 colonnes) + nouvelle suite `tests/fec-pieces.test.ts` (4 tests : pièce+date, pièce sans date, sans pièce, date invalide 400). Suite complète 367/367. Schéma : `datePiece` ajouté (db push ; historique de migrations à resynchroniser — point d'hygiène tracé) ; docs MCD/MPD màj) ; **2.9** (12/2026 : **chantier 2 `revue-chantiers.md` — filtrage `societeId` des journaux**) — `creerEcriture` (`compta.service.ts`) résout désormais le journal via la clé composite `societeId_code` (société de l'exercice), plus `findFirst` par code seul : une écriture ne peut plus être rattachée au journal d'une autre société à code identique. Erreur « Journal introuvable » explicite et neutre (ne révèle pas un journal homonyme ailleurs). Audit : seule autre requête `prisma.journal` (`GET /journaux`) déjà filtrée ; les filtres `journal: { code }` de `justification.service.ts` sont scopés par `exercice.societeId`/`exerciceId`. Nouvelle suite `tests/journaux-societe.test.ts` (4 tests, niveau service) : même code « OD » dans 2 sociétés → chaque écriture utilise le journal de SA société ; code propre à B (« ZX ») introuvable depuis A (reject + 0 écriture créée) ; code inexistant partout → introuvable. Test de régression validé (échoue sans le correctif : rattachement au journal de l'autre société). Suite complète 363/363 au vert) ; **2.8** (12/2026 : STD v2.9 — **revue sécurité `review.md` points 1-4** : nouvelle suite `tests/revue-securite.test.ts` (13 tests) — point 1 : `POST /api/v1/ecritures` avec `exerciceId` non numérique → 400, inexistant → 404, autre société → 403, nominal → 201 ; point 2 : login pose le cookie `compta_token` HttpOnly+SameSite=Strict, le cookie authentifie `/moi` sans header, logout l'efface, sans cookie ni header → 401 ; point 3 : `?token=` seul sur `.../SHINE/oauth/autoriser` → 401, header toujours accepté ; point 4 : round-trip chiffrer/dechiffrer, échec explicite si clé altérée, `cleChiffrementConfiguree` ; `tests/socle-comptable.test.ts` mis à jour (exercice inexistant 422→404) ; suite complète 359/359 au vert sur base vierge) ; **2.7** (12/2026 : SFD v1.21 / STD v2.8 — RAN de clôture d'année conservé mais exclu du cumulé + courbe trésorerie lissée avec solde d'ouverture — tests : `tests/cloture-annee.test.ts` (RAN 01/01/2023 présent, bilan cumulé 411 = 100 non doublé, filtre 2023 = solde d'ouverture ≥ 100) + `src/app/dashboard/dashboard.component.spec.ts` (3 tests : ouverture N-1, ouverture 0 sans historique, lissage Bézier) ; front 11/11) ; **2.6** (12/2026 : HIS-12 états clôturés valorisés (STD v2.7, SFD v1.20) — 5 tests `tests/etat-cloture.test.ts` : snapshot `etatCloture["2027"]` figé à la clôture avec soldes 6/7 hors soldation (707 = 700), CR/SIG de l'exercice verrouillé valorisés (595, via service et API), bilan avec 120 au passif (soldation conservée), `crComparatif` N+1 avec N-1=2027 valorisé depuis le snapshot, clôture manuelle 2022 (HIS-10) avec snapshot `["2022"]` + CR filtré 2022 = 85 malgré la soldation d'année) ; **2.5** (12/2026 : correctifs exports PDF États (STD v2.6, SFD v1.19) — 2 tests : `tests/etats-fec.test.ts` (CR comparatif N/N-1 sans filtre : écriture 2025 sur l'exercice 2026 restituée en colonne N-1, `anneeN1=2025`, 707 n1=300) et `tests/pdf.test.ts` (libellé long replié sur 2 Tj, aucune ligne de libellé ne dépasse la colonne % à x=400)) ; **2.4** (12/2026 : HIS-11 barème IS paramétrable (SFD v1.18) — 10 tests `tests/bareme-is.test.ts` : `calculIS` unitaire (barème défaut 15 %/42 500 €/25 %, tranches personnalisées avec plafond + reliquat, sélection par seuil de CA HT), persistance `tranchesISPourAnnee`/`definirTranchesIS` (défaut si vide, héritage années ultérieures, année antérieure inchangée), API `GET /api/v1/bareme-is` (parDefaut=true sans tranche), `PUT` 403 non-ADMINISTRATEUR, 422 tranche invalide, 200 + audit `MODIFICATION_BAREME_IS` + GET reflète, clôture d'année avec barème modifié (IS 18 € sur 100 € avec tranches 10 %/60 € puis 30 % au lieu de 15 € par défaut) ; suite complète au vert) ; **2.3** (12/2026 : HIS-10 clôture manuelle d'année — 5 tests `tests/cloture-annee.test.ts` (soldation 31/12/2022 + 120=75 après IS, RAN 01/01/2023 équilibré, aucun nouvel exercice, non verrouillé, 409 idempotent, 422 année vide, 403 SAISIE) + garde-fou dateCloture hors exercice (422) et re-clôture verrouillée (422) dans `tests/cloture.test.ts`) ; **2.2** (12/2026 : ORG-03 chargement manuel du guide — 5 tests `tests/organisation.test.ts` : HTML chargé + relu + tracé audit, TXT remplace, 400 vide, 422 image sans texte, 403 rôle SAISIE) ; **2.1** (12/2026 : exports États maquette 17 / SFD v1.15 HIS-08/09 — 12 tests `tests/exports-bilan.test.ts` (CSV multi-années défaut page+N-1, `annees=` explicite, PDF bilan, PDF Bilan+Résultat 2 sections, `theme=ete\|automne\|printemps` reproduit sur le PDF, thème invalide → hiver, 403 autre société) + 4 tests maquette 17 dans `tests/maquettes-v111.test.ts`) ; **2.0** (12/2026 : balance par défaut — classes 1–5 cumulées pluriannuelles, 6/7 limitées à l'année de l'exercice — 3 tests dans `tests/etats-fec.test.ts` : 261/164 2022 visibles par défaut, 707 2022 exclu, `annee=2022` filtre toutes classes, bilan cumulé) ; **1.9** (12/2026 : JUS-36 justification en masse livrée — `POST /api/v1/ecritures/justifier-selection` + bouton « Justifier la sélection » (écran Écritures), 2 tests ajoutés à `tests/justification.test.ts`) ; **1.8** (12/2026 : livraison du backlog STD §9 — suites `tests/justification.test.ts` (axe 13, 14 tests), `tests/organisation.test.ts` (8 tests), `tests/ecarts-corriges.test.ts` (DOC-06/07 + BAN-05, 3 tests), `tests/tableau-de-bord-avance.test.ts` (TRV-05, 3 tests) ; ECART-SCHEMA-JUS27 **levé** (colonne migrée) ; DOC-06/DOC-07 **corrigés** ; BAN-05 **vérifié livré** ; front : écrans 13/15/16, badges JUS, case JUS-27, cloche admin, Configuration dédoublonnée — build Angular OK) ; **1.7** (12/2026 : protection de l'environnement réel — SIREN **909130999** (SCI GAEL & ASEL) interdit dans tous les jeux de tests : base de test dédiée `file:./test.db` par défaut (vitest), garde-fou `tests/setup-global.ts` qui interrompt la suite si la base résolue contient cette société, test statique `tests/anonymisation.test.ts`, `reset-gael-asel.ts` et `test.db` ajoutés aux .gitignore, règle ajoutée au §5) ; **1.6** (12/2026 : analyse croisée CDC / SFD v1.11 / maquettes / MCD-MLD-MPD — références à jour (SFD v1.11, STD v1.8, maquettes 01–16) ; nouvel **axe 13 « Justification des écritures »** (JUS-01…35 + v1.11 JUS-26/27/28, routes cibles STD §9.1) avec tests cibles `tests/justification.test.ts` + contrôles maquettes v1.11 (ligne versement associé 455 et case JUS-27 sur la maquette 02 ; maquette 11 dédoublonnée : plus de « Paramètres société » / « Normes » / « Droits & rôles ») ; écarts tracés : DOC-10 **corrigé** (exonération versement associé 455 ajoutée au CDC §2.12), DOC-11 **corrigé** en SFD v1.12 (JUS-16/17), ECART-SCHEMA-JUS27 (modèles en avance sur `schema.prisma` — `exonerationJustificatif` à migrer, STD §9.1), DOC-09 **corrigé** en STD v1.7 ; 1.5 (12/2026 : fusion SFD §6.12+§6.14 — page unique « Organisation » STE+ORG, axe 12 màj, test h1 « Organisation ») ; 1.4 (12/2026 : axe 12 — tests de conformité de la maquette 15 « Organisation », `tests/maquettes-organisation.test.ts` (ORG-01…06 + RGAA de base)) ; 1.3 (12/2026 : ajout axe 3 OD-07/OD-08 — sélecteur compte pop-up formulaire OD + profils de régularisation prédéfinis) |
| **Références** | `cahier-des-charges.md` (CDC), `specifications-fonctionnelles-detaillees.md` (SFD **v1.21**), `maquettes/` (écrans 01–17), `docs/specifications-techniques-detaillees.md` (STD **v2.8**), `docs/modeles/` (MCD/MLD/MPD) |
| **Périmètre testé** | Application sur `main` : API Node/Express/Prisma (`app/api`) + front Angular (`app/web`) |
| **Outil** | Vitest + Supertest (API), build Angular en CI, RGAA manuel/assisté à tracer |

## 1. Stratégie de test

- Tests automatiques d'API (vitest/supertest, base SQLite seedée comme en CI) ; build front en CI ; tests RGAA manuels à tracer (hors CI).
- Base seedée : société démo, exercice 2026, plan PCG 2026, 5 journaux, `demo@compta.local / demo1234` (CLOTURE). Les suites créent leurs propres jeux et nettoient.
- `vitest.config.ts` force `fileParallelism: false` (SQLite mono-fichier).
- Écarts connus : `tests/ecarts-connus.test.ts` (tagués ECART-xx, réactivés quand corrigés).

## 2. Plan par grand axe

### Axe 1 — Socle comptable (SOC-01…07) → `tests/socle-comptable.test.ts`, `tests/api.test.ts`, `tests/cas-limites.test.ts`

- Nominaux : création OD multi-lignes équilibrée (201 BROUILLARD), validation (VALIDEE + empreinte), annulation (ANNULEE + OD inverse traçable), filtres, piste d'audit chaînée, auxiliaire/analytique.
- Limites : déséquilibre → 422, compte/journal/exercice inconnu → 422, exercice verrouillé → 422, ligne négative ou D+C → 422, double validation → 422, écriture validée non modifiable (PUT/PATCH → 404).
- Rôles (SOC-06) : SAISIE → 403 sur valider/annuler ; auto-validation autorisée pour VALIDATION/CLOTURE (décision produit 12/2026, tracé dans l'audit).
- **ECART-NUM corrigé** : numérotation par journal (séquences OD-xxxxx / BQ-xxxxx indépendantes) — testé dans `tests/banque.test.ts`.

### Axe 2 — Affectation bancaire (AFF-01…12, UC-RAP-01/02) → `tests/affectation.test.ts`, `tests/uc-rap.test.ts`

- Livré : import (avec `tiers`), zone en attente, règles + validation manuelle systématique, puce IA à la demande (jamais auto), contrepartie 512, affectation modifiable (AFF-08), sélection multi-lignes + validation groupée, **mêmes tiers** (AFF-09), **suggestion depuis document** (AFF-10/11), **ventilation propre par échéance** (AFF-12, UC-RAP-01 : 12 mois = 12 paires 164/6611 ; UC-RAP-02 : échéancier → 616), modifiable mois par mois (`lignesParFlux`), pièces sur la ligne (AFF-06/11).
- À préparer : rien côté AFF hors lettrage (axe banque).

### Axe 3 — OD (OD-01…08) → `tests/od.test.ts`

- Livré : OD libre (journal OD), annulation OD inverse (OD-04), **modèles récurrents** avec génération en brouillard modifiable + exécution des dus (OD-02), **régularisations guidées** CCA/PCA/FNP/FAE/TVA (OD-03), **puce IA formulaire OD** (OD-05).
- **OD-07 (sélecteur compte pop-up formulaire OD)** : le composant `ecriture-form` expose une modale de recherche de compte identique à AFF-14 (recherche n°/libellé, clavier ↑/↓/Entrée/Échap, max 50 résultats, auto-sélection si 1 seul). Test front : build Angular + test manuel du composant (recherche, navigation clavier, choix). Test API : `GET /api/v1/comptes?exerciceId=` renvoie la liste complète utilisée par la pop-up.
- **OD-08 (profils de régularisation prédéfinis)** : API — `GET /api/v1/profils-regularisation` (liste profils actifs, lignes parsées), `POST /api/v1/profils-regularisation` (création, 400 si nom/lignes manquants, 422 doublon nom), `DELETE /api/v1/profils-regularisation/:id` (désactivation, rôle VALIDATION/CLOTURE, 404 cross-société). Front — sélecteur de profil dans `ecriture-form` pré-remplit les lignes (comptes + sens), l'utilisateur ne saisit que montants + libellé ; section gestion des profils dans l'onglet OD (liste + création + suppression).

### Axe 4 — États, historique, clôture (HIS-01…06) → `tests/etats-fec.test.ts`, `tests/cloture.test.ts`

- Livré : balance, grand livre (tri chrono), FEC 18 colonnes AAAAMMJJ ; **compte de résultat par nature, bilan simplifié, SIG** (HIS-01) ; **comparaison N/N-k avec variations** (HIS-02, N = exercice en cours par défaut) ; clôture guidée (IS 695/444 25 %, soldation 6/7 → 120, verrouillage, **report à nouveau auto** → 119, HIS-03/06) ; **dérogation tracée** (motif + audit, HIS-04) ; exports FEC + **CSV + PDF** (HIS-05).

### Axe 5 — Connexion bancaire et justificatifs (SFD §6.5, BAN-01…12) → `tests/pieces.test.ts`, `tests/import-csv.test.ts` (livrés) + `tests/connexions-banques.test.ts` (15 tests actifs — connecteurs Qonto/Shine livrés)

- **Livré (dépôt manuel, mode dégradé BAN-08/12)** : `POST /api/v1/pieces` (corps binaire, un fichier par requête, ≤ 25 Mo), empreinte SHA-256 anti-doublon → **409 `DOUBLON`**, stockage local `data/pieces/<societeId>/<empreinte>`, indexation texte (txt/csv + extraction PDF textuel ; images → OCR IA non livré), rattachement flux (`fluxId`) ou écriture (`ecritureId`), `GET /pieces`, `GET /pieces/{id}` (+`texteExtrait`), `GET /pieces/{id}/fichier`, `POST /pieces/{id}/rattacher`, `DELETE /pieces/{id}` (rôle VALIDATION/CLOTURE), isolation cross-société (404/422), audit `DEPOT_PIECE`/`RATTACHEMENT_PIECE`/`SUPPRESSION_PIECE`. Encart « Justificatif(s) » multi-dépôt sur l'écran d'affectation (front Angular).
- **Livré (mode dégradé CDC §2.5 / SFD BAN-11)** : `POST /api/v1/flux/import-csv` — import d'un export bancaire annuel CSV (`;` + champs entre guillemets, montants format FR « 1 234,56 », dates JJ/MM/AAAA) : 201 si des lignes sont importées, 200 si tout est doublon, 400 body vide, 422 CSV illisible (colonnes requises manquantes), 401 sans token ; contrôle de doublons par **Transaction ID** et par **empreinte SHA-256** (IBAN|date|montant|libellé) → réimport idempotent ; montant signé (crédit > 0, sinon −débit) ; statut `A_AFFECTER` ; scoping par `societeId`. Tests : `tests/import-csv.test.ts` (13 tests : parseur unitaire, conversion, en-tête invalide, date invalide, 401/400/201/422, idempotence, JSON `{ contenu }`, liste `GET /api/v1/flux`, isolation multi-sociétés). Fixture `tests/fixtures/banque-exemple.csv` **entièrement anonymisé** (IBAN, UUID, fournisseurs, montants fictifs) : seules les données de structure sont commitées, jamais les lignes bancaires réelles.
- **Livré (connecteurs natifs Qonto / Shine)** : `GET /api/v1/connexions-bancaires` (liste QONTO/SHINE, jamais de secret), `PUT/DELETE /api/v1/connexions-bancaires/:fournisseur` (identifiants chiffrés AES-256-GCM au repos, rôle CLOTURE, service `BANQUE_<FOURNISSEUR>`), `POST .../tester` et `POST .../synchroniser` (fetch Qonto API 2.0 / Shine OAuth2, multi-comptes, anti-doublon par référence, montants signés, dates JJ/MM/AAAA) — 15 tests actifs dans `tests/connexions-banques.test.ts` (fetch mocké, aucune donnée réelle) ; **Shine par redirection OAuth2** : `GET .../SHINE/oauth/autoriser` (URL authorize + state chiffré), `GET .../SHINE/oauth/callback` (échange du code, token stocké chiffré, state consommé, 400 si state inconnu), synchro avec l'access token stocké — 5 tests dans `tests/oauth-shine.test.ts` (fetch mocké).
- **Livré (connexions déclaratives via agrégateur PSD2, clé API BANQUE en Configuration)** : connexions multi-comptes (BAN-01), SCA 90 j avec renouvellement + rappels (BAN-02), synchro manuelle du compte sélectionné avec anti-doublon 90 j (BAN-10), rapprochement à 3 temps avec alertes (BAN-06), virements internes détectés (BAN-07), import CSV annualisé (BAN-11, route `/api/v1/banque/import-csv` en complément de `/api/v1/flux/import-csv`) — routes `/api/v1/banque/*`, tests `tests/banque.test.ts`. **Reste** : connecteurs natifs Qonto/Shine (ECART-BAN-QONTO/SHINE), récupération auto des pièces (BAN-04), conservation 10 ans (BAN-09).

- **Axe 6 — Facturation électronique (FE-01…06)** : livré — `GET/POST /api/v1/factures`, `POST .../emettre|cycle|relancer|comptabiliser`, `POST /api/v1/fe/reception` (facture fournisseur → flux), `GET /api/v1/fe/conformite` ; couche d'adaptation PDP/PPF découplée (mock déterministe sans clé FACTURATION), cycle de vie DEPOSEE/REJETEE/LUE/ACCEPTEE, contrôles SIREN/mentions/TVA (FE-05), tests `tests/fe.test.ts`
- **Axe 7 — TVA (TVA-01…06)** : livré — `GET/PUT /api/v1/tva/parametre` (régime + date d'effet, TVA-01/03), `POST /api/v1/tva/declarations/calculer` (CA3/CA12 depuis la compta, TVA-04/05), `GET /api/v1/tva/declarations`, `POST .../:id/valider` ; franchise/non assujetti → mention art. 293 B, aucune déclaration (TVA-02/EDI-09), propagation factures (TVA-06), tests `tests/tva.test.ts`
- **Axe 8 — EDI fiscal (EDI-01…09)** : livré — `POST /api/v1/edi/liasses/generer` (exercice clôturé uniquement, liasse selon régime/type : 2065/2035/2044/2072 + 2050), contrôles de cohérence (EDI-03), `POST .../valider|envoyer|statut` (AR archivé, EDI-05/08), `GET .../export?format=edi|pdf` (mode dégradé EDI-06), `GET /api/v1/edi/calendrier` (échéances + rappels EDI-07, aucune TVA si désactivée EDI-09), tests `tests/edi.test.ts`
- **Axe 9 — Sécurité, rôles, Configuration (CFG-01…09)** → `tests/securite-roles-config.test.ts` + 2FA TOTP (RFC 6238, `POST /api/v1/auth/totp/init|activer|desactiver`, login exige le code si activée) : `tests/totp.test.ts`
- **Axe 11 — BAN-04/05/09** : récupération auto des pièces bancaires (`POST /api/v1/banque/connexions/:id/pieces`), OCR images via clé IA sinon mode dégradé tracé (`ocr.service.ts`), conservation 10 ans (`GET /api/v1/configuration/conservation`) — tests `tests/banque.test.ts`

- Login JWT, 401/403, rôles, clés AES-256-GCM jamais renvoyées (CFG-06), **statut des clés avec avertissement clé IA manquante** (DOC-07, `cles/statut`).

### Axe 10 — RGAA 4.1.2 AA (ACC-01…08) — transverse

- Maquettes conformes (skip link, focus visible, labels, `th scope`, contrastes mesurés, 4 visuels + switch). **Front Angular P2 livré : 13 écrans** (01 tableau de bord, 02 affectation, 03 OD, 04 états, 05 clôture, 06 historique, 07 banque, 08 FE, 09 TVA, 10 EDI, 11 configuration, 12 facturation clients, 14 déclaration d'accessibilité) + **4 visuels saisonniers** (sélection auto selon la date + switch persisté, `ThemeService` + `data-theme`). Tableaux `caption`/`th scope`, formulaires labellisés, `aria-live` sur les statuts, puces IA au clavier, skip link. Audit lecteur d'écran NVDA+Firefox / VoiceOver+Safari / zoom 200 % à tracer manuellement (maquette 14).

### Axe 12 — Page « Organisation » (SFD §6.12 v1.10 : famille unique ORG-01…06, ex-STE-01…05 supprimés — titre écran : Organisation) — conformité de la maquette → `tests/maquettes-organisation.test.ts`

- **Maquette statique `maquettes/15-organisation.html`** (page non livrée en front) vérifiée par tests automatisés (lecture de fichiers, aucune BDD) :
  - RGAA de base (ORG-06 / ACC-01…08) : doctype, `lang="fr"`, `<title>` unique, un seul `<h1>`, skip link `#contenu`, fil d'Ariane, `label for` sur chaque champ, `th scope="col"`, `<caption>` sur le tableau des rôles.
  - Titre de l'écran : un seul `<h1>` = « Organisation » (fusion STE + ORG).
  - ORG-01/02 : volet infos société avec champ SIREN/SIRET (récupération auto) et badge « vous » (utilisateur actif) ; ORG-01 : les 4 volets présents (informations société, guide de comptabilité interne, normes comptables, droits & rôles).
  - ORG-02 : volet guide **sans aucun champ d'édition** (`input`/`textarea`/`select` interdits dans la section) + avertissement « chaque année ».
  - ORG-03 : volet normes avec référentiels (ANC 2014-03, NF Z 42-020, art. 289 CGI) et les deux types de société.
  - ORG-04/05 : tableau des rôles listant les utilisateurs de la société (≥ 3 lignes), options SAISIE / VALIDATION / CLÔTURE, badge « vous » sur l'utilisateur courant, bouton « Enregistrer les rôles ».
  - Référencement de la maquette 15 dans `index.html` et `README.md`.
- **Livré (API + front)** : `GET /api/v1/organisation` (société + guide + normes + utilisateurs + moi), `GET /api/v1/utilisateurs` (filtré par `societeId` du JWT), `PUT /api/v1/utilisateurs/{id}/role` (rôle CLÔTURE requis + même société + pas son propre rôle, 403 sinon, tracé `CHANGEMENT_ROLE`) ; migration `statut` EN_ATTENTE/ACTIF/REFUSE sur `Utilisateur` ; front : écran **Organisation** (route `/organisation`), cloche administrateur (compteur + valider/refuser), auto-enregistrement et mot de passe oublié sur l'écran de connexion. Tests : `tests/organisation.test.ts` (8 tests).
- **v1.11 (dédoublonnage)** : contrôles maquette à ajouter — `maquettes/11-configuration.html` ne contient plus « Paramètres société », « Normes comptables » ni « Droits & rôles » (renvoi vers `15-organisation.html`) ; `maquettes/15-organisation.html` mention « seule page » ; `maquettes/index.html` + `README.md` à jour. Suite cible : `tests/maquettes-configuration.test.ts`.

### Axe 13 — Justification des écritures (SFD §6.14 : JUS-01…35 + v1.11 JUS-26/27/28 + v1.12 JUS-16/17) → `tests/justification.test.ts` (**livré**, 14 tests)

- **Livré** : recalcul RG9 (`services/justification.service.ts`, hooks création/modification écriture, dépôt/rattachement/suppression pièce, affectation flux) avec les 3 conditions d'exonération (journal ≠ BQ, ligne au **455** JUS-26, `exonerationJustificatif` JUS-27) ; `GET /ecritures?justification=` (JUS-13) ; `PUT /ecritures/:id/exoneration` (tracé `EXONERATION_JUSTIFICATIF`) ; `GET /pieces/:id/ecritures` + `POST /pieces/:id/ecritures` (JUS-16/25, audit `RATTACHEMENT_PIECE_COMMUNE`) ; `GET /pieces?tri=exercice,date` (JUS-16) ; `GET /justificatifs/compteurs` (JUS-32) ; lots `GET/POST /justificatifs/lots` + `POST .../transmettre` (JUS-30/34) ; avertissement validation JUS-35 ; contrôle clôture JUS-33 (ALERTE/BLOQUANT via `Societe.controleClotureJustificatifs`). Front : badges sur Écritures/Affectation, filtre JUS-13, case JUS-27 sur l'écran Affectation.
- **Cibles API (STD v1.8 §9.1)** : recalcul RG9 (rattachement pièce + création/modification des lignes) avec les 3 conditions d'exonération (journal ≠ BQ ; ligne au compte **455** JUS-26 ; `exonerationJustificatif = vrai` JUS-27) ; `GET /api/v1/ecritures?justification=NON_JUSTIFIEE` (JUS-13) ; `PUT /api/v1/ecritures/{id}/exoneration` (tracé audit, JUS-27) ; sélecteur `GET /api/v1/pieces?categorie=JUSTIFICATIF_COMMUN` + rattachement one-to-many `PieceEcriture` (JUS-24/25, audit `RATTACHEMENT_PIECE_COMMUNE`) ; échéancier + alertes (JUS-22) ; lots de transmission (JUS-30/31/34) ; compteurs `GET /api/v1/justificatifs/compteurs` (JUS-32) ; avertissements validation (JUS-35) et clôture (JUS-33), OD et versements 455 exclus.
- **Migration** : `exonerationJustificatif BOOLEAN NOT NULL DEFAULT false` sur `Ecriture` (ECART-SCHEMA-JUS27 — modèles MCD/MLD/MPD déjà à jour, schéma à migrer à la livraison).
- **Contrôles maquettes (v1.11)** : `maquettes/02-affectation-bancaire.html` contient la ligne « VERSEMENT ASSOCIÉ » au compte 455 avec badge « Exonérée (versement associé → 455) » (JUS-28) et la case « Exonérer manuellement cette écriture » (JUS-27).

## 3. Incohérences et écarts constatés

### 3.1 Documentaires (CDC/SFD/maquettes)

| ID | État |
|---|---|
| DOC-01/02/03/05/08 | Corrigés en SFD v1.1 (AFF-08…12, UC-RAP, BAN-10…12, CFG-08/09, HIS-02 N en cours). |
| DOC-04 | Formulaire 2044 (SCI à l'IR) ajouté au périmètre EDI axe 8 — livraison P2. |
| DOC-06 | Multi-versions du plan PCG selon date d'ouverture : **ouvert** (seed = plan 2026 uniquement). |
| DOC-07 | Clé IA « obligatoire » (CFG-02) : statut exposé (`cles/statut`) + indicateur `ia` = `mock` ou `api` ; contrôle bloquant à renforcer. |

### 3.2 Code — `tests/ecarts-connus.test.ts`

### 3.1 Entre le CDC, les SFD et les maquettes

| ID | Incohérence | Détail |
|---|---|---|
| DOC-01 | IDs de traçabilité fantômes | Corrigé en SFD v1.1 : AFF-08…12, UC-RAP-01/02, BAN-10…12 et CFG-08/09 y sont désormais définis. |
| DOC-02 | Contrainte « IA à la demande » | Corrigé en SFD v1.1 (AFF-03) ; respecté par le code (suggestion sur appel explicite uniquement, testé). |
| DOC-03 | Comparaison N en cours | Corrigé en SFD v1.1 (HIS-02 inclut l'année en cours). |
| DOC-04 | Formulaire 2044 | CDC §1.4 : SCI à l'IR → déclaration **2044**. Ajouté à l'axe 8 (EDI) ci-dessus ; écarts code à livrer en P2. |
| DOC-05 | `typeSociete` | Ajouté à la SFD v1.1 (CFG-08) ; présent dans le schéma Prisma. |
| DOC-06 | Version du plan selon l'exercice | **Corrigé** : `fichierPlanPour(annee)` dans `prisma/seed/socle.ts` — fallback sur la version disponible la plus proche, `planVersion` tracé sur l'exercice (test `ecarts-corriges.test.ts`). |
| DOC-07 | Clé IA « obligatoire » | **Corrigé** : paramètre transverse `cleIaBloquante` (Configuration) — si actif et aucune clé IA, les routes de puce IA répondent 422 `CLE_IA_MANQUANTE` (test `ecarts-corriges.test.ts`). |
| DOC-09 | STD vs code | **Corrigé en STD v1.7** : `POST /api/v1/flux/import-csv` et `GET /api/v1/health` documentés comme livrés ; 2FA TOTP documentée `init` / `activer` / `desactiver` (conforme au code). |
| DOC-10 | CDC §2.12 vs SFD v1.11 | **Corrigé** : l'exonération du justificatif pour les versements d'associés vers le compte courant **455** (détection auto + dérogation manuelle tracée, badge « exonérée (versement associé → 455) », exclusions filtre/contrôles) a été ajoutée au CDC §2.12, en cohérence avec SFD v1.11 JUS-26/27/28, maquette 02 et MCD/MLD/MPD (RG9). |
| DOC-11 | CDC §2.12 vs SFD §6.14 | **Corrigé en SFD v1.12** : JUS-16 (lien bidirectionnel pièce↔écritures + classement par exercice et ordre chronologique) et JUS-17 (pièce volontaire sur écriture exonérée, état `EXONEREE` inchangé) ajoutés au §6.14 ; cibles API tracées en STD v1.9 §9.1. |
| ECART-SCHEMA-JUS27 | Modèles vs `schema.prisma` | **Levé** : `Ecriture.exonerationJustificatif` migré dans `schema.prisma` (livraison axe 13) ; MCD/MLD/MPD et schéma à nouveau ensemble (convention AGENTS.md respectée). Nouveaux modèles livrés : `LotTransmission` (JUS-30), `JetonReinitialisation` (AUT-04/05), `Utilisateur.statut` (AUT-01), champs `Societe.controleClotureJustificatifs` / `cleIaBloquante`, relation explicite `FluxBancaire.ecriture`. |
| DOC-08 | CSV annualisé | CDC §2.5 prévoit le chargement d'exports CSV annualisés en mode dégradé ; SFD v1.1 BAN-11 le reprend. La maquette 07 couvre les deux. **Livré côté API** (`POST /api/v1/flux/import-csv`, tests `import-csv.test.ts`) ; testé aussi contre un vrai export annualisé (23 lignes) en local, données non commitées. |

### 3.2 Entre les exigences et le code (`main`) — testés dans `tests/ecarts-connus.test.ts`

| ID | Écart | État |
|---|---|---|
| ECART-ISO-01…04 | Filtrage multi-sociétés | **CORRIGÉ** (403 cross-société), tests réactivés. |
| ECART-FEC-01/02 | FEC : date AAAAMMJJ + 18 colonnes NF Z 42-020 | **CORRIGÉ**, tests réactivés. |
| ECART-TRI-01 | Grand livre trié chronologiquement | **CORRIGÉ**, test réactivé. |
| ECART-SOC-06 | Auto-validation désormais autorisée (créateur = validateur accepté) | **ASSOUPLI** (décision produit 12/2026), test inversé. |
| ECART-OD-04 | Annulation par OD inverse traçable | **CORRIGÉ**, test réactivé. |
| ECART-CFG | Clés API AES-256-GCM au repos, JWT_SECRET sans fallback | **CORRIGÉ**, test ajouté. |
| ECART-NUM | Numérotation par exercice global, pas de séquence **par journal** | **CORRIGÉ** — séquence par journal (count filtré par code journal), testé dans `tests/banque.test.ts`. |
| ECART-BAN-QONTO / ECART-BAN-SHINE | Connexions bancaires réelles Qonto et Shine (BAN-01/02/03/10) non livrées | **CORRIGÉ** — connecteurs natifs livrés, 15 tests réactivés et verts (`tests/connexions-banques.test.ts`). |

**Vérification conformité maquette 15 Organisation : `npx vitest run tests/maquettes-organisation.test.ts` → 9 passed, 0 failed (9 tests, dont assertion h1 « Organisation »).**

## 4. Exécution

```bash
cd app/api
npx prisma generate && npx prisma db push --skip-generate && npm run prisma:seed
npm test   # vitest run
```

Résultat constaté sur `main` (sha 0a3a401) : **68 passed, 0 failed** (7 suites). Branche pièces : **76 passed** (8 suites, +8 tests pièces).
**Vérification de cohérence du 05/12 sur `main` (sha f4476e9, 11 suites) : 99 passed, 15 skipped, 0 failed** — les 15 skippés = `tests/connexions-banques.test.ts` (ECART-BAN-QONTO/SHINE). PR #23 (AFF-09/10/12, UC-RAP-01/02) : 10 tests `uc-rap.test.ts` OK.
**Branche banque/lettrage (BAN-01…12 + connecteurs Qonto/Shine, AFF-04 lettrage, ECART-NUM, DOC-07) : 148 passed, 0 skipped, 0 failed (14 suites)** — dont 15 tests `connexions-banques.test.ts` réintégrés (ECART-BAN-QONTO/SHINE levé).
**Branche P2 back (TVA/FE/EDI/2FA/BAN-04-05-09) : 177 passed, 0 skipped, 0 failed (18 suites)** — +29 tests (`tva/fe/edi/totp.test.ts`). **Branche P2 front** : build Angular production OK (13 écrans + thèmes saisonniers + switch).
Commit import CSV (sha 1e6ffed) : **+13 tests** (`tests/import-csv.test.ts`, 13/13 OK en local contre `main` + route). Validation croisée sur export bancaire réel annualisé (fichier local, non commité) : 23 lignes → 23 importées / 0 doublon au 1er passage, puis 0 importée / 23 doublons au 2e passage (idempotence confirmée).

## 5. Analyser les suites de tests et les jeux de données (aliasés / anonymisés)

### Où trouver les suites et les données

| Élément | Emplacement | Rôle |
| --- | --- | --- |
| Suites de tests | `app/api/tests/*.test.ts` (18 suites) | une suite par axe fonctionnel (socle, banque, OD, TVA, FE, EDI, pièces, sécurité…) |
| Fixtures | `app/api/tests/fixtures/` (ex. `banque-exemple.csv`, 6 lignes fictives) | jeux d'entrée des tests d'import |
| Seed | `app/api/prisma/seed/seed.ts` + `pcg-2026.csv` | base de démo : société, exercice 2026, plan PCG, 5 journaux, flux fictifs |
| Helpers | `app/api/tests/helpers.ts` | création de la société de test et du compte `test@compta.local` |
| Config | `app/api/vitest.config.ts` | `fileParallelism: false` (SQLite mono-fichier) |

### Lancer / analyser une suite

```bash
cd app/api
npm test                                  # toutes les suites (vitest run)
npx vitest run tests/od.test.ts           # une seule suite
npx vitest run --reporter=verbose         # détail test par test
```

### Règle d'anonymisation des jeux de données (obligatoire)

Tous les jeux de test commités doivent rester **aliasés et anonymisés** :

- SIREN de test uniquement : `000000000`, `000000001` — jamais de vrai SIREN.
- Emails de test en `*.local` : `demo@compta.local`, `test@compta.local`.
- IBAN fictif : `FR76 0000 0000 0000 0000 0000 000` (format valide, compte inexistant).
- Contreparties fictives : « Fournisseur Exemple A/B/C… », « Client Exemple C », « Banque Exemple ».
- Identifiants de transaction au format UUID de test : `00000000-0000-4000-8000-…`.
- **Interdit** : commiter un export bancaire réel, une pièce réelle, un nom/email/IBAN réel. Les validations croisées sur données réelles se font en local, fichier non commité (ex. ci-dessus §4).
- **Environnement réel protégé** : le SIREN **909130999** (SCI GAEL & ASEL, environnement réel de l'exploitant) est **interdit dans tous les jeux de tests commités**. Protections en place :
  - `app/api/prisma/seed/reset-gael-asel.ts` (seul fichier contenant ce SIREN) est **exclu du dépôt via .gitignore** — ne jamais le commiter ;
  - les tests tournent par défaut sur une **base dédiée** `file:./test.db` (`vitest.config.ts` ; en CI `DATABASE_URL` est fixé explicitement), jamais sur `dev.db` qui peut contenir l'environnement réel (`test.db` gitignoré) ;
  - **garde-fou** `tests/setup-global.ts` (vitest `globalSetup`) : si la base résolue contient la société au SIREN 909130999, toute la suite est interrompue avant exécution ;
  - test statique `tests/anonymisation.test.ts` : aucun fichier de `tests/` (fixtures inclus) ni les seeds commités ne doit contenir ce SIREN.
