# Plan de tests — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | 1.0 |
| **Références** | `cahier-des-charges.md` (CDC), `specifications-fonctionnelles-detaillees.md` (SFD v1.0), `maquettes/` (écrans 01–14), `docs/specifications-techniques-detaillees.md` |
| **Périmètre testé** | MVP livré sur `main` : API Node/Express/Prisma (`app/api`) + front Angular (`app/web`) |
| **Outil** | Vitest + Supertest (API), Karma/Jasmine (front), exécution CI via `.github/workflows/ci.yml` |

## 1. Stratégie de test

- **Niveaux** : tests automatiques d'API (vitest/supertest, base SQLite seedée comme en CI) pour le socle comptable et les exigences transverses ; tests de build front en CI ; tests RGAA manuels/assistés à tracer (hors CI automatique).
- **Données** : base seedée (`prisma db push` + `prisma:seed`) : société démo, exercice 2026, plan PCG 2026 (861 comptes), 5 journaux, utilisateur `demo@compta.local / demo1234` (rôle CLOTURE). Les suites créent leurs propres utilisateurs/sociétés de test et les nettoient.
- **Isolation** : `vitest.config.ts` force `fileParallelism: false` (SQLite mono-fichier).
- **Cas nominaux et cas limites** : chaque axe ci-dessous liste les cas nominaux (fonctionnement attendu) et les cas limites (valeurs frontières, états interdits, erreurs). Les cas limites sont regroupés dans `app/api/tests/cas-limites.test.ts`.
- **Écarts connus** : les exigences du CDC/SFD non encore satisfaites par le MVP sont codifiées dans `app/api/tests/ecarts-connus.test.ts` en tests **désactivés** (`it.skip`) tagués `ECART-xx` ; ils passent à `it` quand le correctif est livré.

## 2. Plan par grand axe

### Axe 1 — Socle comptable (SFD §6.1, SOC-01…07) → `tests/socle-comptable.test.ts`

- **Nominaux** : création d'écriture OD multi-lignes équilibrée → 201 `BROUILLARD`, origine `MANUELLE` par défaut, numéro `OD-xxxxx` ; validation → `VALIDEE` + empreinte SHA-256 (64 hex) ; annulation d'une validée → `ANNULEE` ; filtre des écritures par exercice/statut ; piste d'audit (actions tracées, empreintes chaînées distinctes) ; auxiliaire et analytique conservés sur les lignes.
- **Limites/erreurs** : écriture déséquilibrée → 422 ; compte inconnu du plan → 422 ; journal inconnu → 422 ; exercice inexistant → 422 ; **exercice verrouillé → 422** (HIS-04) ; ligne négative → 422 ; ligne débit+crédit positifs → 422 ; double validation → 422 ; annulation d'un brouillard → 422 ; **écriture validée non modifiable** (PUT/PATCH → 404, libellé inchangé).
- **Rôles (SOC-06)** : utilisateur SAISIE → 403 sur valider/annuler, mais peut saisir.

### Axe 2 — Affectation bancaire (SFD §6.2, AFF-01…12, UC-RAP-01/02) → `tests/affectation.test.ts`

- **Livré** : import de flux, liste filtrée par statut (zone « en attente » AFF-04), règles automatiques avec **validation manuelle systématique** (AFF-02), puce IA **à la demande uniquement** (AFF-03), contrepartie auto 512 (AFF-05), affectation ligne à ligne modifiable avant validation (AFF-08), sélection multi-lignes + validation groupée en un seul acte, rattachement de pièces justificatives sur la ligne (AFF-06/11, voir axe 5).
- **À préparer** : sélection par critère « même fournisseur/créancier/client » (AFF-09), « Suggérer l'affectation » depuis un document déposé (AFF-10), ventilation propre par échéance mensuelle lue dans un tableau d'amortissement (AFF-12, UC-RAP-01/02), lettrage bancaire (AFF-04).
- **À tracer** : AFF-07 (affectation + pièce en < 30 s) = test de performance manuel.

### Axe 3 — Opérations diverses (SFD §6.3, OD-01…04)

