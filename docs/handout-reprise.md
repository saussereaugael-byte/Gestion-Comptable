# HANDOUT DE REPRISE — Projet Gestion-Comptable
>
> À lire en ouverture de session fraîche. État figé au 31/12/2026 — **chantier 4 (découpage server.ts) TERMINÉ** (socle `http/` PR #45/#46/#48, étape 1 PR #49–#52, exports PR #53, étape 2 PR #54–#56, étape 3 PR #57/#58, étape 4 PR #59–#61, étape 5 PR #62, étape 6 PR #63, étape 7 PR #64–#66, finition PR #67) : `server.ts` = bootstrap de 77 lignes (1 912 au départ), 125 routes dans 17 routeurs, 632 tests verts ; F7 API loopback livrée (PR #71) ; F1 rate-limiting auth livrée (PR #72) ; F6 confinement serveur statique livrée (PR #73) ; F2 origines obligatoires livrée (PR #74) ; F3 2FA obligatoire livrée (PR #75) ; F4 cookie Secure paramétrable livrée (PR #76) ; hotfix a400589 publié (chargeur .env + anti-crash) ; indicateurs documentaires resynchronisés (PR #69) ; évolution CDC intégrateur universel + déploiement local/tunnel déclinée (PR #70, plan : `docs/mise-en-production-mvp-local.md`) ; **P1 intégrateur universel lot 1 — schéma livré (PR #77)** : migration `20261231174500_integrateur_universel` + 3 tests dédiés, MCD/MLD/MPD passés à « appliqué », STD v2.37 ; **P1 lot 2 — client + routes consentement SCA livrés (PR #78)** : `integrateur.service.ts` + 3 routes `/connexions-bancaires/integrateur/*` (catalogue, session SCA, retour public par state token), 15 tests dédiés, STD v2.38 ; **P1 lot 3 — synchronisation via intégrateur livrée (PR #79)** : `synchroniserViaIntegrateur` (gardes RG10, BAN-16/18/07) + route `POST .../integrateur/synchroniser`, 8 tests dédiés, STD v2.39 — **côté API du chantier P1 TERMINÉ** ; **incrément 2 front engagé (PR #80)** : CFG-05 (saisie URL + clé intégrateur dans Configuration) livrée ; **PR #81** : écran dédié `/banque/integrateur` livré (maquette 18, catalogue + consentement SCA + synchronisation) ; **PR #82** : finition SCA livrée (retour 302 API pattern OAuth Shine, badges consentement, Reconnecter) — **chantier P1 TERMINÉ (API + front)**.
> Depot : <https://github.com/saussereaugael-byte/Gestion-Comptable> — branche de travail `main`.
> Chemin local canonique : `C:\Users\tu_ti\Documents\Second cerveau\Casquette\Gestion-Comptable` (Git Bash : `/c/Users/tu_ti/Documents/Second cerveau/Casquette/Gestion-Comptable`).
>
> **Session du 01/01/2027 — P1 lot 4 (PR #83)** : adaptation du client intégrateur à la **VRAIE API Enable Banking** (l'hypothèse « configuration seule » des lots 2–3 était fausse : l'API réelle exige un JWT RS256 signé avec la clé privée PEM de l'application, des formats snake_case, `uid`, `continuation_key`). Livré : service + route de retour + écran Configuration (mode Enable Banking) + 14 tests + `docs/integrateur-enablebanking.md` ; suite **646/646 (68 fichiers) sur base fraîche**, STD v2.43. **Actions utilisateur requises pour tester en sandbox** : (1) dans le Control Panel Enable Banking, remplacer l'URL de redirection déclarée (`http://accueil/app/compta/login` ne convient pas) par `http://127.0.0.1:5060/api/v1/connexions-bancaires/integrateur/retour` (local) ou l'URL HTTPS du tunnel (exposé, + `INTEGRATEUR_URL_RETOUR` dans `.env`) ; (2) dans Configuration (CFG-05), mode Enable Banking : URL `https://api.enablebanking.com`, ID application = nom du fichier `<application-id>.pem` téléchargé dans Downloads, coller le contenu du .pem, pays FR, psu_type business ; (3) parcours par l'écran `/banque/integrateur` (PAS la saisie banque+IBAN de `/banque`). Prochaine étape : essai sandbox Swan puis go/no-go MEP §5.

## 1. Projet en bref

Application comptable SaaS TPE/PME (PCG français). Front **Angular 18** (`app/web`), API **Node/Express/Prisma** (`app/api`), **SQLite** en local (MVP) / **PostgreSQL** cible production. Maquettes HTML (`maquettes/`), specs (`docs/`). UI et identifiants en français. Dates métier en `JJ/MM/AAAA` (chaînes).

## 2. État du chantier 4 (découpage server.ts) — **TERMINÉ** (finition livrée)

- `app/api/src/server.ts` = **77 lignes** (était 1 912 au départ du chantier ; **bootstrap** : middlewares globaux + montage des 17 routeurs + /health + listen + `export default app`) — 125 routes extraites dans `routes/tva.ts` + `routes/edi.ts` + `routes/configuration.ts` + `routes/cloture.ts` + `routes/exports.ts` + `routes/auth.ts` + `routes/referentiels.ts` + `routes/organisation.ts` + `routes/od.ts` + `routes/tableaux-de-bord.ts` + `routes/flux.ts` + `routes/banque.ts` + `routes/connexions-bancaires.ts` + `routes/pieces.ts` + `routes/ecritures.ts` + `routes/etats.ts` + `routes/factures.ts`).
- **`app/api/src/http/` créé** :
  - `prisma.ts` → client Prisma **singleton** (`export const prisma`).
  - `helpers.ts` → **10 exports** : constantes `TYPES_SOCIETE`/`REGIMES_FISCAUX`/`REGIMES_TVA` + helpers `trancheAnciennete`, `themeRequete`, `exerciceDeLaSociete`, `exigeExerciceDeLaSociete`, `gardeCleIA`, `infosSocietePdf`, `anneesExport`.
  - `middlewares.ts` → **5 exports** : `ORIGINES_AUTORISEES`, `middlewareCors` (CORS credentials), `antiCsrf`, `EST_UPLOAD_BINAIRE`, `parseurJson` (config `express.json`).
- **`app/api/src/routes/`** : routeurs métier extraits (pattern `banque-oauth.ts`, montés dans `server.ts` à la place exacte du bloc d'origine) — déjà livrés : `banque-oauth.ts` (`/api/v1/connexions-bancaires`), `tva.ts` (5 routes TVA-01…06, `/api/v1/tva`), `edi.ts` (7 routes EDI-01…09, `/api/v1/edi`), `configuration.ts` (4 routes CFG-06/DOC-07/BAN-09, `/api/v1/configuration`), `cloture.ts` (5 routes : 2 routes barème IS HIS-11 + 3 routes de clôture cloturer/cloturer-annee/deverrouiller HIS-03/04/06/10 rejointes à l'étape 7, `/api/v1` — accueillera les routes de clôture à l'étape 7), `exports.ts` (4 routes HIS-05 + cluster PDF `fmtEurPdf`/`fmtPctPdf`/`sectionBilanPdf` aux octets insécables préservés, `/api/v1/exports`), `auth.ts` (12 routes Auth : login/logout/moi/register/admin/demandes/mot-de-passe-oublie/reinitialiser/changer-mot-de-passe/TOTP, `/api/v1` — domaine sensible cookie HttpOnly + TOTP, logique inchangée), `referentiels.ts` (7 routes : societe GET/PUT, exercices + anneesEcritures, comptes, journaux, regles GET/POST/DELETE, `/api/v1`), `organisation.ts` (4 routes : GET /organisation, POST /organisation/guide — upload binaire `express.raw` 10 Mo + `EST_UPLOAD_BINAIRE` inchangés, GET /utilisateurs, PUT /utilisateurs/:id/role, `/api/v1`), `od.ts` (11 routes : OD-02 modèles récurrents GET/POST/DELETE + generer/executer, OD-03 regularisations GET + regularisation POST, OD-05 suggestion POST, profils-regularisation GET/POST/DELETE, `/api/v1`), `tableaux-de-bord.ts` (1 route TRV-05 : GET /tableaux-de-bord/aging — aging créances/dettes, alertes, compteurs JUS-32, `/api/v1`), `flux.ts` (10 routes affectation bancaire : GET /flux, POST /flux/import, POST /flux/import-csv (express.text), POST /flux/:id/suggestion|affecter|corriger, POST /flux/valider-selection, GET /flux/memes-tiers, POST /flux/suggestion-document, GET /flux/rapprochement BAN-06, `/api/v1`), `banque.ts` (9 routes : connexions PSD2 GET/POST/DELETE, synchroniser, renouveler-sca, rappels-sca, import-csv, import-export — upload binaire express.raw 25 Mo + EST_UPLOAD_BINAIRE inchangés, pièces BAN-04, `/api/v1`), `connexions-bancaires.ts` (7 routes Qonto/Shine natifs : GET liste, PUT/DELETE/:fournisseur (CLOTURE), tester, synchroniser, annees-disponibles BAN-18, charger-ia BAN-17, `/api/v1` — montage placé après le routeur OAuth2 existant resté dans server.ts), `pieces.ts` (12 routes en 2 régions : pièces justificatives POST /pieces — upload binaire express.raw + EST_UPLOAD_BINAIRE inchangés —, GET /pieces, GET/POST /pieces/:id/ecritures, GET /pieces/:id, GET /pieces/:id/fichier, POST /pieces/:id/rattacher, DELETE /pieces/:id (VALIDATION/CLOTURE) ; justification GET /justificatifs/compteurs JUS-32, GET/POST /justificatifs/lots, POST /justificatifs/lots/:id/transmettre (VALIDATION/CLOTURE), `/api/v1` — PUT /ecritures/:id/exoneration et POST /ecritures/justifier-selection voisines restées dans server.ts pour l'étape 6), `ecritures.ts` (12 routes en 3 régions : section Écritures — GET /ecritures, POST /ecritures, POST /ecritures/:id/valider, POST /ecritures/valider-masse, GET /ecritures/:id, PUT /ecritures/:id, POST /ecritures/:id/devalider, POST /ecritures/:id/annuler — ; exoneration JUS-27 + justifier-selection JUS-36 ; lettrage AFF-04 — POST /ecritures/lettrer, GET /lettrage, `/api/v1`), `etats.ts` (6 routes états en 2 régions : balance, grand-livre ; compte-de-resultat, bilan, sig, comparaison HIS-01/02 — GET statiques sans requireRole, `/api/v1`), `factures.ts` (8 routes TRV-01 + FE-01…06 : GET/POST /factures, /factures/:id/emettre|cycle|relancer|comptabiliser, /fe/reception, /fe/conformite, `/api/v1`). **Étape 1 « modules simples » terminée** (PR #49–#52) + **exports livrés** (PR #53) + **étape 2 terminée** (auth, referentiels et organisation livrés) + **étape 3 terminée** (od et tableaux-de-bord livrés) + **étape 4 terminée** (flux, banque et connexions-bancaires livrés) + **étape 5 terminée** (pieces livré) + **étape 6 terminée** (ecritures livré) + **étape 7 terminée** (etats, cloture-reste et factures livrés) + **finition livrée (étape 8)** : **chantier 4 terminé**. Pattern appliqué à chaque incrément : **un domaine par PR, tests de caractérisation AVANT chaque déplacement**.
- `server.ts` **importe** `prisma` depuis `./http/prisma`, les helpers depuis `./http/helpers` et les middlewares depuis `./http/middlewares`, qu'il monte dans l'**ordre contractuel** (helmet → cors → anti-CSRF → express.json → routeurs). Les définitions locales correspondantes ont été supprimées (remplacées par des commentaires-marqueurs « déplacé dans http/… »).
- **Contrat critique préservé** : `export default app` dans `server.ts` (tous les tests font `import app from "../src/server"`).
- Suite de tests : **632 tests / 67 fichiers, tous verts** après chaque incrément (367 + 7 TVA + 6 EDI + 6 Configuration + 7 Barème IS + 11 Exports + 13 Auth + 12 Référentiels + 11 Organisation + 19 OD + 6 Tableaux de bord + 16 Flux + 13 Banque + 14 Connexions bancaires + 25 Pièces + 19 Écritures + 11 États + 8 Clôture + 12 Factures).
- Plan détaillé + **Journal d'avancement** : `docs/plan-decoupage-server.md`.

## 3. Ce qui est DÉJÀ LIVRÉ (mergé sur main) — ne pas refaire

| PR | Objet |
| --- | --- |
| #38 | Ajustements locaux backlog v1.8→2.7 (AUT auth/admin, ORG organisation, JUS justification, HIS clôture/IS/états) |
| #39 | Review sécurité `review.md` points 1–4 : contrôle societeId création écriture (400/404/403), cookie HttpOnly + anti-CSRF + logout, suppression `?token=` OAuth, clé chiffrement persistée (fail-fast prod) |
| #40 | Documents de revue : `review.md`, `docs/revue-chantiers.md`, `docs/plan-decoupage-server.md` |
| #41 | Chantier 2 : filtrage `societeId` des journaux dans `creerEcriture` (clé composite `societeId_code`) — bug cross-société prouvé par test de régression |
| #42 | Chantier 1 : FEC `PieceRef` (« PJ- »+id) / `PieceDate` (nouveau champ `Piece.datePiece`), export aligné format officiel art. A.47 A-1 LPF (18 colonnes) |
| #43 | Chantier 3 : harmonisation chiffres documentaires — source de vérité `docs/indicateurs.md` (22 modèles, 40 fichiers/367 tests, 18 maquettes, 21 routes front) |
| #44 | Hygiène migrations : migration de rattrapage `20261230160000_resync_schema` (historique Prisma resynchronisé, validé par `migrate deploy` from scratch → diff vide) |
| #45 | Chantier 4 étape 0 incr. 1 : socle `http/` (singleton prisma + constantes + helpers purs) |
| #46 | Chantier 4 étape 0 incr. 2 : 5 helpers prisma dans `http/helpers.ts` |
| #47 | Docs : handout de reprise de session (`docs/handout-reprise.md`) |
| #48 | Chantier 4 étape 0 incr. 3 : middlewares globaux dans `http/middlewares.ts` (CORS, anti-CSRF, express.json) |
| #49 | Chantier 4 étape 1 : routeur `routes/tva.ts` (TVA-01…06) + STD v2.10 + `tests/caracterisation-tva.test.ts` |
| #50 | Chantier 4 étape 1 : routeur `routes/edi.ts` (EDI-01…09) + STD v2.11 + `tests/caracterisation-edi.test.ts` |
| #51 | Chantier 4 étape 1 : routeur `routes/configuration.ts` (CFG-06/DOC-07/BAN-09) + STD v2.12 + `tests/caracterisation-configuration.test.ts` |
| #52 | Chantier 4 étape 1 : routeur `routes/cloture.ts` (barème IS HIS-11) + STD v2.13 + `tests/caracterisation-bareme-is.test.ts` — **étape 1 terminée** |
| #53 | Chantier 4 : routeur `routes/exports.ts` (4 routes HIS-05 + cluster PDF, octets insécables préservés octet par octet) + STD v2.14 + `tests/caracterisation-exports.test.ts` |
| #54 | Chantier 4 étape 2 : routeur `routes/auth.ts` (12 routes Auth, cookie HttpOnly + TOTP inchangés) + STD v2.15 + `tests/caracterisation-auth.test.ts` |
| #55 | Chantier 4 étape 2 : routeur `routes/referentiels.ts` (7 routes, 3 régions dispersées) + STD v2.16 + `tests/caracterisation-referentiels.test.ts` |
| #56 | Chantier 4 étape 2 (fin) : routeur `routes/organisation.ts` (4 routes, upload binaire guide inchangé) + STD v2.17 + `tests/caracterisation-organisation.test.ts` |
| #57 | Chantier 4 étape 3 : routeur `routes/od.ts` (11 routes OD-02/03/05 + profils) + STD v2.18 + `tests/caracterisation-od.test.ts` |
| #58 | Chantier 4 étape 3 (fin) : routeur `routes/tableaux-de-bord.ts` (1 route TRV-05 aging) + STD v2.19 + `tests/caracterisation-tableaux-de-bord.test.ts` |
| #59 | Chantier 4 étape 4 : routeur `routes/flux.ts` (10 routes affectation bancaire, 2 régions) + STD v2.20 + `tests/caracterisation-flux.test.ts` |
| #60 | Chantier 4 étape 4 (suite) : routeur `routes/banque.ts` (9 routes PSD2/SCA/imports, 2 régions) + STD v2.21 + `tests/caracterisation-banque.test.ts` |
| #61 | Chantier 4 étape 4 (fin) : routeur `routes/connexions-bancaires.ts` (7 routes Qonto/Shine, montage après l'oauth existant) + STD v2.22 + `tests/caracterisation-connexions-bancaires.test.ts` |
| #62 | Chantier 4 étape 5 : routeur `routes/pieces.ts` (12 routes pièces/justificatifs, 2 régions, upload binaire express.raw + EST_UPLOAD_BINAIRE préservés) + STD v2.23 + `tests/caracterisation-pieces.test.ts` |
| #63 | Chantier 4 étape 6 : routeur `routes/ecritures.ts` (12 routes écritures/lettrage, 3 régions, analyse de capture préalable) + STD v2.24 + `tests/caracterisation-ecritures.test.ts` |
| #64 | Chantier 4 étape 7 (1/3) : routeur `routes/etats.ts` (6 routes états, 2 régions, GET statiques sans requireRole) + STD v2.25 + `tests/caracterisation-etats.test.ts` |
| #65 | Chantier 4 étape 7 (2/3) : 3 routes de clôture rejoignent le routeur existant `routes/cloture.ts` (contrats distincts 403/422 figés) + STD v2.26 + `tests/caracterisation-cloture.test.ts` |
| #66 | Chantier 4 étape 7 (3/3) : routeur `routes/factures.ts` (8 routes TRV-01 + FE-01…06) + STD v2.27 + `tests/caracterisation-factures.test.ts` — **étape 7 terminée** |
| #67 | Chantier 4 étape 8 — **finition** : `server.ts` réduit au bootstrap (77 lignes), marqueurs nettoyés, import `ocrImage` inutilisé retiré + STD v2.28 — **CHANTIER 4 TERMINÉ** |
| #68 | Chantier connexe §5 (hors chantier 4) : singleton Prisma consommé par les 17 services (tests inchangés) + STD v2.29 |
| #69 | Docs : resynchronisation `docs/indicateurs.md` (58 fichiers / 583 tests, était 40/367 depuis PR #43) + citations alignées (AGENTS.md, app/README.md) ; piste singleton-tests écartée |
| #70 | Évolution CDC intégrée (P1–P8 de `CDC_Travail.md` local) : intégrateur bancaire universel + déploiement local/tunnel — déclinée SFD v1.22 (BAN-19…22, §6.15 DEP-01…05), STD v2.30 (§6.4, §9.6/§9.7), MCD/MLD/MPD (évolution spécifiée), maquette 18, nouveau `docs/mise-en-production-mvp-local.md` (priorisation P0…P3, 12 étapes, failles F1…F12) |
| #71 | P0 sécurité **F7** : API liée au loopback `127.0.0.1` par défaut (`hoteEcoute()` dans `server.ts`, surcharge `HOST`) — 4 tests écrits AVANT (`tests/exposition-reseau.test.ts`), suite 587/587, STD v2.31 |
| #72 | P0 sécurité **F1** : limitation de débit sur l'authentification (`limiteurDebit()`, express-rate-limit 8.7.6, 100/15 min par IP) sur login / mot-de-passe-oublie / reinitialiser / totp — 4 tests écrits AVANT (`tests/securite-debit.test.ts`), suite 591/591, STD v2.32 |
| #73 | P0 sécurité **F6** : serveur statique confiné dans DIST (`realpath` + préfixe `normcase`) — traversée par lettre de lecteur bloquée (fuite démontrée avant correctif) ; outil go/no-go `app/verifier-securite-statique.py` (4/4 PASS) + smoke test réel (`GET /C:/...` → 403) ; STD v2.33 |
| #74 | P0 sécurité **F2** : `ORIGINES_AUTORISEES` obligatoire en mode exposé (`MODE_EXPOSE=true` sans origines → démarrage refusé, `verifierConfigurationExposition()` dans `src/http/exposition.ts`, exit 1 déterministe) — 5 tests écrits AVANT (`tests/exposition-mode.test.ts`) + vérification live dans les deux sens ; suite 596/596, STD v2.34 |
| #75 | P0 sécurité **F3** : 2FA TOTP obligatoire en mode exposé (`TOTP_OBLIGATOIRE=true` → login sans TOTP refusé 403 `TOTP_OBLIGATOIRE` + désactivation 2FA interdite ; `totpObligatoire()` dans `src/http/exposition.ts`, orthogonal à MODE_EXPOSE pour l'enrôlement local) — 5 tests écrits AVANT (`tests/exposition-totp.test.ts`) ; suite 601/601, STD v2.35 |
| #76 | P0 sécurité **F4** : cookie Secure paramétrable (`cookieSecure()`, env `COOKIE_SECURE` true/false/absent → repli NODE_ENV) utilisé au login et au logout — 3 tests écrits AVANT (`tests/exposition-cookie.test.ts`, fichier autonome), cookie réel vérifié dans les deux sens ; suite 604/604, STD v2.36 |
| #77 | P1 intégrateur universel **lot 1 — schéma** : colonnes nullables `ConnexionBanque.referenceExterne` / `sessionIntegrateur` + index (migration `20261231174500_integrateur_universel`, additif pur validé deploy → diff vide), `CleApi` service `BANQUE_INTEGRATEUR`, statut `EN_ATTENTE_CONSENTEMENT` — 3 tests écrits AVANT (`tests/integrateur-schema.test.ts`) ; MCD/MLD/MPD « spécifié » → « appliqué » ; suite 607/607 (64 fichiers), STD v2.37 |
| #78 | P1 intégrateur universel **lot 2 — client + routes** : `integrateur.service.ts` (provider-agnostic BAN-20, formes EnableBanking par défaut, config `CleApi` `BANQUE_INTEGRATEUR` via la route Configuration existante), 3 routes `/connexions-bancaires/integrateur/*` — catalogue, session de consentement SCA (`EN_ATTENTE_CONSENTEMENT` + state UUID, `requireRole CLOTURE`), retour **public** par state token (activation `ACTIF`, `referenceExterne`, consentement 90 j, session effacée, anti-rejeu 404) ; `GET /cles/statut` étendu ; 15 tests écrits AVANT (fetch mocké) ; suite 622/622 (66 fichiers), STD v2.38 |
| #79 | P1 intégrateur universel **lot 3 — synchronisation, côté API TERMINÉ** : `synchroniserViaIntegrateur` (gardes RG10 : 404 multi-sociétés, 422 sans `referenceExterne` / non ACTIF ; GET `/accounts/{ref}/transactions` params + filtre applicatif BAN-18 ; normalisation `LigneCsvBancaire[]` → `persisterLignesBancaires` BAN-16 → `rattacherVirementsInternes` BAN-07 ; `dernierRafraichissement`, audit) + route `POST .../integrateur/synchroniser` ; 8 tests écrits AVANT (fetch mocké) ; suite 630/630 (67 fichiers), STD v2.39 |
| #80 | P1 intégrateur universel **incrément 2 front (1/3) — CFG-05** : section « Intégrateur bancaire universel » dans `configuration.component.ts` — 2 champs (URL API + clé masquée) composant le JSON `{urlApi, cleApi}` via `api.setCle("BANQUE_INTEGRATEUR", …)` (route API existante inchangée), statut via `clesStatut()`, aide URL de retour HTTPS (tunnel, `INTEGRATEUR_URL_RETOUR`) ; `ng build` OK (budget bundle pré-existant) ; STD v2.40 |
| #81 | P1 intégrateur universel **incrément 2 front (2/3) — écran dédié `/banque/integrateur`** : `IntegrateurComponent` (maquette 18) — 4 sections (choix du mode, catalogue avec recherche client-side + Connecter → redirection SCA, sessions `EN_ATTENTE_CONSENTEMENT`, comptes connectés filtrés `referenceExterne` avec IBAN masqué + Synchroniser + filtre année BAN-18) ; route + lien depuis /banque ; 4 méthodes ApiService ; gestion `INTEGRATEUR_NON_CONFIGURE` ; correctif NG5002 (apostrophe dans `[attr.aria-label]`) ; `ng build` OK ; STD v2.41 |
| #82 | P1 intégrateur universel **incrément 2 front (3/3) — finition SCA, chantier P1 TERMINÉ (API + front)** : API — retour navigateur redirigé en 302 vers `${FRONT_URL}/banque/integrateur?integrateur=OK\|ERREUR` (pattern callback OAuth Shine, Accept explicite pour préserver le JSON fetch, activation côté serveur sans cookie SameSite=Strict) + 2 tests écrits AVANT ; front — lecture ?integrateur=OK/ERREUR, badges consentement (jours restants), bouton Reconnecter, messages d'erreur par code ; docs — STD v2.42, faille F13 SameSite + étapes 9/11 du guide MEP ; suite 632/632 (67 fichiers), `ng build` OK |
| #83 | P1 intégrateur universel **lot 4 — adaptation à la VRAIE API Enable Banking** : JWT RS256 signé à chaque appel (`jwtEnableBanking`, kid = ID application, clé privée PEM validée) au lieu d'une clé statique ; config CFG-05 `{urlApi, applicationId, clePriveePem, pays, psuType}` (ancien format `{urlApi, cleApi}` préservé) ; `GET /aspsps?country=` ; `POST /auth` format réel (aspsp {name, country} résolu au catalogue, access.valid_until +90 j, psu_type, redirect_url SANS query — whitelist exact, state retourné) ; comptes par `uid`, IBAN `account_id.iban`, expiration `access.valid_until` ; transactions snake_case + pagination `continuation_key` (20 pages max, anti-boucle) ; route de retour : `state` tenu lieu de session + `error`/`error_description` → `CONSENTEMENT_REFUSE` ; front Configuration : mode Enable Banking (ID application + PEM) ou clé statique ; 14 tests écrits AVANT (`tests/integrateur-enablebanking.test.ts`, paire RSA jetable + `crypto.verify`) ; docs — STD v2.43 + nouveau `docs/integrateur-enablebanking.md` (procédure + dépannage), compteurs 68 fichiers / 646 tests ; suite **646/646 (68 fichiers) sur base fraîche** (conditions CI — la test.db locale persistante avait 9 échecs pré-existants par résidus), `ng build` OK |
| (commit) | Hotfix `a400589` publié avec main : chargeur `.env` (`src/env.ts`), anti-crash (`src/http/erreurs.ts` + middleware d'erreur), logs API (`lancer_compta.py`) — incident « perte du contexte société » (datePiece absent de dev.db → crash Node, sessions perdues) |

## 4. Ce qui RESTE à faire (chantier 4) — **rien : chantier terminé**

- **Chantier 4 terminé** (étapes 0–8 livrées) : `server.ts` = bootstrap de **77 lignes** (1 912 au départ), 125 routes extraites dans 17 routeurs métier + socle `http/`, 583 tests verts dont 216 de caractérisation écrits AVANT chaque déplacement. Rien ne reste à faire sur le découpage de `server.ts`.

## 5. GOTCHAS TECHNIQUES CRITIQUES (à connaître impérativement)

- **Espaces insécables** : les octets **U+202F** (`e2 80 af`) / U+00A0 dans des regex `.replace(/ | /g," ")` de formatage monétaire. **Ne pas les retaper à la main** (risque de corruption) — les déplacer par copie d'octets exacte (désormais dans `app/api/src/routes/exports.ts`, lignes 35 et 87 — ils ont quitté `server.ts` avec le routeur exports). Vérifier avec : `grep -nP '\xc2\xa0|\xe2\x80\xaf' app/api/src/routes/exports.ts`.
- **Garde-fou tests** : `app/api/tests/setup-global.ts` **interrompt toute la suite** si la base résolue contient la société réelle (SIREN **909130999**). Toujours tester sur base dédiée.
- **Base de test** : le `.env` pointe vers `dev.db` (base RÉELLE, ne pas toucher). Pour les tests, **toujours override** `DATABASE_URL="file:./test.db"`. Les tests **polluent** `test.db` entre runs → **repartir d'une base vierge** à chaque run complet.
- **Workflow de test complet (fiable)** :

  ```bash
  cd app/api && rm -f prisma/test.db prisma/test.db-journal && \
  DATABASE_URL="file:./test.db" npx prisma db push --skip-generate && \
  DATABASE_URL="file:./test.db" npx vitest run
  ```

- **Build front** : `cd app/web && npx ng build --configuration production`. Au 1er lancement, prompt analytics Angular → répondre **N**. Warning « budget bundle exceeded » = bénin (non bloquant).
- **Compilation API** : `cd app/api && npx tsc --noEmit`.
- **Markdownlint** (CI l'exige sur tous les `.md`, MD013/MD036 off) : `npx markdownlint-cli2 <fichiers>`. Piège : ne pas écrire `<id>` nu dans du markdown (interprété comme HTML inline → erreur MD033) ; mettre en code span.
- **skip-worktree** : avant tout push, vérifier `git ls-files -v | grep ^S` (un fichier en skip-worktree ne remonte jamais ses modifs — historique de corruption).
- **Ne jamais commiter** `dev.db`, `.env`, secrets. `app/api/dev.db` (fichier vide accidentel) est gitignoré.
- **Migrations Prisma** : historique resynchronisé (PR #44). Workflow dev = `db push`. Pour une base existante déjà alignée, ne pas rejouer les migrations (`prisma migrate resolve --applied`).

## 6. Conventions de contribution

- **Commit** : message en français, suffixe obligatoire (voir bloc ci-après).
- **Branche** : une branche par sujet (`feat/…`, `fix/…`, `refactor/…`, `docs/…`, `chore/…`), basée sur `main` à jour (`git fetch origin && git checkout -b <branche> origin/main`).
- **PR** : `gh pr create --base main --head <branche>`, attendre `gh pr checks <n> --watch` (3 checks : Validation Markdown, Tests API, Build front), puis `gh pr merge <n> --merge --delete-branch=false`.
- **Docs** : tout changement de schéma → `schema.prisma` **et** `docs/modeles/` (MCD/MLD/MPD) ensemble. Tenir à jour `docs/plan-decoupage-server.md` (Journal d'avancement) et `docs/indicateurs.md` si les compteurs changent.
- **Règle de refactoring** : déplacement à comportement **strictement identique**, validé par la suite complète (604 tests) + `tsc --noEmit` + CI verte, à chaque incrément.

Suffixe de commit obligatoire :

```text
Generated by Mistral Vibe.
Co-Authored-By: Mistral Vibe <vibe@mistral.ai>
```

## 7. Commandes Git/GitHub utiles

```bash
cd "/c/Users/tu_ti/Documents/Second cerveau/Casquette/Gestion-Comptable"
git fetch origin && git status -sb            # état vs distant
git checkout -b <branche> origin/main         # nouvelle branche à jour
git push -u origin <branche>                  # pousser
gh pr list --state all --limit 10             # PRs
gh pr checks <n> --watch --interval 15        # suivre la CI
gh pr merge <n> --merge --delete-branch=false # merger
```

## 8. Prochaine action recommandée

**Chantier 4 terminé** (finition livrée) : `server.ts` = bootstrap de **77 lignes**, 125 routes dans 17 routeurs métier, socle `http/` en place, 632 tests verts (dont 216 de caractérisation + 4 F7 + 4 F1 + 5 F2 + 5 F3 + 3 F4 + 3 P1 lot 1 + 15 P1 lot 2 + 8 P1 lot 3 + 2 finition SCA, écrits AVANT chaque déplacement/correctif), STD v2.42. Rien ne reste à faire sur le découpage de `server.ts`.

Piste singleton Prisma dans les tests **écartée le 31/12/2026** : `isolate` vitest vaut `true` par défaut (non surchargé dans `vitest.config.ts`), chaque fichier de test réévalue les modules et aurait de toute façon son propre client — aucun bénéfice, uniquement du risque (`$disconnect()` en afterAll). Indicateurs documentaires resynchronisés le 31/12/2026 : `docs/indicateurs.md` passe à **58 fichiers / 583 tests** (était 40/367, inchangé depuis PR #43), citations alignées dans `AGENTS.md` et `app/README.md`.

Évolutions CDC intégrées le 31/12/2026 (propositions P1–P8 de `CDC_Travail.md`, fichier **local non versionné**) : **intégrateur bancaire universel multi-établissements** (type EnableBanking) et **déploiement local mono-utilisateur + tunnel HTTPS**. Déclinées dans SFD **v1.22** (BAN-19…22, CFG-05 étendu, nouveau §6.15 DEP-01…05), STD **v2.30** (nouveaux §6.4, §9.6, §9.7), MCD/MLD/MPD (évolution **appliquée au lot 1, PR #77** : `ConnexionBanque.referenceExterne`/`sessionIntegrateur`, `CleApi` service `BANQUE_INTEGRATEUR`), maquette **18** + index/README (compteur 19). Plan opérationnel : `docs/mise-en-production-mvp-local.md` (priorisation P0…P3, 12 étapes, failles F1…F12 à instruire avant exposition).

Prochaines pistes (développement) : P0 durcissement sécurité avant toute exposition par tunnel — **F7 (PR #71), F1 (PR #72), F6 (PR #73), F2 (PR #74), F3 (PR #75) et F4 (PR #76) livrées** ; côté code P0 terminé ; restent opérationnels : `ORIGINES_AUTORISEES` obligatoire, 2FA obligatoire en mode exposé, cookie `Secure` paramétrable, traversée de répertoire à lettre de lecteur dans `serveur_statique.py`, API liée à 127.0.0.1, sauvegardes chiffrées — STD §9.7), puis **P1 connecteur intégrateur universel** (STD §9.6) — **côté API TERMINÉ (lots 1–3, PR #77/#78/#79)** ; incrément 2 front engagé — **chantier P1 TERMINÉ (API + front, PR #77 à #82)** ; prochaine action : **mise en production MVP local** — étapes 4–12 de `docs/mise-en-production-mvp-local.md` (base prod + .gitignore, .env exposé, 2FA, tunnel, go/no-go §5 dont **F13 SameSite** à instruire avec un établissement pilote). Détail et check-list : `docs/mise-en-production-mvp-local.md` §2 à §5.

## 9. RAF au 31/12/2026 (soir) — handover de reprise

**État figé** : `main` @ `eb914aa`, CI verte (3 checks), **632 tests / 67 fichiers**, STD **v2.42**, SFD v1.23. **Chantier P1 intégrateur universel TERMINÉ (API + front)** — PR #77 (schéma), #78 (client + routes consentement SCA), #79 (synchronisation RG10/BAN-16/18/07), #80 (front CFG-05), #81 (écran `/banque/integrateur`), #82 (finition SCA : retour 302 API pattern OAuth Shine, badges consentement, Reconnecter). P0 sécurité côté code terminé (PR #71–#76).

### 9.1 RAF prioritaire — mise en production MVP local (guide `docs/mise-en-production-mvp-local.md`)

1. **F5 — audit des secrets** : `JWT_SECRET` actuel 36 caractères ; créer `CLE_CHIFFREMENT_HEX` indépendante (64 caractères hex) dans `app/api/.env` ; vérifier qu'aucun secret ne fuite (logs, git, `git ls-files -v | grep ^S`).
2. **F10 — sauvegardes** : procédure chiffrée (base + `data/pieces`) sur disque externe + **restauration testée**.
3. **Étapes 4–12 du guide** : base `prod.db` + `.gitignore` (F12) ; `.env` de production (`MODE_EXPOSE=true`, `ORIGINES_AUTORISEES`, `TOTP_OBLIGATOIRE=true`, `COOKIE_SECURE=true`, `HOST=127.0.0.1`, `FRONT_URL` = URL publique du front, `INTEGRATEUR_URL_RETOUR=https://<tunnel>/api/v1/connexions-bancaires/integrateur/retour`, `RATE_LIMIT_*` si besoin) ; build front ; activation 2FA TOTP en local (étape 10) ; tunnel Cloudflare (étape 8) ; déclaration des URL de retour (étape 9) ; **go/no-go §5** (dont `python app/verifier-securite-statique.py`).
4. **F13 — SameSite=Strict (nouveau, PR #82)** : le cookie `compta_token` n'est pas joint au retour cross-site de la banque ; l'activation SCA se fait côté serveur (endpoint public à state token) mais l'`authGuard` peut renvoyer vers /login après la redirection 302 → **instruire le comportement réel avec un établissement pilote avant ouverture** ; même limite théorique sur le flux OAuth Shine ; évaluer `SameSite=Lax` si le besoin est confirmé.
5. **F11 — dépendance intégrateur tiers** : RGPD / DPA / durée de conservation à traiter contractuellement avant de connecter un compte réel.

### 9.2 RAF développement (ultérieur, non priorisé)

- Synchronisation automatique/quotidienne et rappels SCA par email.
- Adaptation à un fournisseur réel (EnableBanking) — **configuration seule** (URL + clé CFG-05), le code est provider-agnostic (BAN-20).
- Tests unitaires front en CI (karma absent de la CI actuelle ; porte front = `ng build` + revue).
- Chantiers P2/P3 du CDC (TVA CA3/CA12 avancée, facturation électronique, EDI télédéclaration…).

### 9.3 Gotchas appris le 31/12 (soir) — à connaître avant de coder

- **Angular** : apostrophe **interdite** dans les expressions de template (`[attr.aria-label]` avec `l\'intégrateur` → erreur NG5002) : le `\'` du template literal TypeScript est consommé AVANT le parsing de l'expression Angular. Reformuler sans apostrophe.
- **markdownlint** : un `|` non échappé dans une **cellule de table** → MD056 + cascade de MD038 (93 erreurs sur la ligne de version STD). Échapper en `\|` dans les tables uniquement.
- **Cookie SameSite=Strict** : toute activation SCA/OAuth au retour d'une redirection cross-site doit se faire sur un **endpoint public protégé par state token**, puis redirection 302 vers le front (pattern retenu PR #82, identique au callback OAuth Shine).
- **Clone partagé avec l'autre session** : toujours `test "$(git branch --show-current)" = "<branche>"` dans la MÊME chaîne que `git add/commit/push` ; ne jamais réécrire la branche `docs/teledec-balance-liasse` de l'autre session (docs Teledec EDI-10…13, en attente).
- **Tests vitest** : chaque fichier autonome (`assurerSocleTest()` en `beforeAll`) ; suite complète sur base fraîche (`rm -f prisma/test.db*` + `prisma db push` + `vitest run`) ; `npx prisma generate` après tout changement de `schema.prisma` ; migration validée sur base jetable (`migrate deploy` puis `migrate diff` vide).
- **EOL mixtes** : scripts Python en mode binaire avec normalisation CRLF↔LF et assertions `count==1` par remplacement (atomique par fichier) ; ancres copiées par grep/sed, jamais de mémoire ; ne jamais piper un exit code vers `tail`.

### 9.4 Commandes essentielles (rappel)

- Suite API : `cd app/api && rm -f prisma/test.db prisma/test.db-journal && DATABASE_URL="file:./test.db" npx prisma db push --skip-generate && DATABASE_URL="file:./test.db" npx vitest run`.
- Compile : `cd app/api && npx tsc --noEmit` ; build front : `cd app/web && npm run build`.
- Lint : `npx markdownlint-cli2 <fichiers> > /tmp/x.txt 2>&1; echo "exit=$?"`.
- PR : branche depuis `origin/main` → `gh pr create --base main --head <branche>` → `gh pr checks <n> --watch --interval 20` → `gh pr merge <n> --merge --delete-branch=false` → commit docs post-merge sur `main` (compteurs + handout §3/en-tête/§8 + version STD) → vérifier CI main → supprimer la branche locale.
- Suffixe de commit obligatoire : `Generated by Mistral Vibe.` + `Co-Authored-By: Mistral Vibe <vibe@mistral.ai>`.

### 9.5 Fichiers locaux à NE PAS committer

- `CDC_Travail.md` (racine, non versionné) et `app/api/server.log.bak-20261231-utf16` (untracked, autre session).
- Ne jamais toucher `app/api/prisma/dev.db` ni `app/api/.env` (données réelles ; SIREN interdit `909130999` dans les tests).
