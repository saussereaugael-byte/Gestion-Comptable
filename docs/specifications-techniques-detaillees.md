# Spécifications Techniques Détaillées — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | 1.6 (12/2026 : fusion SFD §6.12 + §6.14 — page unique « Organisation » (STE-01…05 + ORG-01…06), maquette 15, titre écran **Organisation**) ; 1.5 (12/2026 : page **Organisation** spécifiée — maquette `maquettes/15-organisation.html` + SFD §6.14 ORG-01…06 ; routes cibles documentées ci-dessous, **non livrées**) ; 1.4 (12/2026 : correction d'affectation, validation en masse, filtres année + comptabilisation limitée à l'année de l'exercice, drill-down CR→Écritures, graphiques SVG du tableau de bord, pièces 25 Mo) — P2 : TVA CA3/CA12, facturation électronique, EDI fiscal, 2FA TOTP, OCR, BAN-04/09 — OD récurrentes/régularisation, états financiers, clôture guidée, comparaison d'exercices, exports CSV/PDF) |
| **Complète** | Les spécifications fonctionnelles détaillées (SFD) et le cahier des charges (CDC) du dépôt |
| **Périmètre** | Architecture, stack, modèle de données, API, sécurité, déploiement, CI/CD, conformité |

> Documents génériques : aucune adresse locale, donnée personnelle ou clé n'y figure. Les secrets sont saisis dans l'espace **Configuration** de l'application ou injectés par variables d'environnement.

---

## 1. Architecture globale

```text
Navigateur / mobile (PWA Angular)
        │  HTTPS (TLS 1.3)
        ▼
Reverse proxy (Caddy) ── option hébergement local : portail « accueil » (proxy /app/<id>/ + filtrage VPN)
        │
        ▼
API Node.js / TypeScript — Express 4 + Prisma 5  ── tâches planifiées (OD récurrentes, rappels SCA/fiscaux)
        │
        ├── PostgreSQL 16 (données + piste d'audit)
        ├── Object Storage S3-compatible (pièces justificatives, chiffrées au repos)
        └── Services externes (clés saisies en Configuration) :
             banque PSD2 (agrégateur), plateforme facturation électronique,
             EDI administration fiscale, API IA (assistant de saisie)
```