- Couvert via le journal OD (création multi-lignes, équilibrage en temps réel, annulation — voir ECART-OD-04). OD récurrentes/régularisation : non livrées, à tester à la livraison (modèles modifiables avant validation, OD-02).

### Axe 4 — États, historique et FEC (SFD §6.3/§6.4, SOC-03, HIS-01…06) → `tests/etats-fec.test.ts`

- **Nominaux** : balance et grand livre **uniquement sur écritures VALIDEE**, solde = débit − crédit, grand livre avec solde cumulé et filtre par compte ; export FEC téléchargeable (`FEC_<exercice>.txt`), en-tête 18 colonnes NF Z 42-020, date AAAAMMJJ, montants en format français (`250,00`), séparateur CRLF, brouillard exclu.
- **Limites** : compte absent de la balance si seule écriture brouillard ; FEC d'un exercice sans écriture validée = en-tête seul.
- **Non livré** : comparaison N/N-1/N-2 avec SIG (HIS-02), verrouillage avec dérogation tracée (HIS-04), exports PDF/tableur (HIS-05).

### Axe 5 — Connexion bancaire et justificatifs (SFD §6.5, BAN-01…12) → `tests/pieces.test.ts` (livré) + à préparer

- **Livré (dépôt manuel, mode dégradé BAN-08/12)** : `POST /api/v1/pieces` (corps binaire, un fichier par requête, ≤ 25 Mo), empreinte SHA-256 anti-doublon → **409 `DOUBLON`**, stockage local `data/pieces/<societeId>/<empreinte>`, indexation texte (txt/csv + extraction PDF textuel ; images → OCR IA non livré), rattachement flux (`fluxId`) ou écriture (`ecritureId`), `GET /pieces`, `GET /pieces/{id}` (+`texteExtrait`), `GET /pieces/{id}/fichier`, `POST /pieces/{id}/rattacher`, `DELETE /pieces/{id}` (rôle VALIDATION/CLOTURE), isolation cross-société (404/422), audit `DEPOT_PIECE`/`RATTACHEMENT_PIECE`/`SUPPRESSION_PIECE`. Encart « Justificatif(s) » multi-dépôt sur l'écran d'affectation (front Angular).
- **Livré (mode dégradé CDC §2.5 / SFD BAN-11)** : `POST /api/v1/flux/import-csv` — import d'un export bancaire annuel CSV (`;` + champs entre guillemets, montants format FR « 1 234,56 », dates JJ/MM/AAAA) : 201 si des lignes sont importées, 200 si tout est doublon, 400 body vide, 422 CSV illisible (colonnes requises manquantes), 401 sans token ; contrôle de doublons par **Transaction ID** et par **empreinte SHA-256** (IBAN|date|montant|libellé) → réimport idempotent ; montant signé (crédit > 0, sinon −débit) ; statut `A_AFFECTER` ; scoping par `societeId`. Tests : `tests/import-csv.test.ts` (13 tests : parseur unitaire, conversion, en-tête invalide, date invalide, 401/400/201/422, idempotence, JSON `{ contenu }`, liste `GET /api/v1/flux`, isolation multi-sociétés). Fixture `tests/fixtures/banque-exemple.csv` **entièrement anonymisé** (IBAN, UUID, fournisseurs, montants fictifs) : seules les données de structure sont commitées, jamais les lignes bancaires réelles.
- **À préparer** : synchro manuelle du compte sélectionné (BAN-10), PSD2/SCA 90 j (BAN-01/02), récupération auto des pièces bancaires (BAN-04), rapprochement à 3 temps avec alerte d'écart (BAN-06), virements internes (BAN-07), conservation 10 ans (BAN-09).

### Axe 6 — Facturation électronique (SFD §6.6, FE-01…06) — P2

- Non livré. Cas à préparer : cycle de vie (déposée/rejetée/lue/acceptée), contrôles SIREN/SIRET et mentions obligatoires avant émission, cohérence avec le régime TVA (FE-06), couche d'adaptation découplée (FE-01).

