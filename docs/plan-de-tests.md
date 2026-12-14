# Plan de tests — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | 1.5 (12/2026 : fusion SFD §6.12+§6.14 — page unique « Organisation » STE+ORG, axe 12 màj, test h1 « Organisation ») ; 1.4 (12/2026 : axe 12 — tests de conformité de la maquette 15 « Organisation », `tests/maquettes-organisation.test.ts` (ORG-01…06 + RGAA de base)) ; 1.3 (12/2026 : ajout axe 3 OD-07/OD-08 — sélecteur compte pop-up formulaire OD + profils de régularisation prédéfinis) |
| **Références** | `cahier-des-charges.md` (CDC), `specifications-fonctionnelles-detaillees.md` (SFD v1.1), `maquettes/` (écrans 01–15), `docs/specifications-techniques-detaillees.md` (STD v1.2) |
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
- **À livrer côté front/API** (SFD §6.14, STD v1.5 — routes cibles non livrées) : `GET /api/v1/organisation`, `GET /api/v1/utilisateurs` (filtré par `societeId` du JWT), `PUT /api/v1/utilisateurs/{id}/role` (rôle CLÔTURE requis + même société, 403 sinon, tracé `audit_log`).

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
| DOC-06 | Version du plan selon l'exercice | SFD §2.1 : plan PCG selon la date d'ouverture. Le seed ne contient que le **plan 2026** ; aucune gestion multi-versions n'existe. |
| DOC-07 | Clé IA « obligatoire » | SFD CFG-02 dit clé IA obligatoire ; l'API accepte l'absence de clé sans contrôle. |
| DOC-09 | STD vs code | `docs/specifications-techniques-detaillees.md` documente `POST /api/v1/auth/totp` (non livré — champ `totpSecret` seul en schéma) et ne documente pas `POST /api/v1/flux/import-csv` ni `GET /api/v1/health` (livrés). |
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