- **Front** : Angular 18+ (TypeScript, standalone), composants accessibles (skip link, focus visible, labels, `caption`/`th scope`, `aria-live`), PWA installable, **13 écrans livrés** + page **Organisation** (maquette 15) spécifiée SFD §6.12 fusionnée (STE+ORG), non livrée (tableau de bord, écritures, saisie, balance, affectation, OD, états/clôture, banque, factures, FE, TVA, EDI, configuration, déclaration d'accessibilité), **4 visuels saisonniers** (Hiver Iceberg / Printemps / Été / Automne — sélection auto selon la date du jour + switch persisté en localStorage, `ThemeService` + attribut `data-theme`), conforme RGAA 4.1.2 AA. **Tableau de bord** : 3 graphiques **SVG natifs sans dépendance** (courbe mensuelle du solde cumulé 512 via `grand-livre?compte=512`, donut des charges par poste depuis le CR, barres N vs N-1 via `comparaison` + `annees`), bouton « ↻ Rafraîchir » ; les couleurs des boutons d'action de la page OD sont **épinglées** (fond `#14648A`, texte `#FFFFFF`) pour garantir le contraste quel que soit le thème.
- **Back** : Node.js/TypeScript, API REST (Express 4 + Prisma 5), authentification JWT (hachage Argon2id) ; 2FA TOTP prévue en P2 (non livrée en MVP) ; rôles (saisie / validation / clôture).
- **Base** : PostgreSQL 16 en production (schéma dédié par société possible) ; **SQLite en local/démo MVP** (même schéma Prisma, provider à switch) ; accès concurrent multi-utilisateurs.
- **Conteneurisation** : Docker Compose (api, postgres, caddy, optionnellement worker).

---

## 2. Modèle de données (PostgreSQL, extrait)

| Table | Rôle | Colonnes clés |
| --- | --- | --- |
| `societes` | Multi-sociétés | id, denomination, siren, forme_juridique, regime_fiscal (IS/IR), regime_tva, type_societe, date_ouverture_exercice, seuil_immobilisation, guide_interne (document) |
| `utilisateurs` | Comptes | id, email, password_hash (Argon2id), totp_secret, role, societe_id |
| `exercices` | Exercices | id, societe_id, annee, date_ouverture, date_cloture, verrouille, plan_comptable_version |
| `comptes` | Plan de comptes (PCG + perso) | id, exercice_id, code, libelle, classe, sens_usuel |
| `journaux` | Banque, caisse, achats, ventes, OD | id, societe_id, code, libelle |
| `ecritures` | Écritures | id, exercice_id, journal_id, numero (**séquence par journal** — ECART-NUM corrigé), date, libelle, origine (manuelle/regle/banque/OD/EDI), statut (brouillard/validee/annulee), hash_empreinte |
| `lignes_ecriture` | Lignes d'écriture | id, ecriture_id, compte_id, auxiliaire, libelle, debit, credit, analytique, lettrage, date_lettrage (AFF-04) |
| `pieces` | Justificatifs | id, ecriture_id (optionnel), flux_id (rattachement ligne bancaire), societe_id, nom, type, stockage (LOCAL MVP / S3 cible), chemin, empreinte (anti-doublon SHA-256), texte_extrait (indexation), date |
| `regles_affectation` | Règles auto banque | id, societe_id, nom, critere (libelle/montant/tiers/frequence), valeur, compte, actif |
| `modele_od` | OD récurrentes (OD-02) | id, societe_id, nom, frequence, prochaine_date, journal_code, lignes (JSON), actif |
| `flux_bancaires` | Flux bancaires importés | id, societe_id, compte_iban, date, libelle, montant, devise, reference, piece_nom, statut (A_AFFECTER/AFFECTE), ecriture_id, suggestion (JSON), tiers (AFF-09), lien_interne_id (BAN-07), created_at |
| `connexion_banque` | Connexions PSD2 (BAN-01/02) | id, societe_id, banque, compte_iban, consentement_du, consentement_expire_le (J+90 SCA), statut, dernier_rafraichissement, actif |
| `factures / lignes_facture` | Facturation clients + FE | client, SIREN, totaux HT/TVA/TTC, mention TVA, cycle de vie (BROUILLON→DEPOSEE→REJETEE→LUE→ACCEPTEE), envoi/AR |
| `declarations_tva` | Déclarations TVA | CA3/CA12 calculées depuis la compta (44571/44566/44551/4451/44552) |
| `liasses_edi` | Liasse fiscale EDI | 2050/2065/2035/2044/2072 depuis exercice clôturé, contrôles, statut, accusé |
| `cles_api` | Clés chiffrées | id, societe_id, service (ia/banque/facturation/edi), valeur_chiffree (AES-256-GCM), date_expiration |
| `audit_log` | Piste d'audit | id, date, utilisateur_id, action, entite, empreinte_precedente (chaînage) |

- Écriture validée **non modifiable** : correction par OD inverse uniquement.
- Piste d'audit : hash chaîné (SHA-256 de l'enregistrement précédent), conforme NF Z 42-020 / NF 20306 ; export FEC par exercice (18 colonnes, Lettrage/DateLettrage renseignés).
- MVP livré : modèles Prisma en camelCase ; la cible production reste PostgreSQL.

---

## 3. API REST (conventions)

