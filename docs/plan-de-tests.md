# Plan de tests — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | 1.2 |
| **Références** | `cahier-des-charges.md` (CDC), `specifications-fonctionnelles-detaillees.md` (SFD v1.1), `maquettes/` (écrans 01–14), `docs/specifications-techniques-detaillees.md` (STD v1.2) |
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
- Rôles (SOC-06) : SAISIE → 403 sur valider/annuler ; anti auto-validation (créateur ≠ validateur).
- **ECART-NUM corrigé** : numérotation par journal (séquences OD-xxxxx / BQ-xxxxx indépendantes) — testé dans `tests/banque.test.ts`.

### Axe 2 — Affectation bancaire (AFF-01…12, UC-RAP-01/02) → `tests/affectation.test.ts`, `tests/uc-rap.test.ts`

- Livré : import (avec `tiers`), zone en attente, règles + validation manuelle systématique, puce IA à la demande (jamais auto), contrepartie 512, affectation modifiable (AFF-08), sélection multi-lignes + validation groupée, **mêmes tiers** (AFF-09), **suggestion depuis document** (AFF-10/11), **ventilation propre par échéance** (AFF-12, UC-RAP-01 : 12 mois = 12 paires 164/6611 ; UC-RAP-02 : échéancier → 616), modifiable mois par mois (`lignesParFlux`), pièces sur la ligne (AFF-06/11).
- À préparer : rien côté AFF hors lettrage (axe banque).

### Axe 3 — OD (OD-01…05) → `tests/od.test.ts`

- Livré : OD libre (journal OD), annulation OD inverse (OD-04), **modèles récurrents** avec génération en brouillard modifiable + exécution des dus (OD-02), **régularisations guidées** CCA/PCA/FNP/FAE/TVA (OD-03), **puce IA formulaire OD** (OD-05).

### Axe 4 — États, historique, clôture (HIS-01…06) → `tests/etats-fec.test.ts`, `tests/cloture.test.ts`

- Livré : balance, grand livre (tri chrono), FEC 18 colonnes AAAAMMJJ ; **compte de résultat par nature, bilan simplifié, SIG** (HIS-01) ; **comparaison N/N-k avec variations** (HIS-02, N = exercice en cours par défaut) ; clôture guidée (IS 695/444 25 %, soldation 6/7 → 120, verrouillage, **report à nouveau auto** → 119, HIS-03/06) ; **dérogation tracée** (motif + audit, HIS-04) ; exports FEC + **CSV + PDF** (HIS-05).

### Axe 5 — Connexion bancaire et justificatifs (BAN-01…12) → `tests/pieces.test.ts`, `tests/banque.test.ts`

- Livré : dépôt manuel de pièces (409 DOUBLON par empreinte SHA-256, indexation texte txt/csv/PDF, rattachement flux/écriture) (BAN-08/12) ; **connexions PSD2 déclaratives + SCA 90 j avec rappels** (BAN-01/02) ; **synchro manuelle du compte sélectionné** (BAN-10) ; **import CSV annualisé avec contrôle de doublons** (BAN-11) ; **virements internes** détectés à l'import (BAN-07) ; **rapprochement 3 temps avec alertes** (BAN-06).
- À préparer : appel réel agrégateur (clé BANQUE), récupération auto des pièces bancaires (BAN-04), bac de classement + OCR images (BAN-05), conservation 10 ans (BAN-09).

### Axe 6 — Facturation électronique (FE-01…06) — P2 : non livré (à préparer).
### Axe 7 — TVA (TVA-01…06) — P2 : non livré (champ `regimeTva` en base).
### Axe 8 — EDI fiscal (EDI-01…09) — P2 : non livré.
### Axe 9 — Sécurité, rôles, Configuration (CFG-01…09) → `tests/securite-roles-config.test.ts`

- Login JWT, 401/403, rôles, clés AES-256-GCM jamais renvoyées (CFG-06), **statut des clés avec avertissement clé IA manquante** (DOC-07, `cles/statut`).

### Axe 10 — RGAA 4.1.2 AA (ACC-01…08) — transverse

- Maquettes conformes (skip link, focus visible, labels, `th scope`, contrastes mesurés, 4 visuels + switch). Front Angular : tableaux `caption`/`th scope`, formulaires labellisés, `aria-live` sur les statuts, puces IA au clavier. Audit lecteur d'écran / zoom 200 % à tracer manuellement (maquette 14).

## 3. Incohérences et écarts constatés

### 3.1 Documentaires (CDC/SFD/maquettes)

| ID | État |
|---|---|
| DOC-01/02/03/05/08 | Corrigés en SFD v1.1 (AFF-08…12, UC-RAP, BAN-10…12, CFG-08/09, HIS-02 N en cours). |
| DOC-04 | Formulaire 2044 (SCI à l'IR) ajouté au périmètre EDI axe 8 — livraison P2. |
| DOC-06 | Multi-versions du plan PCG selon date d'ouverture : **ouvert** (seed = plan 2026 uniquement). |
| DOC-07 | Clé IA « obligatoire » (CFG-02) : statut exposé (`cles/statut`) + indicateur `ia: mock|api` ; contrôle bloquant à renforcer. |

### 3.2 Code — `tests/ecarts-connus.test.ts`

| ID | État |
|---|---|
| ECART-ISO-01…04, ECART-FEC-01/02, ECART-TRI-01, ECART-SOC-06, ECART-OD-04, ECART-CFG | **CORRIGÉS**, tests réactivés. |
| ECART-NUM | **CORRIGÉ** (séquence par journal), testé dans `banque.test.ts`. |

## 4. Exécution

```bash
cd app/api
npx prisma generate && npx prisma db push --skip-generate && npm run prisma:seed
npm test   # vitest run
```

Résultat constaté : **120 tests passés, 0 échec** (12 suites) sur la branche OD/états/clôture + banque ; CI 3 jobs verts.
