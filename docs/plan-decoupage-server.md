# Plan de découpage de `app/api/src/server.ts`

> Document de cadrage — revue de code, point « découpage de `server.ts` » (points 5–16, hors périmètre de `review.md`).
> **Aucun code modifié par ce document.** Il propose une cible d'architecture et un ordre de migration.
> État analysé : `main` après PR #39 — `server.ts` = **1 912 lignes, 126 routes**, 24 sections délimitées par des commentaires `// ---------- … ----------`.
>
> **Articulation avec la PR #40** : ce plan détaille le chantier 4 (« Découpler `server.ts` en routeurs métier ») de `docs/revue-chantiers.md`. Il en reprend les exigences (tests de caractérisation avant déplacement, préservation de l'ordre des routes, un domaine par PR) et précise la cible technique. Le positionnement relatif aux autres chantiers est traité en §7.

## 1. Constat

- Toutes les routes de l'API sont déclarées dans un seul fichier (`app.get/post/put/delete…` au niveau racine), mêlées à la configuration des middlewares globaux et à des fonctions utilitaires dispersées.
- Un premier routeur a déjà été extrait : `src/routes/banque-oauth.ts` (monté ligne 1621 via `app.use("/api/v1/connexions-bancaires", banqueOauthRouter)`). Le pattern est donc déjà validé dans le dépôt.
- Les sections fonctionnelles existent déjà sous forme de commentaires : le découpage suit ces frontières naturelles, sans réécriture métier.

### Fonctions utilitaires partagées aujourd'hui dispersées dans `server.ts`

| Helper | Ligne | Utilisé par |
| --- | --- | --- |
| `exerciceDeLaSociete()` | 391 | référentiels, états, écritures, exports… |
| `exigeExerciceDeLaSociete()` | 1405 | OD, clôture |
| `gardeCleIA()` | 658 | routes IA/affectation |
| `trancheAnciennete()` | 987 | tableau de bord (aging) |
| `themeRequete()`, `infosSocietePdf()`, `anneesExport()`, `sectionBilanPdf()` | 1151–1183 | exports PDF (HIS-05) |
| Constantes `TYPES_SOCIETE`, `REGIMES_FISCAUX`, `REGIMES_TVA` | 227–229 | référentiel société |
| `EST_UPLOAD_BINAIRE`, config `express.json` | 83–90 | bootstrap |
| `ORIGINES_AUTORISEES`, CORS, anti-CSRF | 52–80 | bootstrap |

### Contrainte structurante (contrat à préserver)

Les tests importent l'application assemblée : `import app from "../src/server"` (supertest), y compris `tests/helpers.ts`. **`server.ts` doit donc continuer à exporter par défaut l'application Express entièrement configurée** (middlewares + tous les routeurs montés). Le découpage est invisible pour les tests tant que ce contrat est tenu.

## 2. Cible d'architecture

```text
app/api/src/
  server.ts                 — racine de composition : création de l'app, middlewares globaux,
                              client Prisma partagé, montage des routeurs, contrôle de santé
                              (/health), app.listen. Export par défaut de `app`
                              (contrat tests préservé). Cible : ~80–100 lignes.
  http/
    prisma.ts               — client Prisma partagé (singleton) — voir §5
    helpers.ts              — exerciceDeLaSociete, exigeExerciceDeLaSociete, gardeCleIA,
                              themeRequete, anneesExport, infosSocietePdf, sectionBilanPdf,
                              trancheAnciennete, constantes référentiels
    middlewares.ts          — ORIGINES_AUTORISEES, cors(), anti-CSRF, EST_UPLOAD_BINAIRE,
                              configuration express.json
  routes/
    auth.ts                 — login, logout, register, mot-de-passe-oublie, reinitialiser,
                              changer-mot-de-passe, moi, admin/demandes, 2FA TOTP
    referentiels.ts         — societe, exercices (hors clôture), journaux, comptes, regles
    organisation.ts         — organisation, organisation/guide, utilisateurs (+rôle)
    ecritures.ts            — CRUD écritures, valider/devalider/valider-masse, exoneration,
                              justifier-selection, lettrage
    etats.ts                — balance, grand-livre, compte-de-resultat, bilan, sig, comparaison
    exports.ts              — exports FEC, CR (csv/pdf), bilan, bilan-complet (HIS-05) + helpers PDF
    cloture.ts              — cloturer/deverrouiller exercice, cloturer-annee, barème IS
    configuration.ts        — clés API (CFG-06), conservation, statut clés (DOC-07)
    flux.ts                 — affectation bancaire : flux, suggestion, corriger, valider-selection,
                              import-csv, rapprochement, memes-tiers, suggestion-document
    pieces.ts               — pièces justificatives + justificatifs (compteurs, lots de transmission)
    tableaux-de-bord.ts     — aging TRV-05
    od.ts                   — OD récurrentes, régularisation, profils prédéfinis
    banque.ts               — connexions PSD2, SCA, synchro, import CSV/export, BAN-04/09
                              (+ montage du routeur oauth existant)
    connexions-bancaires.ts — connexions réelles Qonto/Shine (identifiants, tester, charger-ia…)
    tva.ts                  — paramètre TVA, déclarations CA3/CA12
    factures.ts             — facturation clients (TRV-01) + facturation électronique (FE)
    edi.ts                  — EDI fiscal annuel
```

Chaque routeur suit le pattern existant de `banque-oauth.ts` : `const router = Router()`, routes relatives (`router.get("/ecritures", …)`), montage dans `server.ts` via `app.use("/api/v1", monRouter)` ou avec un préfixe dédié. Le découpage déplace du code **à l'identique** (pas de réécriture métier, pas de changement de comportement).