- Base : `/api/v1/...` ; JSON ; erreurs `{ code, message, details }` (400/401/403/404/409/422/500).
- Authentification : `POST /api/v1/auth/login` → JWT (MVP ; refresh + 2FA TOTP prévus en P2). En-tête `Authorization: Bearer <jwt>`.
- Routes livrées (`app/api/src/server.ts`) :
  - `POST /api/v1/auth/login`, `GET /api/v1/moi`
  - `GET /api/v1/societe`, `GET /api/v1/exercices` (renvoie aussi `anneesEcritures` : années constatées dans les dates d'écriture — HIS-07), `GET /api/v1/comptes`, `GET /api/v1/journaux`
  - `GET/POST /api/v1/ecritures` (`?statut=&compte=<préfixe>&annee=<AAAA>`), `GET /api/v1/ecritures/{id}`, `PUT /api/v1/ecritures/{id}` (brouillard seul — SOC-08), `POST /api/v1/ecritures/{id}/valider`, `POST /api/v1/ecritures/{id}/devalider` (retour en brouillard — SOC-08), `POST /api/v1/ecritures/valider-masse`, `POST /api/v1/ecritures/{id}/annuler`, `POST /api/v1/ecritures/lettrer`, `GET /api/v1/lettrage?code=` (AFF-04)
  - `GET /api/v1/etats/balance?exerciceId=&annee=`, `GET /api/v1/etats/grand-livre?exerciceId=&compte=`, `GET /api/v1/etats/compte-de-resultat`, `GET /api/v1/etats/bilan`, `GET /api/v1/etats/sig` (tous avec `?annee=` optionnel — **par défaut limités à l'année de l'exercice**, HIS-07), `GET /api/v1/etats/comparaison?exerciceIds=&annees=` (HIS-01/02)
  - `GET /api/v1/exports/fec?exerciceId=`, `GET /api/v1/exports/compte-de-resultat?exerciceId=&format=csv|pdf` (HIS-05)
  - `POST /api/v1/exercices/{id}/cloturer`, `POST /api/v1/exercices/{id}/deverrouiller` (HIS-03/04/06, rôle CLOTURE)
  - Affectation bancaire : `GET /api/v1/flux?statut=&annee=` (AFF-17, BAN-18) — renvoie aussi **`anneesFlux`** : années constatées dans les dates des flux bancaires eux-mêmes (`anneesFlux()` dans `services/csv-bancaire.service.ts`, distinct sur `date`, tri desc), pour alimenter le filtre « Année » de l'écran Affectation même quand un flux non affecté n'a encore généré aucune écriture ; `POST /api/v1/flux/import`, `POST /api/v1/flux/{id}/suggestion` (IA à la demande, hors chemin critique, `ia:false` + repli mock), `POST /api/v1/flux/{id}/affecter`, `POST /api/v1/flux/valider-selection` (+ `lignesParFlux`, validation groupée AFF-15), `POST /api/v1/flux/{id}/corriger` (AFF-16/SOC-08 : brouillard → retour modifiable sans OD ; validée → OD inverse + ANNULEE), `GET /api/v1/flux/memes-tiers?fluxId=` (AFF-09), `POST /api/v1/flux/suggestion-document` (AFF-10/12, UC-RAP-01/02), `GET /api/v1/flux/rapprochement` (BAN-06)
  - `GET/POST /api/v1/regles`, `DELETE /api/v1/regles/{id}`
  - Pièces justificatives : `POST /api/v1/pieces?nom=&fluxId=|ecritureId=` (binaire ≤ **25 Mo** — `TAILLE_MAX_PIECE`, 413 `TROP_GROS` au-delà ; les routes d'upload exactes `/api/v1/pieces` et `/api/v1/banque/import-export` sont exclues du parseur JSON global qui tronquait auparavant les corps > 100 Ko, cause de 413 à ~700 Ko — AFF-11), `GET /api/v1/pieces`, `GET /api/v1/pieces/{id}`, `GET /api/v1/pieces/{id}/fichier`, `POST /api/v1/pieces/{id}/rattacher`, `DELETE /api/v1/pieces/{id}`
  - OD : `GET/POST /api/v1/od-modeles`, `DELETE /api/v1/od-modeles/{id}`, `POST /api/v1/od-modeles/{id}/generer`, `POST /api/v1/od-modeles/executer`, `GET /api/v1/od/regularisations`, `POST /api/v1/od/regularisation`, `POST /api/v1/od/suggestion` (OD-02/03/05)
  - TVA (TVA-01…06) : `GET/PUT /api/v1/tva/parametre`, `POST /api/v1/tva/declarations/calculer`, `GET /api/v1/tva/declarations`, `POST /api/v1/tva/declarations/:id/valider`
- Facturation électronique + clients (FE-01…06, TRV-01) : `GET/POST /api/v1/factures`, `POST /api/v1/factures/:id/emettre|cycle|relancer|comptabiliser`, `POST /api/v1/fe/reception`, `GET /api/v1/fe/conformite`
- EDI fiscal (EDI-01…09) : `POST /api/v1/edi/liasses/generer`, `GET /api/v1/edi/liasses`, `POST /api/v1/edi/liasses/:id/valider|envoyer|statut`, `GET /api/v1/edi/liasses/:id/export?format=edi|pdf`, `GET /api/v1/edi/calendrier`
- 2FA TOTP : `POST /api/v1/auth/totp/init|activer|desactiver` (login exige le code si `totpSecret` actif) ; BAN-04/09 : `POST /api/v1/banque/connexions/:id/pieces`, `GET /api/v1/configuration/conservation`
- Banque : connecteurs natifs **Qonto** (API 2.0) et **Shine** (OAuth2) : `GET /api/v1/connexions-bancaires`, `PUT/DELETE /api/v1/connexions-bancaires/:fournisseur` (identifiants chiffrés AES-256-GCM, clé `BANQUE_<FOURNISSEUR>`, rôle CLOTURE), `POST .../tester`, `POST .../synchroniser` (multi-comptes, anti-doublon, 90 j, `annee` optionnel en body — BAN-18 ; pour SHINE, repli **IA_CONNECTEUR** via le connecteur Studio Shine `CONNECTEUR_STUDIO_SHINE`/`STUDIO_CONNECTORS_URL`, outil `bank_list_bank_lines` borné à l'année — BAN-17) ; connexions déclaratives PSD2 : `GET/POST /api/v1/banque/connexions`, `DELETE /api/v1/banque/connexions/{id}`, `POST /api/v1/banque/connexions/{id}/synchroniser` (BAN-10), `POST .../renouveler-sca`, `GET /api/v1/banque/rappels-sca` (BAN-02), `POST /api/v1/banque/import-csv` (BAN-11), `POST /api/v1/banque/import-export?nom=<fichier>` (BAN-11/15 : fichier brut CSV/OFX/QIF, détection de format, encodage UTF-8 ou Windows-1252 converti côté serveur, séparateur `;` canonique), `GET/PUT/DELETE /api/v1/connexions-bancaires/:fournisseur`, `POST /api/v1/connexions-bancaires/:fournisseur/tester|synchroniser` (Qonto/Shine natifs, BAN-01/02/03/10) ; **Shine par redirection OAuth2 (authorization_code)** : `GET /api/v1/connexions-bancaires/SHINE/oauth/autoriser` (JWT, rôle CLOTURE, renvoie l'URL `https://api.shine.fr/oauth/authorize` avec `state` chiffré 10 min, clé `BANQUE_SHINE_OAUTH`) et `GET /api/v1/connexions-bancaires/SHINE/oauth/callback?code&state` (échange du code, `accessToken`/`refreshToken`/`expireLe` stockés chiffrés AES-256-GCM clé `BANQUE_SHINE`, puis redirection `/banque?oauth=SHINE_OK`) — routeur `src/routes/banque-oauth.ts` ; résolution du token : access token valide, sinon `refresh_token`, sinon repli `client_credentials` ; env `SHINE_CLIENT_ID`, `SHINE_CLIENT_SECRET`, `SHINE_OAUTH_REDIRECT_URI`, `FRONT_URL`
  - `GET /api/v1/configuration/cles`, `PUT /api/v1/configuration/cles/{service}`, `GET /api/v1/configuration/cles/statut` (DOC-07 : clé IA requise)
- Cibles non livrées : webhooks signés (HMAC), upload S3 chiffré (stockage local MVP), appel IA réel (mock déterministe sans clé). Page Organisation (STE-01…05 + ORG-01…06, non livrée) : `GET /api/v1/organisation` (infos société + récupération SIRET/SIREN STE-02 + guide interne `societes.guide_interne` + normes selon `type_societe`), `GET /api/v1/utilisateurs` (liste filtrée par `societeId` du JWT — ORG-04), `PUT /api/v1/utilisateurs/{id}/role` (rôle CLÔTURE requis + même `societeId`, 403 sinon, tracé dans `audit_log` — ORG-05).

---

## 4. Sécurité

- TLS 1.3 (Caddy, Let's Encrypt en cloud, `mkcert` en local), HSTS, `Cache-Control: no-store` sur les données sensibles.
- Mots de passe : **Argon2id** ; 2FA TOTP prévue P2 ; sessions JWT 8 h.
- Clés API : chiffrées au repos **AES-256-GCM** (`v1:iv:tag:ct`, clé via `CLE_CHIFFREMENT_HEX` ou dérivée de `JWT_SECRET`), jamais journalisées ni renvoyées, saisies uniquement via Configuration (CFG-01…07). `JWT_SECRET` obligatoire en production.
- RGPD : hébergement UE, minimisation, droit d'accès/effacement.
- Piste d'audit immuable (hash chaîné) + conservation **10 ans**.
- Synchronisation PSD2 : consentement SCA tracé, renouvellement 90 jours avec rappels (BAN-02).

---

## 5. Modules techniques

| Module | Spécificités techniques |
| --- | --- |
| Socle comptable | validation des comptes contre le plan de l'exercice (PCG 2026 embarqué) ; équilibrage D=C en transaction ; **numérotation par journal** (ECART-NUM corrigé) ; lettrage bancaire (AFF-04) avec export dans le FEC |
| Banque | **Livré** : connexions PSD2 déclaratives + SCA 90 j (BAN-01/02), synchro manuelle du compte sélectionné (BAN-10), `GET /api/v1/flux?annee=<AAAA>` filtre les écritures bancaires par année (BAN-18). **import fichier export annualisé CSV/OFX/QIF avec contrôle de doublons renforcé** (BAN-11/16 : anti-doublon par référence/empreinte sur les flux **et** appariement date+montant sur les lignes au compte 512 des écritures existantes — lignes déjà présentes conservées, seules les nouvelles ajoutées, message de résultat renvoyé), virements internes détectés à l'import (BAN-07), rapprochement 3 temps avec alertes (BAN-06), dépôt manuel de pièces (BAN-08/12). Appel réel à l'agrégateur via clé API BANQUE (`AGRAGATEUR_API_URL`) ; sinon mode dégradé CSV |
| Pièces justificatives | dépôt manuel multi-fichiers, empreinte SHA-256 anti-doublon (409), stockage local `data/pieces`, indexation texte (txt/csv + PDF textuel via zlib ; images → OCR IA cible). Cible : S3 chiffré |
| Assistant IA | suggestions **jamais auto-appliquées** (puce IA à la demande) ; mock déterministe par mots-clés + parsing de documents (UC-RAP-01/02) ; appel réel via clé API IA en Configuration (indicateur `ia` = `mock` ou `api` sur les réponses, statut `cles/statut` — DOC-07) |
| OD | modèles récurrents (génération brouillard modifiable, exécution des dus), régularisations guidées (486/487/4181/4187/4458), puce IA formulaire OD (OD-02/03/05). **OD-09 (livré 12/2026)** : `ecriture-form` lit le query param `source` (id séparés par des virgules, transmis par le bouton « + Nouvelle écriture » de l'écran Écritures quand une ou plusieurs écritures sont sélectionnées, SOC-10) → `forkJoin` de `GET /api/v1/ecritures/{id}` → un panneau latéral « Écriture à extourner » en lecture seule **par écriture** (layout 2 colonnes ≥ 1100 px, `.layout.avec-source` 3fr/2fr) ; le formulaire reste vierge ; `source` exclu des `retourParams` au retour. Filtre année Affectation : le front (`affectation.component.ts`) alimente son select depuis `anneesFlux` de `GET /api/v1/flux` (et non plus `anneesEcritures`). Aucun changement de schéma (MCD/MLD/MPD inchangés) |
| Sélecteur de compte (pop-up) | Composant partagé `ecriture-form` / `affectation` (AFF-14/OD-07) : modale de recherche sur le plan de l'exercice (`GET /api/v1/comptes`), filtre texte n° ou libellé (max 50), navigation **↑/↓**, **Entrée** valide la présélection, Échap ferme. **Ergonomie 12/2026** : correspondance **exacte** du n° saisi (ex. « 616 ») → le compte est présélectionné sans clic (`onRecherche()` pose `presel` sur l'index du code exact) et Entrée le choisit directement ; un seul résultat = auto-sélection. |
| États & clôture | compte de résultat par nature (liasse 2052 simplifiée), bilan, SIG, comparaison N/N-k **et années passées sans exercice formel** avec variations (HIS-02/07), clôture guidée (IS 695/444, soldation 6/7 → 120, verrouillage, report à nouveau → 119, HIS-03/04/06), exports FEC/CSV/PDF (HIS-05). **HIS-07 (livré 12/2026)** : `balance(exerciceId, annee?)` filtre par `date LIKE '%/<annee>'` et **vaut par défaut l'année de l'exercice** — une écriture datée hors exercice (ex. 2022) n'est plus comptabilisée dans les états de l'exercice en cours ; `?annee=` permet de la consulter. Le front propage compte + année dans le drill-down CR → Écritures (`?compte=62&annee=2022`) et conserve les filtres (aux/compte/annee) à l'édition d'une écriture (query params aller-retour). |
| Facturation électronique | couche d'adaptation découplée (PDP/PPF) — P2 |
| TVA | paramètre société propagé bout en bout — P2 |
| EDI fiscal | génération liasse depuis exercice clôturé — P2 |
| Organisation | page unique : infos société, lecture du guide interne, normes applicables, droits & rôles — **spécifiée SFD §6.12 fusionnée (STE-01…05 + ORG-01…06), non livrée** |

---

## 6. Déploiement

### 6.1 Local (serveur « accueil » + VPN)

Voir `docs/hebergement-serveur-accueil.md` : conteneur derrière le proxy `/app/<id>/` du portail, filtrage VPN existant, PostgreSQL local, Caddy/mkcert pour TLS, WireGuard pour l'accès téléphone.

### 6.2 Cloud UE

- Hébergeur UE (Scaleway / OVHcloud / Hetzner) ; conteneur API + PostgreSQL managé + Object Storage S3 + Caddy (Let's Encrypt).
- Variables d'environnement pour tous les secrets ; aucune clé en dur.
- Sauvegardes : PITR PostgreSQL + snapshots stockage ; restauration testée mensuellement.

### 6.3 CI/CD

- GitHub Actions (`.github/workflows/ci.yml`), sur `main` et chaque PR : `markdownlint`, `api-tests` (Prisma generate + `db push` SQLite + seed + vitest), `web-build` (`ng build --configuration production`).
- Branchement : `main` protégée, PR obligatoire avec review + CI verte (convention appliquée sur ce dépôt).

---

## 7. Performance, exploitation

- Temps cible : affectation d'une écriture bancaire < 30 s (SFD AFF-07) ; API p95 < 500 ms.
- Tâches planifiées : OD récurrentes (`POST /od-modeles/executer`), rappels SCA (90 j), calendrier fiscal, rafraîchissement bancaire quotidien.
- Supervision : logs structurés sans données sensibles, métriques, alertes.

---

## 8. Conformité et limites

- RGAA v4.1.2 AA : déclaration d'accessibilité publiée, 4 visuels saisonniers conformes, tests clavier/lecteurs d'écran/zoom 200 %.
- FEC conforme NF Z 42-020 (18 colonnes, AAAAMMJJ, lettrage), piste d'audit NF Z 42-020 / NF 20306, conservation 10 ans.
- Limites : travail préparatoire à valider par l'expert-comptable de l'entité ; taux/formulaires fiscaux à vérifier chaque année (impots.gouv.fr).
- Écarts résiduels tracés dans `docs/plan-de-tests.md` §3.2 (ECART-NUM corrigé ; reste : multi-versions du plan PCG DOC-06, clé IA obligatoire DOC-07 — statut exposé, contrôle à renforcer).
