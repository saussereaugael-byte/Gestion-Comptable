# Plan de tests — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | 1.1 |
| **Références** | `cahier-des-charges.md` (CDC), `specifications-fonctionnelles-detaillees.md` (SFD v1.1), `maquettes/` (écrans 01–14), `docs/specifications-techniques-detaillees.md` |
| **Périmètre testé** | Application livrée sur `main` : API Node/Express/Prisma (`app/api`) + front Angular (`app/web`) |
| **Outil** | Vitest + Supertest (API), Karma/Jasmine (front), exécution CI via `.github/workflows/ci.yml` |

## 1. Stratégie de test

- **Niveaux** : tests automatiques d'API (vitest/supertest, base SQLite seedée comme en CI) pour le socle comptable et les exigences transverses ; tests de build front en CI ; tests RGAA manuels/assistés à tracer (hors CI automatique).
- **Données** : base seedée (`prisma db push` + `prisma:seed`) : société démo, exercice 2026, plan PCG 2026, 5 journaux, utilisateur `demo@compta.local / demo1234` (rôle CLOTURE). Les suites créent leurs propres utilisateurs/sociétés de test et les nettoient.
- **Isolation** : `vitest.config.ts` force `fileParallelism: false` (SQLite mono-fichier).
- **Cas nominaux et cas limites** : chaque axe ci-dessous liste les cas nominaux et les cas limites. Les cas limites sont regroupés dans `app/api/tests/cas-limites.test.ts`.
- **Écarts connus** : les exigences du CDC/SFD non encore satisfaites sont codifiées dans `app/api/tests/ecarts-connus.test.ts` (tagués `ECART-xx`) ; les écarts corrigés y sont réactivés.

## 2. Plan par grand axe

### Axe 1 — Socle comptable (SFD §6.1, SOC-01…07) → `tests/socle-comptable.test.ts`

- **Nominaux** : création d'écriture OD multi-lignes équilibrée → 201 `BROUILLARD`, origine `MANUELLE` par défaut, numéro `OD-xxxxx` ; validation → `VALIDEE` + empreinte SHA-256 (64 hex) ; annulation d'une validée → `ANNULEE` (+ OD inverse traçable) ; filtre des écritures par exercice/statut ; piste d'audit (actions tracées, empreintes chaînées distinctes) ; auxiliaire et analytique conservés sur les lignes.
- **Limites/erreurs** : écriture déséquilibrée → 422 ; compte inconnu du plan → 422 ; journal inconnu → 422 ; exercice inexistant → 422 ; **exercice verrouillé → 422** (HIS-04) ; ligne négative → 422 ; ligne débit+crédit positifs → 422 ; double validation → 422 ; annulation d'un brouillard → 422 ; **écriture validée non modifiable** (PUT/PATCH → 404, libellé inchangé).
- **Rôles (SOC-06)** : utilisateur SAISIE → 403 sur valider/annuler, mais peut saisir ; anti auto-validation (créateur ≠ validateur).

### Axe 2 — Affectation bancaire (SFD §6.2, AFF-01…12, UC-RAP-01/02) → `tests/affectation.test.ts` + `tests/uc-rap.test.ts`

- **Livré** : import de flux (avec déduction du `tiers`), liste filtrée par statut (zone « en attente » AFF-04), règles automatiques avec **validation manuelle systématique** (AFF-02), puce IA **à la demande uniquement** (AFF-03), contrepartie auto 512 (AFF-05), affectation ligne à ligne modifiable avant validation (AFF-08), sélection multi-lignes + validation groupée en un seul acte, rattachement de pièces justificatives sur la ligne (AFF-06/11, voir axe 5).
- **Livré (UC-RAP)** : sélection « même fournisseur, créancier ou client » (AFF-09, `GET /flux/memes-tiers`), « Suggérer l'affectation » depuis un ou N documents déposés (AFF-10/11, `POST /flux/suggestion-document`), **ventilation propre par échéance** lue dans le tableau d'amortissement (AFF-12, UC-RAP-01 : 12 mois = 12 paires 164/6611 distinctes ; UC-RAP-02 : échéancier simple → charge 616), modifiable mois par mois avant validation (`lignesParFlux`).
- **À préparer** : lettrage bancaire (AFF-04).
- **À tracer** : AFF-07 (affectation + pièce en < 30 s) = test de performance manuel.

### Axe 3 — Opérations diverses (SFD §6.3, OD-01…05)

- Couvert via le journal OD (création multi-lignes, équilibrage, annulation par OD inverse — OD-01/04). OD récurrentes/régularisation guidées/puce IA formulaire : à livrer (OD-02/03/05).