**Arbitrage de granularité (aligné PR #40)** : la PR #40 propose des routeurs plus regroupés (`etats-exports`, `banque-pieces`, ~9–10 modules) ; ce plan en liste 16 plus fins. Les deux cibles sont compatibles : commencer par les regroupements de la PR #40 réduit le nombre de PR, puis affiner si un module dépasse ~300–400 lignes. Le critère directeur reste **un périmètre métier clair par routeur**, sans dupliquer les services existants.

## 3. Ordre de migration recommandé (pattern « strangler fig »)

**Préalable à chaque déplacement (exigence PR #40 §4.2.5)** : écrire des **tests de caractérisation** qui figent le comportement observable du domaine concerné (URLs, statuts, codes d'erreur, rôles, contrats de réponse) **avant** de déplacer le moindre code. Ces tests servent de filet de sécurité : après déplacement, ils doivent passer sans modification.

À chaque étape : créer le routeur, déplacer les routes telles quelles, monter dans `server.ts`, **exécuter les tests de caractérisation puis la suite complète** (`DATABASE_URL=file:./test.db npx vitest run` sur base vierge) et ne passer à l'étape suivante que si tout est vert. **Un domaine par PR** (exigence PR #40) pour garder des revues et des retours arrière ciblés.

| # | Étape | Modules | Risque | Raison de l'ordre |
| --- | --- | --- | --- | --- |
| 0 | Socle | `http/middlewares.ts`, `http/helpers.ts`, `http/prisma.ts` | Faible | Déplace les helpers sans toucher aux routes ; indispensable avant tout routeur |
| 1 | Modules simples autonomes | `bareme-is`→`cloture.ts`, `tva.ts`, `edi.ts`, `configuration.ts` | Faible | Peu de dépendances croisées, peu de helpers partagés |
| 2 | Auth & référentiels | `auth.ts`, `referentiels.ts`, `organisation.ts` | Moyen | `auth.ts` touche au login/cookie (point 2) : à isoler pour fiabiliser |
| 3 | OD & tableaux de bord | `od.ts`, `tableaux-de-bord.ts` | Moyen | Helpers dédiés (`trancheAnciennete`) à déplacer en étape 0 |
| 4 | Flux & connexions | `flux.ts`, `banque.ts`, `connexions-bancaires.ts` | Moyen | Regroupe tout le domaine bancaire, y compris l'oauth déjà extrait |
| 5 | Pièces & justification | `pieces.ts` | Élevé | Gros volume, helpers `gardeCleIA`, uploads binaires (`EST_UPLOAD_BINAIRE`) |
| 6 | Écritures | `ecritures.ts` | Élevé | Cœur métier, beaucoup d'appels croisés (`exerciceDeLaSociete`, RG9 justification) |
| 7 | États & exports & clôture | `etats.ts`, `exports.ts`, `cloture.ts` (reste) | Élevé | Helpers PDF nombreux, calculs partagés avec `cloture.service.ts` |
| 8 | Finition | `server.ts` réduit au bootstrap ; suppression des sections vidées | Faible | Vérification finale : suite complète + build + revue du diff |

Estimation : 8 étapes, chacune à valider par la suite de tests (359 tests) et le build front inchangé (aucun impact front attendu : les URL et les contrats de réponse ne bougent pas).

## 4. Points de vigilance

- **Contrat de tests** : préserver `export default app` dans `server.ts` (tous les tests en dépendent).
- **Middlewares globaux** : l'ordre de montage compte (helmet → cors → anti-CSRF → express.json → routeurs). Le déplacer dans `http/middlewares.ts` sans changer l'ordre.
- **Ordre des routes paramétrées vs statiques** (exigence PR #40 §4.2.4) : dans Express, une route statique doit être déclarée **avant** une route paramétrée qui la capturerait (ex. `/ecritures/valider-masse` et `/ecritures/justifier-selection` **avant** `/ecritures/:id`). En déplaçant les routes dans des routeurs, préserver cet ordre relatif à l'intérieur de chaque routeur et entre routeurs montés sur le même préfixe.
- **Uploads binaires** : `EST_UPLOAD_BINAIRE` repose sur `req.path` complet (`/api/v1/pieces`…) ; si les routeurs sont montés avec préfixe, vérifier que le chemin résolu reste identique, sinon basculer le test sur `req.originalUrl`. Préserver aussi les parseurs `express.raw` et les limites de taille propres à chaque route d'upload.
- **Helpers partagés** : ne pas dupliquer `exerciceDeLaSociete` dans chaque routeur — les centraliser dans `http/helpers.ts` (étape 0).
- **PrismaClient** : aujourd'hui instancié dans `server.ts` **et** dans plusieurs services (`justification.service.ts`, `parametres-legaux.service.ts`, tests). Profiter du découpage pour introduire un singleton `http/prisma.ts` (voir §5) — à traiter comme un chantier distinct pour limiter le risque.
- **Aucun changement d'URL ni de statut de réponse** : le découpage est purement structurel ; tout écart de comportement constaté par les tests doit être traité comme une régression, pas comme une évolution.

## 5. Chantier connexe (optionnel, à part)

**Singleton Prisma** : `http/prisma.ts` exporte une instance unique, consommée partout (server, routeurs, services). Bénéfices : fin des multiples `new PrismaClient()`, `$disconnect()` centralisé.

- **Services : FAIT** — les 17 services consomment le singleton (remplacement mécanique de `new PrismaClient()` par `import { prisma } from "../http/prisma"`, comportement strictement identique : mêmes options par défaut, instanciation au chargement du module ; `tsc` OK, 583/583 tests verts avant/après, diff limité aux imports + suppression des instanciations).
- **Tests : volontairement inchangés** — les 56 fichiers de tests gardent leur propre client (isolation vitest par fichier, `$disconnect()` en afterAll). Tranché le 31/12/2026 : piste **écartée** — `isolate` vitest vaut `true` par défaut (non surchargé dans `vitest.config.ts`) : chaque fichier réévalue les modules et aurait de toute façon son propre client (aucun bénéfice) ; et passer à `isolate: false` rendrait les `$disconnect()` en afterAll dangereux pour le client partagé entre fichiers.

## 6. Hors périmètre de ce plan

- Réécriture métier ou changement de contrats d'API.
- Découpage des `services/*.service.ts` eux-mêmes (certains sont également volumineux, ex. `cloture.service.ts`, `compta.service.ts`) — à évaluer dans un second temps.
- Les autres chantiers de la PR #40 — **1 (FEC PieceRef/PieceDate)**, **2 (filtrage `societeId` des journaux)**, **3 (harmonisation des chiffres documentaires)** — sont documentés dans `docs/revue-chantiers.md` et font l'objet de PR dédiées ; ils ne sont pas traités ici.

## 7. Positionnement relatif aux autres chantiers (PR #40)

La PR #40 recommande l'ordre de livraison **2 → 1 → 3 → 4** (journaux, FEC, documentation, **découplage en dernier**). Ce plan s'y conforme : le découpage de `server.ts` est un refactoring structurel à risque de régression transverse ; il est pertinent de le réaliser **après** que les contrats ont été sécurisés par :

1. le chantier **2** (journaux) et le point 1 de `review.md` (contrôle `societeId` à la création, déjà livré en PR #39), qui fiabilisent l'isolation multi-sociétés traversée par de nombreuses routes ;
2. des **tests de caractérisation** par domaine (§3), qui figent les contrats HTTP avant tout déplacement.

En pratique, les étapes 0–1 de ce plan (socle `http/` + modules simples) peuvent démarrer en parallèle des chantiers 1–3, car elles ne touchent pas aux routes métier sensibles ; les étapes à risque élevé (écritures, états/exports, pièces) attendront la disponibilité des tests de caractérisation et la stabilisation des chantiers prioritaires.

## Journal d'avancement

- **30/12/2026 — Étape 0, incrément 1 (PR à venir)** : création de `src/http/prisma.ts`
  (client Prisma partagé/singleton) et `src/http/helpers.ts` (constantes TYPES_SOCIETE /
  REGIMES_FISCAUX / REGIMES_TVA, helpers purs `trancheAnciennete` et `themeRequete`).
  `server.ts` importe ces modules ; instanciation Prisma locale et définitions déplacées
  supprimées. **Contrat `export default app` préservé** ; suite complète **367/367 verte** ;
  compilation TS OK. Restent à extraire (incrément suivant) : helpers dépendant de prisma
  (`exerciceDeLaSociete`, `gardeCleIA`, `infosSocietePdf`, `anneesExport`,
  `exigeExerciceDeLaSociete`, `sectionBilanPdf`), helpers PDF à caractères spéciaux
  (`fmtEurPdf`, `fmtPctPdf`) et middlewares globaux (`http/middlewares.ts`).
- **30/12/2026 — Étape 0, incrément 2 (PR à venir)** : extraction des 5 helpers dépendant de
  prisma vers `src/http/helpers.ts` — `exerciceDeLaSociete`, `exigeExerciceDeLaSociete`,
  `gardeCleIA`, `infosSocietePdf`, `anneesExport`. `http/helpers.ts` importe le singleton
  `./prisma`, `aCleIA` et `AuthRequest`. Préalable : cartographie des octets insécables
  (U+00A0/U+202F présents uniquement lignes 1101 et 1163 = `fmtEurPdf`) pour garantir que les
  helpers déplacés en sont indemnes. **367/367 verts** ; `fmtEurPdf` (cluster PDF, à déplacer
  avec le routeur exports) volontairement non touché. Reste : cluster PDF
  (`sectionBilanPdf`/`fmtEurPdf`/`fmtPctPdf`) et middlewares globaux (`http/middlewares.ts`).
- **30/12/2026 — Étape 0, incrément 3 (PR à venir)** : extraction des middlewares globaux
  vers `src/http/middlewares.ts` — `ORIGINES_AUTORISEES`, `middlewareCors` (CORS avec
  credentials), `antiCsrf`, `EST_UPLOAD_BINAIRE` et `parseurJson` (configuration
  `express.json`). Déplacement à l'identique : octets du code préservés (vérifiés par
  comparaison de payload avant/après), seuls les types des paramètres de `antiCsrf` sont
  explicités (`Request`/`Response`/`NextFunction`, sans effet runtime) et l'indentation
  ajustée à la nouvelle imbrication. L'**ordre de montage contractuel** (helmet → cors →
  anti-CSRF → express.json → routeurs) reste piloté par `server.ts`, qui monte les
  middlewares importés (`helmet` reste en tête). Préalables vérifiés : aucun espace
  insécable dans le bloc déplacé (U+00A0/U+202F uniquement dans `fmtEurPdf`, lignes 1057 et
  1110 après déplacement) et pas de dotenv — l'évaluation de `ORIGINES_AUTORISEES` au
  chargement du module est sans effet de bord. **367/367 verts** sur base vierge ;
  `tsc --noEmit` OK. `server.ts` : 1 877 → 1 840 lignes (126 routes inchangées). Reste :
  cluster PDF (`sectionBilanPdf`/`fmtEurPdf`/`fmtPctPdf`, à déplacer avec le routeur
  exports) puis migration des routes par domaine (étapes 1–8).
- **30/12/2026 — Étape 1, domaine TVA (PR à venir)** : premier routeur métier extrait —
  `src/routes/tva.ts` (5 routes TVA-01…06), monté dans `server.ts` sur `/api/v1/tva` à la
  place exacte du bloc d'origine (ordre de matching préservé). Préalable respecté :
  `tests/caracterisation-tva.test.ts` (7 tests : 401 sur les 5 routes, rôles 403 mutations /
  200 lectures, codes métier 404 NOT_FOUND / 400 / 422) écrit **avant** le déplacement et
  vert sur le code en place, en complément de `tests/tva.test.ts` existant. Déplacement à
  l'identique : corps des handlers préservés octet par octet, mapping des 5 chemins
  (`/api/v1/tva` + chemin relatif) vérifié par script. **374/374 verts avant et après**
  (367 + 7 caractérisation) sur base vierge ; `tsc --noEmit` OK. `server.ts` : 1 840 →
  1 806 lignes (121 routes restantes + 5 dans le routeur = 126). STD passée en **v2.10**
  (organisation du code §1/§3, middlewares globaux §4). Reste étape 1 : edi, configuration,
  bareme-is (→ `cloture.ts`).
- **30/12/2026 — Étape 1, domaine EDI (PR à venir)** : second routeur extrait —
  `src/routes/edi.ts` (7 routes EDI-01…09), monté sur `/api/v1/edi` à la place exacte du
  bloc d'origine. Préalable respecté : `tests/caracterisation-edi.test.ts` (6 tests : 401
  sur les 7 routes, 403 mutations CLOTURE / 200 lectures en SAISIE, 404 NOT_FOUND
  liasse/exercice inexistants, 422 exercice non clôturé EDI-02, contrats `liasses[]` /
  calendrier) écrit **avant** le déplacement et vert sur le code en place — exercice 2098
  dédié non clôturé pour un 422 déterministe, nettoyé en afterAll. Déplacement à
  l'identique : corps des handlers préservés octet par octet, mapping des 7 chemins
  vérifié par script (ancres avec guillemet+virgule pour lever l'ambiguïté
  `/liasses` vs `/liasses/:id/export`). **380/380 verts avant et après** sur base vierge ;
  `tsc --noEmit` OK. `server.ts` : 1 806 → 1 742 lignes. STD passée en **v2.11**. Reste
  étape 1 : configuration, bareme-is (→ `cloture.ts`).
- **30/12/2026 — Étape 1, domaine Configuration (PR à venir)** : troisième routeur extrait —
  `src/routes/configuration.ts` (4 routes CFG-06/DOC-07/BAN-09 issues de **3 blocs
  dispersés** de `server.ts` : clés API ligne ~544, cles/statut ligne ~1537, conservation
  ligne ~1729 dans la section BAN-04), montées sur `/api/v1/configuration` via un mount
  unique placé à la position du 1er bloc. Préalable respecté :
  `tests/caracterisation-configuration.test.ts` (6 tests : 401 sur les 4 routes, 403 SAISIE
  sur les 3 routes CLOTURE, conservation 200 en SAISIE avec contrat BAN-09, 400 BAD_REQUEST,
  contrat cles/statut DOC-07, round-trip PUT/GET service dédié CARAC-CFG sans
  valeurChiffree) écrit **avant** et vert sur le code en place. Déplacement à l'identique
  (payload + mapping des 4 chemins vérifiés ; remplacements en ordre décroissant de lignes ;
  import `chiffrer` déplacé dans le routeur). **386/386 verts avant et après** sur base
  vierge ; `tsc --noEmit` OK. `server.ts` : 1 742 → 1 716 lignes. STD passée en **v2.12**.
  Reste étape 1 : bareme-is (→ `cloture.ts`).
- **30/12/2026 — Étape 1, domaine Barème IS (PR à venir) — ÉTAPE 1 TERMINÉE** : quatrième
  et dernier routeur de l'étape 1 — `src/routes/cloture.ts` (2 routes HIS-11 bareme-is),
  monté sur `/api/v1` (chemins relatifs `/bareme-is` ; le routeur accueillera les routes de
  clôture à l'étape 7). Le bloc d'origine contenait un **import mid-file** (ligne 1235),
  remonté dans l'en-tête du routeur ; les routes HIS-10 voisines (cloturer-annee,
  deverrouiller) restent dans `server.ts` avec un en-tête de section dédié. Préalable
  respecté : `tests/caracterisation-bareme-is.test.ts` (7 tests : 401 GET+PUT, PUT 403
  même en CLOTURE — ADMINISTRATEUR requis, GET 200 en CLOTURE, contrat
  `{ annee, tranches[], parDefaut }` + `?annee=`, 400 anneeApplication invalide et 422
  tranche incomplète en admin sans mutation) écrit **avant** et vert sur le code en place,
  avec user ADMINISTRATEUR dédié (statut ACTIF requis au login). Déplacement à l'identique
  (payload + mapping des 2 chemins vérifiés). **393/393 verts avant et après** sur base
  vierge ; `tsc --noEmit` OK. `server.ts` : 1 716 → 1 687 lignes. STD passée en **v2.13**.
  **Bilan étape 1** : 4 domaines extraits (tva, edi, configuration, bareme-is) en 4 PR,
  18 routes déplacées, +26 tests de caractérisation (367 → 393), comportement inchangé
  partout. Reste : cluster PDF (avec le routeur exports) puis étapes 2–7.
- **30/12/2026 — Domaine Exports + cluster PDF (PR à venir)** : `src/routes/exports.ts`
  créé — 4 routes HIS-05 (FEC, compte-de-résultat CSV/PDF, bilan, bilan-complet) issues de
  **3 régions dispersées** de `server.ts`, + le **cluster PDF** (`fmtEurPdf`, `fmtPctPdf`,
  `sectionBilanPdf`) placé en tête de module. Mount unique `app.use("/api/v1/exports",
  exportsRouter)` à la position de la route FEC ; ordre relatif des 4 routes préservé
  (chemins statiques distincts, aucune capture). **Gotcha insécables traité** : les 2 lignes
  contenant U+00A0/U+202F (fmtEurPdf + fmtEur inline de la route CR) sont préservées
  **octet par octet** (vérification dans le script + grep indépendant : 0 dans server.ts,
  2 dans exports.ts lignes 35 et 87). Préalable respecté :
  `tests/caracterisation-exports.test.ts` (11 tests : 401 sur les 4 routes, 403
  multi-sociétés, contrats FEC/CR/bilan/bilan-complet CSV+PDF avec en-têtes
  Content-Type/Disposition, filtres annee/annees/theme/format, rôle SAISIE 200) écrit
  **avant** et vert sur le code en place — 2 écritures validées dédiées (N et N-1) pour un
  comparatif déterministe. Imports nettoyés dans server.ts (exportFEC, crComparatif,
  bilanComparatif, pdf.service dont `genererPdf` déjà inutilisé, themeRequete/infosSocietePdf/
  anneesExport). **404/404 verts avant et après** sur base vierge ; `tsc --noEmit` OK.
  `server.ts` : 1 687 → 1 507 lignes. STD passée en **v2.14**. Reste : étapes 2–7.
- **30/12/2026 — Étape 2, domaine Auth (PR à venir)** : `src/routes/auth.ts` créé — 12 routes
  (login, logout, moi, register AUT-01, admin/demandes GET+PUT AUT-02/03, mot-de-passe-oublie
  AUT-04, reinitialiser AUT-05, changer-mot-de-passe, totp init/activer/desactiver) issues de
  **2 régions** (section Auth + section 2FA TOTP). Mount unique `app.use("/api/v1", authRouter)`
  à la position d'origine de la section Auth (premières routes du fichier) ; région TOTP
  remplacée par un marqueur. Ordre relatif préservé (GET /admin/demandes avant PUT
  /admin/demandes/:id). **Domaine sensible** (revue sécurité point 2 : cookie HttpOnly
  `compta_token` SameSite=Strict posé au login / effacé au logout, contrôle TOTP au login) —
  logique non modifiée. Préalable respecté : `tests/caracterisation-auth.test.ts` (13 tests :
  400/401 login, contrat nominal avec **Set-Cookie compta_token HttpOnly SameSite=Strict**,
  logout + clearCookie, /moi, register 422/409/201 EN_ATTENTE non connectable, admin/demandes
  403 CLOTURE + 200 admin + 422/404, mot-de-passe-oublie réponse générique identique,
  reinitialiser 400/400 JETON_INVALIDE/422, changer-mot-de-passe 400/422/401, TOTP 401×3)
  écrit **avant** et vert sur le code en place — mutations confinées à des users dédiés
  (préfixe carac-auth), nettoyés en afterAll. Imports nettoyés (argon2, crypto, totp.service,
  signToken/COOKIE_SESSION). **417/417 verts avant et après** sur base vierge ;
  `tsc --noEmit` OK. `server.ts` : 1 507 → 1 361 lignes. STD passée en **v2.15**. Reste
  étape 2 : referentiels, organisation.
- **30/12/2026 — Étape 2, domaine Référentiels (PR à venir)** : `src/routes/referentiels.ts`
  créé — 7 routes (GET/PUT societe CFG-07/08, GET exercices + anneesEcritures HIS-07,
  GET comptes, GET journaux, GET/POST regles, DELETE regles/:id) issues de **3 régions
  dispersées** (section Référentiels, fin de section Organisation, section Affectation).
  Mount unique `app.use("/api/v1", referentielsRouter)` à la position de la section
  Référentiels ; ordre relatif préservé ; les routes /exercices/:id/cloturer* (étape 7)
  restent dans server.ts (le routeur ne les déclare pas, méthodes/formes distinctes).
  Préalable respecté : `tests/caracterisation-referentiels.test.ts` (12 tests : 401 sur
  8 déclarations, 403 PUT societe et POST regles en SAISIE, lectures 200 en SAISIE,
  validations 422 du PUT societe sans mutation, contrats societe isolée par societeId,
  exercices + anneesEcritures, comptes 403/200, journaux, regles 200/400/404) écrit
  **avant** et vert sur le code en place — aucune mutation d'état partagé. Imports
  nettoyés (constantes TYPES_SOCIETE/REGIMES_FISCAUX/REGIMES_TVA migrent dans le routeur).
  **429/429 verts avant et après** sur base vierge ; `tsc --noEmit` OK. `server.ts` :
  1 361 → 1 240 lignes. STD passée en **v2.16**. Reste étape 2 : organisation.
- **30/12/2026 — Étape 2, domaine Organisation (PR à venir)** : `src/routes/organisation.ts`
  créé — 4 routes (GET /organisation ORG-01/02/04, POST /organisation/guide ORG-03,
  GET /utilisateurs ORG-05, PUT /utilisateurs/:id/role ORG-05) issues de la section
  Organisation de server.ts. Mount unique `app.use("/api/v1", organisationRouter)` à la
  position de la section ; ordre relatif préservé. Contrat d'upload binaire inchangé :
  `POST /organisation/guide` garde son `express.raw` 10 Mo et le parseur JSON global
  (monté avant les routeurs) continue de l'exonérer via `EST_UPLOAD_BINAIRE` (chemin
  complet visible). Préalable respecté : `tests/caracterisation-organisation.test.ts`
  (11 tests : 401 sur les 4 routes, 403 guide et PUT role en SAISIE, lectures 200 en
  SAISIE, contrats GET /organisation { societe, moi, utilisateurs, normes } et
  GET /utilisateurs filtrés par societeId triés par email, PUT role 422 role invalide /
  403 cible introuvable / 403 propre compte, guide 400 contenu vide / 422
  TEXTE_NON_EXTRACTIBLE) écrit **avant** et vert sur le code en place — aucune mutation
  d'état partagé (GET + requêtes en échec uniquement). Imports nettoyés (`extraireTexte`
  migre dans le routeur). **440/440 verts avant et après** sur base vierge ;
  `tsc --noEmit` OK. `server.ts` : 1 240 → 1 165 lignes. STD passée en **v2.17**.
  **Étape 2 terminée** (auth, referentiels, organisation). Reste : étapes 3–7 (od,
  tableaux-de-bord, flux, banque, connexions-bancaires, pieces, ecritures, etats,
  cloture-reste, factures).