### Axe 7 — TVA activable/désactivable (SFD §6.7, TVA-01…06) — P2

- Non livré (champ `regimeTva` en base). Cas à préparer : mode désactivé = aucune ventilation demandée, mention « TVA non applicable, art. 293 B du CGI », aucune déclaration générée ; réactivation avec prise d'effet à date choisie ; CA3/CA12 selon régime ; propagation de bout en bout (TVA-06).

### Axe 8 — EDI fiscal annuel (SFD §6.9, EDI-01…09) — P2

- Non livré. Cas à préparer : génération sans ressaisie depuis l'exercice clôturé, contrôles de cohérence (total bilan, résultat), formulaires 2050–2059/2033/2065/2035/2042/2058-A…G/2072, accusé de réception archivé, mode dégradé PDF/EDI, aucun formulaire TVA si TVA désactivée (EDI-09).

### Axe 9 — Sécurité, rôles et Configuration (SFD §6.8, CFG-01…07, SOC-06) → `tests/securite-roles-config.test.ts`

- **Nominaux** : login OK (JWT), `/moi`, lecture des référentiels (société, exercices, plan PCG 2026 complet, 5 journaux BQ/CA/AC/VE/OD).
- **Limites/erreurs** : mauvais mot de passe / email inconnu → 401 ; login sans champs → 400 ; sans token → 401 ; token invalide → 401 `TOKEN_INVALID` ; rôle SAISIE → 403 sur les clés ; clé sans valeur → 400 ; upsert d'une clé sans doublon.
- **Confidentialité (CFG-06)** : la valeur d'une clé n'est **jamais** renvoyée (ni en clair, ni en base64) et n'apparaît pas dans le journal d'audit.

### Axe 10 — Accessibilité RGAA 4.1.2 AA (SFD §6.11, ACC-01…08) — P1 transverse

- Front : maquettes conformes (skip link, focus visible, `label for`, `th scope`, contrastes mesurés §3.4). Tests auto front à renforcer (Karma) : un seul `h1`, `lang="fr"`, titres uniques, puce IA actionnable au clavier. Audit lecteur d'écran / zoom 200 % à tracer manuellement (déclaration d'accessibilité, maquette 14).

### Axe 11 — Cas limites transverses → `tests/cas-limites.test.ts`

- Tolérance d'équilibrage : écart 0,004 accepté, **0,005 accepté (borne incluse)**, 0,01 refusé.
- Ligne 0/0 acceptée (comportement limite documenté — à confirmer métier : une écriture de lignes nulles est-elle autorisée ?).
- Numérotation : numéros uniques et croissants par exercice.
- Origine explicite (`BANQUE`) persistée.

## 3. Incohérences et écarts constatés

### 3.1 Entre le CDC, les SFD et les maquettes

| ID | Incohérence | Détail |
|---|---|---|
| DOC-01 | IDs de traçabilité fantômes | `maquettes/README.md` et la maquette 02 citent **AFF-08…12, UC-RAP-01/02** ; la maquette 11 cite **CFG-08/09** ; la maquette 07 cite **BAN-01…12**. Corrigé en SFD v1.1 : AFF-08…12, UC-RAP-01/02, BAN-10…12 et CFG-08/09 y sont désormais définis. |
| DOC-02 | Contrainte « IA à la demande » | CDC §2.2 : puce « IA » à la demande, **jamais automatiquement**. Corrigé en SFD v1.1 (AFF-03) ; respecté par le code (suggestion sur appel explicite uniquement). |
| DOC-03 | Comparaison N en cours | CDC §2.4 : comparaison affichant **par défaut l'année en cours (N)**. Corrigé en SFD v1.1 (HIS-02 inclut l'année en cours). |
| DOC-04 | Formulaire 2044 | CDC §1.4 : SCI à l'IR → déclaration **2044**. Non listé dans SFD EDI-01 (2050–2059/2033/2065/2035/2042/2072). Écart documentaire restant (P2). |
| DOC-05 | `typeSociete` | Présent dans le CDC §1.4, la maquette 11 (CFG-08) et le schéma Prisma ; ajouté à la SFD v1.1 (CFG-08). |
| DOC-06 | Version du plan selon l'exercice | SFD §2.1 : plan PCG selon la date d'ouverture (plans antérieurs au 01/01/2025). Le seed ne contient que le **plan 2026** ; aucune gestion multi-versions n'existe. |
| DOC-07 | Clé IA « obligatoire » | SFD CFG-02 dit clé IA obligatoire ; l'API accepte l'absence de clé sans contrôle. |
| DOC-08 | CSV annualisé | CDC §2.5 prévoit le chargement d'exports CSV annualisés en mode dégradé ; SFD v1.1 BAN-11 le reprend. La maquette 07 couvre les deux. **Livré côté API** (`POST /api/v1/flux/import-csv`, tests `import-csv.test.ts`) ; testé aussi contre un vrai export annualisé (23 lignes) en local, données non commitées. |