### Axe 4 — États, historique et FEC (SFD §6.3/§6.4, SOC-03, HIS-01…06) → `tests/etats-fec.test.ts`

- **Nominaux** : balance et grand livre **uniquement sur écritures VALIDEE**, solde = débit − crédit, tri chronologique réel, grand livre avec solde cumulé et filtre par compte ; export FEC téléchargeable (`FEC_<exercice>.txt`), en-tête 18 colonnes NF Z 42-020, date AAAAMMJJ, montants en format français (`250,00`), CRLF, brouillard exclu.
- **Limites** : compte absent de la balance si seule écriture brouillard ; FEC d'un exercice sans écriture validée = en-tête seul.
- **Non livré** : comparaison N/N-1/N-2 avec SIG (HIS-02), report à nouveau auto (HIS-03), dérogation tracée (HIS-04), clôture guidée + IS (HIS-06), exports PDF/tableur (HIS-05).

### Axe 5 — Connexion bancaire et justificatifs (SFD §6.5, BAN-01…12) → `tests/pieces.test.ts`, `tests/import-csv.test.ts` (livrés) + `tests/connexions-banques.test.ts` (skippé, ECART-BAN-QONTO/SHINE)

- **Livré (dépôt manuel, mode dégradé BAN-08/12)** : `POST /api/v1/pieces` (corps binaire, un fichier par requête, ≤ 25 Mo), empreinte SHA-256 anti-doublon → **409 `DOUBLON`**, stockage local `data/pieces/<societeId>/<empreinte>`, indexation texte (txt/csv + extraction PDF textuel ; images → OCR IA non livré), rattachement flux (`fluxId`) ou écriture (`ecritureId`), `GET /pieces`, `GET /pieces/{id}` (+`texteExtrait`), `GET /pieces/{id}/fichier`, `POST /pieces/{id}/rattacher`, `DELETE /pieces/{id}` (rôle VALIDATION/CLOTURE), isolation cross-société (404/422), audit `DEPOT_PIECE`/`RATTACHEMENT_PIECE`/`SUPPRESSION_PIECE`. Encart « Justificatif(s) » multi-dépôt sur l'écran d'affectation (front Angular).
- **Livré (mode dégradé CDC §2.5 / SFD BAN-11)** : `POST /api/v1/flux/import-csv` — import d'un export bancaire annuel CSV (`;` + champs entre guillemets, montants format FR « 1 234,56 », dates JJ/MM/AAAA) : 201 si des lignes sont importées, 200 si tout est doublon, 400 body vide, 422 CSV illisible (colonnes requises manquantes), 401 sans token ; contrôle de doublons par **Transaction ID** et par **empreinte SHA-256** (IBAN|date|montant|libellé) → réimport idempotent ; montant signé (crédit > 0, sinon −débit) ; statut `A_AFFECTER` ; scoping par `societeId`. Tests : `tests/import-csv.test.ts` (13 tests : parseur unitaire, conversion, en-tête invalide, date invalide, 401/400/201/422, idempotence, JSON `{ contenu }`, liste `GET /api/v1/flux`, isolation multi-sociétés). Fixture `tests/fixtures/banque-exemple.csv` **entièrement anonymisé** (IBAN, UUID, fournisseurs, montants fictifs) : seules les données de structure sont commitées, jamais les lignes bancaires réelles.
- **En attente de livraison (ECART-BAN-QONTO / ECART-BAN-SHINE)** : connexions bancaires réelles **Qonto** et **Shine** (BAN-01/02/03/10) — 15 cas de tests prêts dans `tests/connexions-banques.test.ts`, passés en `it.skip` en attendant la feature (fetch mocké, aucun vrai identifiant) : liste des fournisseurs, identifiants chiffrés AES-256-GCM au repos, test de connexion, synchro multi-comptes 90 j avec anti-doublon, isolation multi-sociétés.
- **À préparer** : synchro manuelle du compte sélectionné (BAN-10), PSD2/SCA 90 j (BAN-01/02), récupération auto des pièces bancaires (BAN-04), rapprochement à 3 temps avec alerte d'écart (BAN-06), virements internes (BAN-07), conservation 10 ans (BAN-09).

### Axe 6 — Facturation électronique (SFD §6.6, FE-01…06) — P2

- Non livré. Cas à préparer : cycle de vie (déposée/rejetée/lue/acceptée), contrôles SIREN/SIRET et mentions obligatoires avant émission, cohérence avec le régime TVA (FE-06), couche d'adaptation découplée (FE-01).