- **30/12/2026 — Étape 3, domaine OD (PR à venir)** : `src/routes/od.ts`
  créé — 11 routes (GET/POST /od-modeles, DELETE /od-modeles/:id,
  POST /od-modeles/:id/generer, POST /od-modeles/executer, GET /od/regularisations,
  POST /od/regularisation, POST /od/suggestion OD-05, GET/POST /profils-regularisation,
  DELETE /profils-regularisation/:id) issues des sections « OD récurrentes et
  régularisation » et « Profils de régularisation prédéfinis » de server.ts. Mount unique
  `app.use("/api/v1", odRouter)` à la position de la section OD ; ordre relatif préservé
  (notamment /od-modeles/:id/generer avant /od-modeles/executer). Préalable respecté :
  `tests/caracterisation-od.test.ts` (19 tests : 401 sur les 11 routes, 403 DELETE en
  SAISIE, lectures 200 en SAISIE, créations sans requireRole accessibles en SAISIE,
  contrats de lecture — modeles[], regularisations CCA/PCA/FNP/FAE/TVA avec libelle et
  comptes, profils[] avec lignes désérialisées — validations sans mutation : 422 modèle
  (champs manquants, fréquence inconnue, introuvable), 403 exercice inexistant sur
  generer/executer/regularisation, 422 type de régularisation inconnu, 400 suggestion
  sans libellé, 400/404 profils) écrit **avant** et vert sur le code en place — aucune
  mutation d'état partagé. Imports nettoyés (bloc od.service et
  exigeExerciceDeLaSociete migrent dans le routeur). **459/459 verts avant et après**
  sur base vierge ; `tsc --noEmit` OK. `server.ts` : 1 165 → 1 034 lignes. STD passée
  en **v2.18**. Reste étape 3 : tableaux-de-bord.