### 3.2 Entre les exigences et le code MVP (`main`) — testés dans `tests/ecarts-connus.test.ts`

| ID | Écart | Preuve constatée en local |
|---|---|---|
| ECART-ISO-01/02/03 (+04) | ~~Les endpoints `comptes`, `etats/balance`, `etats/grand-livre`, `exports/fec` ne filtrent pas par `societeId`~~ **CORRIGÉ** : 403 si l'exercice n'appartient pas à la société du token (lecture + création/validation/annulation d'écriture). Tests réactivés. | `GET /etats/balance?exerciceId=<société A>` avec un token société B → 403. |
| ECART-FEC-01 | ~~`EcritureDate` en JJ/MM/AAAA~~ **CORRIGÉ** : colonne 4 désormais en AAAAMMJJ. Tests réactivés. | Colonne 4 = `20261205`. |
| ECART-FEC-02 | ~~12 colonnes produites~~ **CORRIGÉ** : en-tête 18 colonnes NF Z 42-020 (EcritureSens, DateLettrage, Lettrage, DateValidation, Montantdevise, Idevise, PieceRef). Tests réactivés. | En-tête = 18 colonnes. |
| ECART-TRI-01 | ~~Tri textuel des dates JJ/MM/AAAA~~ **CORRIGÉ** : tri chronologique réel (année/mois/jour parsés) dans le grand livre. Test réactivé. | `15/12/2025` avant `06/12/2026`. |
| ECART-SOC-06 | ~~Pas de contrôle anti auto-validation~~ **CORRIGÉ** : champ `createdBy` + refus 422 si validateur == créateur (SOC-06). Test réactivé ; tests existants utilisent un second validateur. | — |
| ECART-OD-04 | ~~Statut ANNULEE seul~~ **CORRIGÉ** : annulation génère une OD inverse traçable (journal OD, lignes inversées, libellé « Annulation OD inverse de <numéro> »). Test réactivé. | — |
| ECART-NUM | Numérotation par exercice global (préfixe journal), pas de séquence **par journal**. | — |
| ECART-CFG | ~~Base64 + JWT_SECRET en dur~~ **CORRIGÉ** : clés API chiffrées AES-256-GCM (`v1:iv:tag:ct`, clé via `CLE_CHIFFREMENT_HEX` ou dérivée de `JWT_SECRET`) ; `JWT_SECRET` obligatoire en production, éphémère en dev. Test ajouté. | — |

## 4. Exécution

```bash
cd app/api
npx prisma generate && npx prisma db push --skip-generate && npm run prisma:seed
npm test   # vitest run
```

Résultat constaté sur `main` (sha 0a3a401) : **68 passed, 0 failed** (7 suites). Branche pièces : **76 passed** (8 suites, +8 tests pièces).
Commit import CSV (sha 1e6ffed) : **+13 tests** (`tests/import-csv.test.ts`, 13/13 OK en local contre `main` + route). Validation croisée sur export bancaire réel annualisé (fichier local, non commité) : 23 lignes → 23 importées / 0 doublon au 1er passage, puis 0 importée / 23 doublons au 2e passage (idempotence confirmée).