### Axe 7 — TVA activable/désactivable (SFD §6.7, TVA-01…06) — P2

- Non livré (champ `regimeTva` en base). Cas à préparer : mode désactivé = aucune ventilation demandée, mention « TVA non applicable, art. 293 B du CGI », aucune déclaration générée ; réactivation avec prise d'effet à date choisie ; CA3/CA12 selon régime ; propagation de bout en bout (TVA-06).

### Axe 8 — EDI fiscal annuel (SFD §6.9, EDI-01…09) — P2

- Non livré. Cas à préparer : génération sans ressaisie depuis l'exercice clôturé, contrôles de cohérence (total bilan, résultat), formulaires 2050–2059/2033/2065/2035/2042/2044/2058-A…G/2072, accusé de réception archivé, mode dégradé PDF/EDI, aucun formulaire TVA si TVA désactivée (EDI-09).

### Axe 9 — Sécurité, rôles et Configuration (SFD §6.8, CFG-01…09, SOC-06) → `tests/securite-roles-config.test.ts`

- **Nominaux** : login OK (JWT), `/moi`, lecture des référentiels (société, exercices, plan PCG 2026 complet, 5 journaux BQ/CA/AC/VE/OD).
- **Limites/erreurs** : mauvais mot de passe / email inconnu → 401 ; login sans champs → 400 ; sans token → 401 ; token invalide → 401 `TOKEN_INVALID` ; rôle SAISIE → 403 sur les clés ; clé sans valeur → 400 ; upsert d'une clé sans doublon.
- **Confidentialité (CFG-06)** : la valeur d'une clé n'est **jamais** renvoyée (ni en clair, ni chiffrée) et n'apparaît pas dans le journal d'audit ; stockage AES-256-GCM au repos (ECART-CFG corrigé).

### Axe 10 — Accessibilité RGAA 4.1.2 AA (SFD §6.11, ACC-01…08) — P1 transverse

- Front : maquettes conformes (skip link, focus visible, `label for`, `th scope`, contrastes mesurés, 4 visuels saisonniers + switch). Tests auto front à renforcer (Karma) : un seul `h1`, `lang="fr"`, titres uniques, puces IA actionnables au clavier. Audit lecteur d'écran / zoom 200 % à tracer manuellement (déclaration d'accessibilité, maquette 14).

### Axe 11 — Cas limites transverses → `tests/cas-limites.test.ts`

- Tolérance d'équilibrage : écart 0,004 accepté, **0,005 accepté (borne incluse)**, 0,01 refusé.
- Ligne 0/0 acceptée (comportement limite documenté).
- Numérotation : numéros uniques et croissants par exercice.
- Origine explicite (`BANQUE`) persistée.

## 3. Incohérences et écarts constatés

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
| ECART-SOC-06 | Anti auto-validation (créateur ≠ validateur) | **CORRIGÉ**, test réactivé. |
| ECART-OD-04 | Annulation par OD inverse traçable | **CORRIGÉ**, test réactivé. |
| ECART-CFG | Clés API AES-256-GCM au repos, JWT_SECRET sans fallback | **CORRIGÉ**, test ajouté. |
| ECART-NUM | Numérotation par exercice global, pas de séquence **par journal** | **OUVERT** — à corriger (prévu PR banque/lettrage). |
| ECART-BAN-QONTO / ECART-BAN-SHINE | Connexions bancaires réelles Qonto et Shine (BAN-01/02/03/10) non livrées | **OUVERT** — 15 tests prêts et skippés dans `tests/connexions-banques.test.ts`. |

## 4. Exécution

```bash
cd app/api
npx prisma generate && npx prisma db push --skip-generate && npm run prisma:seed
npm test   # vitest run
```

Résultat constaté sur `main` (sha 0a3a401) : **68 passed, 0 failed** (7 suites). Branche pièces : **76 passed** (8 suites, +8 tests pièces).
**Vérification de cohérence du 05/12 sur `main` (sha f4476e9, 11 suites) : 99 passed, 15 skipped, 0 failed** — les 15 skippés = `tests/connexions-banques.test.ts` (ECART-BAN-QONTO/SHINE). PR #23 (AFF-09/10/12, UC-RAP-01/02) : 10 tests `uc-rap.test.ts` OK.
Commit import CSV (sha 1e6ffed) : **+13 tests** (`tests/import-csv.test.ts`, 13/13 OK en local contre `main` + route). Validation croisée sur export bancaire réel annualisé (fichier local, non commité) : 23 lignes → 23 importées / 0 doublon au 1er passage, puis 0 importée / 23 doublons au 2e passage (idempotence confirmée).