- **30/12/2026 — Étape 3 (fin), domaine Tableaux de bord (PR à venir)** :
  `src/routes/tableaux-de-bord.ts` créé — 1 route (GET /tableaux-de-bord/aging,
  TRV-05 avancé : aging créances 411 / dettes 401 par ancienneté, alertes, compteurs
  de justification JUS-32), issue de la section « TRV-05 avancé : tableau de bord » de
  server.ts. Mount unique `app.use("/api/v1", tableauxDeBordRouter)` à la position de
  la section. Préalable respecté : `tests/caracterisation-tableaux-de-bord.test.ts`
  (6 tests : 401 sans token, 403 exercice inexistant, 403 exercice d'une autre société,
  200 en SAISIE — lecture ouverte à tout rôle authentifié, contrat de réponse
  { aging: { creances, dettes } avec buckets 0-30/31-60/61-90/>90 et total = somme,
  alertes[], justification { nonJustifiees, aTransmettre } }, paramètre annee : année
  sans écritures → aging à zéro) écrit **avant** et vert sur le code en place —
  uniquement des GET, entités dédiées nettoyées en afterAll. Imports nettoyés
  (`trancheAnciennete` migre dans le routeur). **465/465 verts avant et après** sur base
  vierge ; `tsc --noEmit` OK. `server.ts` : 1 034 → 978 lignes. STD passée en **v2.19**.
  **Étape 3 terminée** (od, tableaux-de-bord). Reste : étapes 4–7 (flux, banque,
  connexions-bancaires, pieces, ecritures, etats, cloture-reste, factures) puis finition.
- **30/12/2026 — Étape 4, domaine Flux (PR à venir)** : `src/routes/flux.ts`
  créé — 10 routes d'affectation bancaire en **2 régions** : la section « Affectation
  bancaire (AFF) » (GET /flux, POST /flux/import, POST /flux/import-csv — déclaration
  multi-lignes avec `express.text`, POST /flux/:id/suggestion, POST /flux/:id/affecter,
  POST /flux/:id/corriger, POST /flux/valider-selection, GET /flux/memes-tiers,
  POST /flux/suggestion-document) et GET /flux/rapprochement (BAN-06, auparavant dans
  la section Banque, remplacée par un marqueur). Mount unique
  `app.use("/api/v1", fluxRouter)` à la position de la section AFF ; ordre relatif
  préservé. Contrat d'import inchangé : le parseur JSON global (monté avant les
  routeurs) continue de traiter les corps JSON de /flux/import-csv, `express.text`
  ne prenant que text/csv, text/plain, application/octet-stream. Préalable respecté :
  `tests/caracterisation-flux.test.ts` (16 tests : 401 sur les 10 routes, 403 corriger
  et valider-selection en SAISIE, lectures 200 en SAISIE, contrats GET /flux
  { flux[], annee, anneesFlux[] } et GET /flux/rapprochement { rapproches, alertes[] },
  validations sans mutation — import [] → 201 importes 0, import-csv 400/422,
  flux inexistants 422 sur suggestion/affecter/corriger/memes-tiers (avant toute
  écriture, y compris avant le backfill de tiers), valider-selection ids [] → 200
  valides 0, suggestion-document 400) écrit **avant** et vert sur le code en place.
  Imports nettoyés (bloc affectation.service, anneesFlux/importerCsvBancaire/listerFlux,
  recalculerJustificationFlux, rapprochement, gardeCleIA, aCleIA migrent dans le
  routeur ; ne restent dans server.ts que cleDate, compteursJustification, etc.).
  **481/481 verts avant et après** sur base vierge ; `tsc --noEmit` OK.
  `server.ts` : 978 → 846 lignes. STD passée en **v2.20**. Reste étape 4 : banque,
  connexions-bancaires.
- **30/12/2026 — Étape 4, domaine Banque (PR à venir)** : `src/routes/banque.ts`
  créé — 9 routes en **2 régions** : la section « Banque : connexions PSD2, SCA,
  synchro, CSV » (GET/POST /banque/connexions, DELETE /banque/connexions/:id, POST
  /banque/connexions/:id/synchroniser, POST /banque/connexions/:id/renouveler-sca,
  GET /banque/rappels-sca, POST /banque/import-csv, POST /banque/import-export —
  express.raw 25 Mo) et POST /banque/connexions/:id/pieces (BAN-04, section dédiée,
  remplacée par un marqueur). Mount unique `app.use("/api/v1", banqueRouter)` à la
  position de la section Banque ; ordre relatif préservé. Contrat d'upload binaire
  inchangé : EST_UPLOAD_BINAIRE exonère toujours /api/v1/banque/import-export du
  parseur JSON global (monté avant les routeurs). Le montage du routeur OAuth2 existant
  (banque-oauth.ts) reste dans server.ts. Préalable respecté :
  `tests/caracterisation-banque.test.ts` (13 tests : 401 sur les 9 routes, 403 DELETE
  en SAISIE, synchroniser sans requireRole caractérisé (422 pas 403 en SAISIE), contrat
  GET /banque/connexions { connexions[] }, validations sans mutation — connexions
  inexistantes 422 sur delete/synchroniser/renouveler-sca/pieces, import-csv 400 sans
  csv, import-export 422 format non reconnu et 400 fichier vide) écrit **avant** et
  vert sur le code en place — avec deux corrections issues de la baseline (champs vides
  pour connecterCompte car String(undefined) est truthy ; 400 et non 422 sur corps vide
  car typeis.hasBody est vrai avec Content-Length: 0). GET /banque/rappels-sca non
  exercé hors 401 (rappelsSCA met à jour les statuts) et import-csv valide non exercé
  (audit tracé même à 0 import). Imports nettoyés (blocs banque.service et
  export-bancaire.service migrent dans le routeur). **494/494 verts avant et après**
  sur base vierge ; `tsc --noEmit` OK. `server.ts` : 846 → 768 lignes. STD passée en
  **v2.21**. Reste étape 4 : connexions-bancaires.
- **30/12/2026 — Étape 4 (fin), domaine Connexions bancaires (PR à venir)** :
  `src/routes/connexions-bancaires.ts` créé — 7 routes (GET /connexions-bancaires,
  PUT/DELETE /connexions-bancaires/:fournisseur, POST /connexions-bancaires/:fournisseur/tester,
  POST /connexions-bancaires/:fournisseur/synchroniser, GET
  /connexions-bancaires/:fournisseur/annees-disponibles BAN-18, POST
  /connexions-bancaires/:fournisseur/charger-ia BAN-17), issues de la section « Connexions
  bancaires réelles Qonto / Shine » de server.ts. Mount `app.use("/api/v1",
  connexionsBancairesRouter)` placé juste après le montage du routeur OAuth2 existant
  (`app.use("/api/v1/connexions-bancaires", banqueOauthRouter)`) qui RESTE dans server.ts :
  ordre relatif préservé, aucun chevauchement de chemins (OAuth = /SHINE/oauth/*,
  présentes = /:fournisseur/*). Préalable respecté :
  `tests/caracterisation-connexions-bancaires.test.ts` (14 tests : 401 sur les 7 routes,
  403 PUT/DELETE en SAISIE (CLOTURE requis), GET ouvert à tout rôle, contrat
  GET /connexions-bancaires { fournisseurs[] avec id/nom/champsRequis/connecte },
  retours précoces sans mutation ni réseau — fournisseur inconnu 404 INCONNU sur
  PUT/DELETE/tester/synchroniser/annees-disponibles/charger-ia, PUT QONTO identifiants
  vides 400 BAD_REQUEST (avant upsert), annees-disponibles/charger-ia non-SHINE 422
  UNPROCESSABLE) écrit **avant** et vert sur le code en place. Chemins SHINE avec
  connecteur configuré et PUT/DELETE/tester/synchroniser sur fournisseur valide non
  exercés (appels réseau réels / mutations d'état partagé) — couverts par
  tests/connecteur-studio.test.ts et tests/connexions-banques.test.ts. Imports nettoyés
  (bloc banque-connecteurs.service migre dans le routeur). **508/508 verts avant et
  après** sur base vierge ; `tsc --noEmit` OK. `server.ts` : 768 → 694 lignes.
  STD passée en **v2.22**. **Étape 4 terminée** (flux, banque, connexions-bancaires).
  Reste : étapes 5–7 (pieces, ecritures, etats, cloture-reste, factures) puis finition.
- **31/12/2026 — Étape 5, domaine Pièces & justification (PR #62)** : `src/routes/pieces.ts`
  créé — 12 routes en **2 régions** : la section « Pièces justificatives (AFF-06/08/11,
  BAN-08/12) » (POST /pieces — upload binaire express.raw, limite dérivée de
  TAILLE_MAX_PIECE —, GET /pieces, GET /pieces/:id/ecritures, POST /pieces/:id/ecritures,
  GET /pieces/:id, GET /pieces/:id/fichier, POST /pieces/:id/rattacher, DELETE /pieces/:id)
  et la section « Justification des écritures : compteurs et lots de transmission
  (SFD §6.14) » (GET /justificatifs/compteurs JUS-32, GET /justificatifs/lots, POST
  /justificatifs/lots, POST /justificatifs/lots/:id/transmettre). Mount unique
  `app.use("/api/v1", piecesRouter)` à la position de la section Pièces ; ordre relatif
  préservé (GET /pieces/:id/ecritures avant GET /pieces/:id, etc.). Contrat d'upload
  binaire inchangé : POST /pieces garde son express.raw et le parseur JSON global (monté
  avant les routeurs) continue de l'exonérer via EST_UPLOAD_BINAIRE ("/api/v1/pieces",
  chemin complet visible avant routage). PUT /ecritures/:id/exoneration et POST
  /ecritures/justifier-selection, voisines dans server.ts, RESTENT en place — elles
  migreront avec le domaine ecritures à l'étape 6. Préalable respecté :
  `tests/caracterisation-pieces.test.ts` (25 tests : 401 sur les 12 routes, 403 DELETE
  /pieces/:id et POST /justificatifs/lots/:id/transmettre en SAISIE (VALIDATION/CLOTURE
  requis), lectures 200 en SAISIE, dépôt sans requireRole caractérisé (400 pas 403),
  contrats de lecture pieces[] / lots[] / compteurs { nonJustifiees, aTransmettre },
  branche ?tri=exercice,date JUS-16, pièce inexistante 404 NOT_FOUND (GET :id,
  :id/ecritures, :id/fichier, POST :id/ecritures) et 422 UNPROCESSABLE (rattacher,
  DELETE), validations sans mutation — 400 cible absente / datePiece mal formée /
  contenu vide / ecritureIds absent / nom de lot vide, 422 flux inexistant (contrôle
  dans deposerPiece avant toute écriture disque/DB), 404 lot inexistant, 403 exercice
  d'une autre société sur compteurs, aller-retour de dépôt binaire 201 → GET meta +
  texteExtrait → GET fichier → DELETE 200 { ok: true } → 404, et 409 DOUBLON avec
  piece.id de la pièce existante) écrit **avant** et vert sur le code en place —
  mutations confinées au préfixe dédié carac-pieces-, nettoyé en afterAll (lignes Prisma
  et fichiers disque) ; seul un user SAISIE dédié créé (nettoyé en afterAll).
  Déplacement à l'identique par script : payload vérifié **octet par octet** hors les
  12 lignes de déclaration (app.METHODE("/api/v1/…") → router.METHODE("/…")), mapping
  des 12 chemins vérifié, 0 octet insécable (U+00A0/U+202F) dans les blocs déplacés.
  Imports nettoyés dans server.ts : pieces.service réduit à `pieceDeLaSociete` (encore
  utilisé par justifier-selection), justification.service réduit à
  `recalculerStatutJustification` + `nonJustifieesExercice` (encore utilisés par les
  routes écritures et clôture) ; migrent dans le routeur : deposerPiece, listerPieces,
  rattacherPiece, supprimerPiece, metaPiece, cheminAbsolu, ErreurDoublon, ErreurTaille,
  TAILLE_MAX_PIECE, recalculerJustificationsPiece, compteursJustification (+ audit,
  prisma, auth déjà importés par ailleurs). **533/533 verts AVANT et APRÈS** sur base
  vierge (508 + 25 caractérisation) ; `tsc --noEmit` OK dans les deux états.
  `server.ts` : 694 → 506 lignes (30 routes restantes). STD passée en **v2.23**.
  Reste : étapes 6–7 (ecritures, etats, cloture-reste, factures) puis finition.
- **31/12/2026 — Étape 6, domaine Écritures (PR #63)** : `src/routes/ecritures.ts`
  créé — 12 routes issues de **3 régions** de server.ts : la section « Écritures »
  (GET /ecritures, POST /ecritures, POST /ecritures/:id/valider, POST
  /ecritures/valider-masse, GET /ecritures/:id, PUT /ecritures/:id, POST
  /ecritures/:id/devalider, POST /ecritures/:id/annuler), les routes voisines de la
  section Pièces (PUT /ecritures/:id/exoneration JUS-27, POST
  /ecritures/justifier-selection JUS-36) et la section « Lettrage bancaire (AFF-04) »
  (POST /ecritures/lettrer, GET /lettrage). Mount unique
  `app.use("/api/v1", ecrituresRouter)` à la position de la section Écritures ; ordre
  relatif préservé. **Analyse de capture préalable** (point de vigilance §4) : les
  chemins statiques valider-masse / justifier-selection / lettrer ont un nombre de
  segments distinct des routes paramétrées (:id/valider, :id/devalider, :id/annuler,
  :id/exoneration) et aucune route POST /ecritures/:id n'existe — aucun chevauchement,
  et aucun autre routeur monté ne déclare de chemin /ecritures ou /lettrage : le
  montage unique en tête de fichier est sans effet de bord. Préalable respecté :
  `tests/caracterisation-ecritures.test.ts` (19 tests : 401 sur les 12 routes, 403 en
  SAISIE sur valider/valider-masse/devalider/annuler/lettrer (VALIDATION|CLOTURE
  requis), preuves d'absence de requireRole en SAISIE (400 création, 404 exoneration,
  400 justifier-selection, 200 modification d'un brouillard dédié), contrats de
  lecture ecritures[] / lettrages[], contrats d'erreur distincts figés (403 FORBIDDEN
  sur introuvable pour PUT :id et valider/devalider/annuler, 404 NOT_FOUND pour
  GET :id et exoneration), valider-masse 200 { valides, erreurs } non bloquant,
  lettrage 400/422, aller-retour métier sur entités dédiées — cycle de vie OD complet
  (création 201 BROUILLARD + RG9 EXONEREE, GET, PUT, valider-masse, devalider,
  valider avec avertissement JUS-35 null hors BQ, annuler ANNULEE + OD inverse tracée
  par numero unique) et cycle BQ (NON_JUSTIFIEE, exoneration JUS-27 EXONEREE puis
  retour, annuler sur brouillard 422, valider avec avertissement JUS-35) — écrit
  **avant** et vert sur le code en place ; mutations confinées au préfixe dédié
  carac-ecritures- + OD inverse (libellé dérivé du numero unique), nettoyées en
  afterAll (lignes puis écritures) ; seul un user SAISIE dédié créé (nettoyé en
  afterAll). Déplacement à l'identique par script : payload vérifié **octet par octet**
  hors les 12 lignes de déclaration, mapping des 12 chemins vérifié, 0 octet
  insécable (U+00A0/U+202F) dans les blocs déplacés. Imports nettoyés dans server.ts :
  compta.service réduit à `balance`, `grandLivre`, `audit` (encore utilisés par les
  états et la clôture) ; suppressions des imports `pieceDeLaSociete` (pieces.service)
  et `cleDate` (csv-bancaire.service) devenus inutiles ; justification.service réduit
  à `nonJustifieesExercice` (encore utilisé par la clôture) ; migrent dans le routeur :
  creerEcriture, validerEcriture, annulerEcriture, devaliderEcriture, modifierEcriture,
  lettrerLignes, listerLettrage, EcritureInput, cleDate, recalculerStatutJustification,
  pieceDeLaSociete. **552/552 verts AVANT et APRÈS** sur base vierge (533 + 19
  caractérisation) ; `tsc --noEmit` OK dans les deux états. `server.ts` : 506 → 309
  lignes (18 routes restantes). STD passée en **v2.24**. Reste : étape 7 (etats,
  cloture-reste, factures) puis finition.
- **31/12/2026 — Étape 7 (1/3), domaine États (PR #64)** : `src/routes/etats.ts`
  créé — 6 routes issues de **2 régions** de server.ts : la section « États »
  (GET /etats/balance, GET /etats/grand-livre) et la section « États financiers,
  comparaison et clôture (HIS-01…06) » (GET /etats/compte-de-resultat, GET
  /etats/bilan, GET /etats/sig, GET /etats/comparaison HIS-02). Mount unique
  `app.use("/api/v1", etatsRouter)` à la position de la section États ; les 6 routes
  sont des GET statiques sans requireRole (authMiddleware seul) : aucune capture
  possible avec les autres routeurs (aucun ne déclare de chemin /etats ; le routeur
  exports est monté sur le préfixe distinct /api/v1/exports). Préalable respecté :
  `tests/caracterisation-etats.test.ts` (11 tests : 401 sur les 6 routes, 200 en
  SAISIE — aucun requireRole, 403 FORBIDDEN « Exercice d'une autre société » sur
  exercice inexistant pour les 5 routes scopées exercice, contrats de lecture sur
  socle en lecture seule — balance/grandLivre/compteDeResultat/bilan/sig avec
  branches ?annee= et ?compte=, comparaison { exerciceReference, etats[],
  variations[] } avec ids inexistants → etats/variations vides (filtre societeId
  dans le service, pas de 403) — écrit **avant** et vert sur le code en place ;
  aucune mutation, seul un user SAISIE dédié créé (nettoyé en afterAll). Déplacement
  à l'identique par script : payload vérifié **octet par octet** hors les 6 lignes
  de déclaration, mapping des 6 chemins vérifié, 0 octet insécable. Imports nettoyés
  dans server.ts : compta.service réduit à `audit` (encore utilisé par la clôture) ;
  cloture.service réduit à `cloturerExercice`, `cloturerAnnee`,
  `deverrouillerExercice` ; suppression de l'import `http/helpers`
  (`exerciceDeLaSociete` migré dans le routeur, devenu inutilisé dans server.ts) ;
  migrent dans le routeur : balance, grandLivre, compteDeResultat, bilan, sig,
  comparaison, exerciceDeLaSociete. **563/563 verts AVANT et APRÈS** sur base
  vierge (552 + 11 caractérisation) ; `tsc --noEmit` OK dans les deux états.
  `server.ts` : 309 → 258 lignes (12 routes restantes). STD passée en **v2.25**.
  Reste : étape 7 (2/3 cloture-reste, 3/3 factures) puis finition.
- **31/12/2026 — Étape 7 (2/3), domaine Clôture (reste) (PR #65)** : les 3 routes
  de clôture restantes rejoignent le routeur **existant** `src/routes/cloture.ts`
  (barème IS, étape 1) — POST /exercices/:id/cloturer (HIS-06/03/04, avec contrôle
  JUS-33 et garde-fou dateCloture), POST /exercices/:id/cloturer-annee (HIS-10),
  POST /exercices/:id/deverrouiller (HIS-03/04). Insertions avant
  `export default router;`, montage inchangé (`app.use("/api/v1", clotureRouter)`) :
  les requêtes sont désormais servies à la position du montage (plus bas dans le
  fichier) — aucun capture entre-temps (rien ne déclare de chemin /exercices en POST
  ; referentiels ne déclare que des GET /exercices). Dans le routeur, aucun
  chevauchement (segments littéraux cloturer / cloturer-annee / deverrouiller
  distincts). Préalable respecté : `tests/caracterisation-cloture.test.ts` (8 tests :
  401 sur les 3 routes, 403 en SAISIE (rôle CLOTURE requis), contrats distincts figés
  — 403 FORBIDDEN en route sur exercice inexistant pour cloturer/cloturer-annee vs
  422 UNPROCESSABLE du service pour deverrouiller (pas de contrôle en route) —,
  422 DATE_CLOTURE_HORS_EXERCICE avant JUS-33 et toute mutation, 400 annee non
  entière, 422 exercice non verrouillé, aller-retour déverrouillage sur exercice
  dédié 2098 verrouillé : motif court 422 sans mutation puis motif valide 200
  { id, verrouille: false } effectif) écrit **avant** et vert sur le code en place —
  mutations confinées à 2 exercices dédiés (2097 libre / 2098 verrouillé, années hors
  des autres suites) supprimés en afterAll ; seul un user SAISIE dédié créé. Déplacement
  à l'identique par script : payload vérifié **octet par octet** hors les 3 lignes de
  déclaration, 0 octet insécable ; commentaire doc de cloture.ts mis à jour. Imports
  nettoyés dans server.ts : suppressions des imports `prisma` (http/prisma),
  `audit` (compta.service), `cloturerExercice/cloturerAnnee/deverrouillerExercice`
  (cloture.service) et `nonJustifieesExercice` (justification.service), tous devenus
  inutiles ; migrent dans le routeur. **571/571 verts AVANT et APRÈS** sur base
  vierge (563 + 8 caractérisation) ; `tsc --noEmit` OK dans les deux états.
  `server.ts` : 258 → 189 lignes (9 routes restantes : factures/FE ×8 + health).
  STD passée en **v2.26**. Reste : étape 7 (3/3 factures) puis finition.
- **31/12/2026 — Étape 7 (3/3), domaine Factures & FE (PR #66)** :
  `src/routes/factures.ts` créé — 8 routes de la section « Facturation clients
  (TRV-01) + facturation électronique (FE-01…06) » : GET /factures, POST /factures,
  POST /factures/:id/emettre, POST /factures/:id/cycle, POST /factures/:id/relancer,
  POST /factures/:id/comptabiliser, POST /fe/reception, GET /fe/conformite. Mount
  unique `app.use("/api/v1", facturesRouter)` à la position de la section ; aucun
  chevauchement (aucun autre routeur ne déclare /factures ou /fe ; segments littéraux
  distincts dans le routeur). Préalable respecté :
  `tests/caracterisation-factures.test.ts` (12 tests : 401 sur les 8 routes, 403 en
  SAISIE sur emettre/relancer/comptabiliser (VALIDATION|CLOTURE), preuves d'absence de
  requireRole en SAISIE (400 création, 404 cycle, 400 réception), mapping statut→code
  figé (400→BAD_REQUEST, 404→NOT_FOUND, 422→UNPROCESSABLE ex. SIREN invalide), 404
  NOT_FOUND sur facture inexistante pour les 4 routes :id, contrats de lecture
  factures[] / conformite { total, rejets, enCours, acceptees, factures[] }, aller-retour
  de création sur facture dédiée — clientNom préfixé carac-factures- et date en année
  2097 pour que le numero séquentiel FA-2097-xxxx ne collisionne pas avec les FA-2026
  de tests/fe.test.ts (contrainte unique societeId+numero) — 201 BROUILLON avec totaux
  HT/TVA/TTC) écrit **avant** et vert sur le code en place ; mutations confinées à la
  facture dédiée, nettoyée en afterAll (lignes puis facture) ; seul un user SAISIE
  dédié créé. Déplacement à l'identique par script : payload vérifié **octet par octet**
  hors les 8 lignes de déclaration, 0 octet insécable. Imports nettoyés dans server.ts :
  suppressions des imports `fe.service` et `auth` (AuthRequest/authMiddleware/
  requireRole), devenus inutiles — il ne reste que la route /health en direct.
  **583/583 verts AVANT et APRÈS** sur base vierge (571 + 12 caractérisation) ;
  `tsc --noEmit` OK dans les deux états. `server.ts` : 189 → 126 lignes (1 route
  directe restante : /health). STD passée en **v2.27**. **Étape 7 terminée** (tous les
  domaines extraits). Reste : étape 8 — finition (nettoyage des commentaires-marqueurs,
  server.ts réduit au bootstrap).
- **31/12/2026 — Étape 8, finition (PR #67) — CHANTIER 4 TERMINÉ** : `server.ts`
  réduit au **bootstrap (77 lignes**, était 1 912 au départ du chantier) : suppression
  de tous les commentaires-marqueurs d'extraction (« ---------- … routes extraites
  dans routes/… ---------- » et marqueurs standalone), de la ligne « Définitions
  déplacées dans http/middlewares.ts » et de l'import `ocrImage` inutilisé
  (pré-existant au chantier) ; ajout d'un commentaire contractuel sur l'ordre relatif
  des `app.use` (matching Express, ne pas réordonner). **Vérification structurelle** :
  les lignes de code (hors commentaires et lignes vides) sont **identiques octet par
  octet** entre avant/après, dans le même ordre — seule ligne de code retirée :
  l'import `ocrImage` ; aucune ligne de code ajoutée. Le commentaire de documentation
  du montage OAuth2 Shine (identifiants chiffrés, authorization_code) est conservé.
  Montage des 17 routeurs inchangé, dans le même ordre. **Vérification finale** :
  `tsc --noEmit` OK ; **583/583 tests verts** sur base vierge (aucun test ajouté :
  changement de commentaires uniquement, filet = suite existante) ; build front
  inchangé (CI). Contrat `export default app` préservé. STD passée en **v2.28**.
  **Chantier 4 terminé** : 1 912 → 77 lignes, 125 routes extraites dans 17 routeurs
  métier + socle `http/` (prisma singleton, helpers, middlewares), 583 tests dont
  216 de caractérisation écrits AVANT chaque déplacement.
- **31/12/2026 — Chantier connexe §5, singleton Prisma dans les services (PR #68)** :
  les 17 services (`src/services/*.service.ts`) n'instancient plus leur propre client :
  `import { PrismaClient } from "@prisma/client";` + `const prisma = new PrismaClient();`
  remplacés par `import { prisma } from "../http/prisma";` (instance partagée créée à
  l'étape 0). Cas particulier `pieces.service.ts` : l'import de type `Piece` est conservé
  (`import { Piece } from "@prisma/client";`). Transformation par script à octets préservés
  hors les lignes d'import/instanciation, fins de ligne mixtes (CRLF/LF) préservées par
  fichier. **Vérifications** : `new PrismaClient()` ne subsiste que dans `http/prisma.ts`
  (le singleton lui-même) ; 17 imports singleton ; aucun `PrismaClient` restant dans les
  services ; `tsc --noEmit` OK ; **583/583 tests verts AVANT et APRÈS** sur base vierge ;
  diff 17 fichiers, +18/−51 (imports + suppressions d'instanciations uniquement). Tests
  inchangés (56 fichiers gardent leurs clients propres : isolation vitest, `$disconnect()`
  en afterAll). STD passée en **v2.29**.
- **31/12/2026 — Entretien documentaire, indicateurs resynchronisés (PR #69)** :
  `docs/indicateurs.md` passe à **58 fichiers de tests / 583 tests** (était 40/367,
  inchangé depuis PR #43) — valeurs recalculées par les commandes de vérification du
  document, suite complète rejouée sur base vierge (583/583 verts). Compteurs inchangés :
  22 modèles Prisma, 18 maquettes, 21 routes front. Citations alignées : `AGENTS.md`
  (40 → 58 fichiers), `app/README.md` (367 → 583 tests), handout §6/§8. Piste singleton
  Prisma dans les tests tranchée : **écartée** (voir §5 — `isolate` vitest par défaut,
  aucun bénéfice). STD inchangée (v2.29, aucun changement de code).
- **31/12/2026 — Évolution CDC intégrée et déclinée (PR #70)** : propositions P1–P8
  de `CDC_Travail.md` (fichier local, non versionné) reportées dans `cahier-des-charges.md`
  (§1.2, nouveau §1.5 « Modes de déploiement », §2.5 intégrateur universel + mode dégradé
  universel, §3, §4, §5, §6 stories 13/14). Déclinaisons : SFD **v1.22** (BAN-19…22,
  CFG-05 étendu, nouveau §6.15 DEP-01…05, §1.2/§4/§5/§7/§8/§9 alignés), STD **v2.30**
  (§4 sécurité, §5 Banque, nouveau §6.4, §9.6 intégrateur, §9.7 déploiement +
  durcissement), MCD/MLD/MPD (évolution **spécifiée** v1.22 : `ConnexionBanque.referenceExterne`
  / `sessionIntegrateur` + index, `CleApi` service `BANQUE_INTEGRATEUR` — application
  `schema.prisma` + migration renvoyée au chantier connecteur STD §9.6 ; **aucun impact**
  Merise pour DEP), maquettes (nouvelle `18-connexion-bancaire-integrateur.html`, index
  et README mis à jour). Nouveau document opérationnel `docs/mise-en-production-mvp-local.md` :
  priorisation MVP (P0 bloquant durcissement sécurité → P1 intégrateur → P2 installation
  → P3 tunnel), 12 étapes de mise en production locale + tunnel HTTPS, 12 failles
  F1…F12 instruites sur constats code vérifiés (rate-limiting absent, anti-CSRF/CORS
  inactifs sans `ORIGINES_AUTORISEES`, 2FA optionnelle, cookie `Secure` lié à
  `NODE_ENV`, traversée de répertoire à lettre de lecteur dans `serveur_statique.py`,
  API écoutant sur toutes interfaces, etc.). `docs/indicateurs.md` : maquettes 18 → 19,
  README.md aligné. **Docs uniquement, aucun code modifié.**
- **31/12/2026 — P0 durcissement sécurité, F7 API loopback (PR #71)** : `app.listen(PORT)`
  sans hôte écoutait sur toutes les interfaces (0.0.0.0) — l'API était joignable depuis le
  LAN sans tunnel. Correctif : `hoteEcoute()` exporté dans `server.ts` (défaut `127.0.0.1`,
  surcharge par `HOST`, blanc → défaut) utilisé par le `listen` du bootstrap. Tests écrits
  AVANT le correctif : `tests/exposition-reseau.test.ts` (4 tests : défaut loopback, HOST
  blanc → défaut, HOST explicite respecté, écoute réelle vérifiée sur `127.0.0.1`) — rouges
  avant, verts après. **Vérifications** : suite complète **587/587** sur base vierge
  (583 + 4), `tsc --noEmit` OK, vérification live `netstat` → `127.0.0.1:5199 LISTENING`.
  STD passée en **v2.31**. Références : STD §9.7, `docs/mise-en-production-mvp-local.md` §3 (F7).
- **31/12/2026 — P0 durcissement sécurité, F1 rate-limiting auth (PR #72)** : aucun
  rate-limiting n'existait (force brute possible sur login/TOTP une fois exposé).
  Correctif : `limiteurDebit()` dans `src/http/rate-limit.ts` (factory express-rate-limit
  8.7.6 — dépendance ajoutée, package-lock à jour pour `npm ci` en CI ; défaut 100
  requêtes / 15 min par IP, env `RATE_LIMIT_MAX` / `RATE_LIMIT_FENETRE_MS`, en-têtes
  RateLimit draft-7, 429 `{ code: "DEBIT_EXCEDE" }`) montée sur `POST /auth/login`,
  `/auth/mot-de-passe-oublie`, `/auth/reinitialiser`, `/auth/totp/activer`,
  `/auth/totp/desactiver` (routes vérifiant un secret). Tests écrits AVANT :
  `tests/securite-debit.test.ts` (4 tests : 429 après max à factory explicite, en-têtes
  RateLimit, routes réelles login/mot-de-passe-oublie/reinitialiser protégées) — rouges
  avant, verts après. Seuil de test `RATE_LIMIT_MAX=1000` dans `vitest.config.ts`.
  **Vérifications** : suite complète **591/591** sur base vierge (587 + 4), `tsc --noEmit`
  OK. STD passée en **v2.32**. Note exploitation : derrière un tunnel, régler
  `trust proxy` pour compter par IP client réelle.
- **31/12/2026 — P0 durcissement sécurité, F6 traversée de répertoire (PR #73)** :
  `serveur_statique.py::_fichier` bloquait `..` mais pas les lettres de lecteur Windows :
  `GET /C:/...` → `os.path.join(DIST, "C:\\...")` absolu → lecture de fichier arbitraire
  une fois exposé. **Fuite démontrée en live avant correctif** via le nouvel outil
  `app/verifier-securite-statique.py` (statut 200 + contenu du fichier témoin hors DIST).
  Correctif : `realpath` + confinement par préfixe sous DIST (`normcase` pour la casse
  Windows), couvre UNC et liens symboliques sortants ; le contrôle `..` existant est
  conservé. **Vérifications** : outil passé de FAIL (fuite) à 4/4 PASS ; smoke test sur
  le vrai DIST : `GET /` → 200, `GET /C:/Windows/win.ini` → 403. STD passée en **v2.33**.
  L'outil est commité pour servir de contrôle go/no-go répétable avant exposition
  (docs/mise-en-production-mvp-local.md §5).
- **31/12/2026 — P0 durcissement sécurité, F2 origines obligatoires en mode exposé
  (PR #74)** : sans `ORIGINES_AUTORISEES`, l'anti-CSRF est inactif et le CORS
  reflète toute origine (comportement dev) — danger une fois exposé. Correctif :
  nouveau `src/http/exposition.ts` (`modeExpose()`, `origininesAutorisees()`,
  `verifierConfigurationExposition()`) ; `MODE_EXPOSE=true` sans origines → démarrage
  refusé avec message explicite + `process.exit(1)` dans le bloc `require.main` de
  `server.ts` (déterministe : le filet `uncaughtException` de `http/erreurs.ts`
  maintiendrait sinon un processus zombie sans écouter). Tests écrits AVANT :
  `tests/exposition-mode.test.ts` (5 tests : parsing mode/origines, fail-fast sans
  origines, démarrage autorisé avec origines, dev local inchangé) — rouges avant,
  verts après. **Vérifications live** : refus explicite sans origines ; démarrage +
  `/health` OK avec `ORIGINES_AUTORISEES=https://tunnel.exemple.fr`. Suite complète
  **596/596** sur base vierge (591 + 5), `tsc --noEmit` OK. STD passée en **v2.34**.
  Reste opérationnel : renseigner l'URL du tunnel dans `.env` (étape 9 du plan de
  production).
- **31/12/2026 — P0 durcissement sécurité, F3 2FA TOTP obligatoire en mode exposé
  (PR #75)** : la 2FA était optionnelle (totpSecret nullable, code exigé « si
  activé ») — compromission par mot de passe seul possible une fois exposé. Correctif :
  `totpObligatoire()` ajouté à `src/http/exposition.ts` (env `TOTP_OBLIGATOIRE=true`,
  orthogonal à MODE_EXPOSE pour permettre l'enrôlement en local avant exposition —
  DEP-03) ; garde au login dans `routes/auth.ts` (compte SANS TOTP → 403
  `TOTP_OBLIGATOIRE`, message renvoyant à l'enrôlement local) et garde sur
  `POST /auth/totp/desactiver` (désactivation interdite → 403 `TOTP_OBLIGATOIRE`).
  Tests écrits AVANT : `tests/exposition-totp.test.ts` (5 tests : parsing, refus
  login sans TOTP sous obligation, dev local préservé, flux TOTP existant préservé
  sous obligation, garde désactivation dans les deux sens) — 3 rouges avant
  (comportements nouveaux), 2 verts (comportements préservés), 5 verts après.
  **Vérifications** : suite complète **601/601** sur base vierge (596 + 5),
  `tsc --noEmit` OK. STD passée en **v2.35**. Note : la variable retenue est
  `TOTP_OBLIGATOIRE` (les docs disaient `2FA_OBLIGATOIRE` — alignées).
- **31/12/2026 — P0 durcissement sécurité, F4 cookie Secure paramétrable
  (PR à venir)** : le drapeau Secure du cookie de session était lié à
  `NODE_ENV === "production"` — impossible d'exposer via tunnel HTTPS
  (`COOKIE_SECURE=true`) sans casser l'accès local http, et inversement.
  Correctif : `cookieSecure()` ajouté à `src/http/exposition.ts` (env
  `COOKIE_SECURE` : « true » → Secure, « false » → non Secure, absent → repli
  NODE_ENV pour compatibilité) ; utilisé dans `routes/auth.ts` au login et au
  logout (2 occurrences). Tests écrits AVANT : `tests/exposition-cookie.test.ts`
  (3 tests : parsing/repli NODE_ENV, cookie réel marqué Secure avec
  COOKIE_SECURE=true, cookie réel SANS Secure avec COOKIE_SECURE=false même en
  NODE_ENV=production) — 3 rouges avant, 3 verts après ; fichier rendu autonome
  (`assurerSocleTest` en beforeAll — détecté par un échec isolé vs suite).
  **Vérifications** : suite complète **604/604** sur base vierge (601 + 3),
  `tsc --noEmit` OK, fichier seul 3/3. STD passée en **v2.36**. Reste
  opérationnel : `COOKIE_SECURE=true` en exposé (étape 5 du plan de production).
