# Spécifications Techniques Détaillées — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | 1.1 (alignement sur le MVP livré : stack Node/Express/Prisma, routes API réelles, table flux_bancaires, CI en place, écarts connus tracés) |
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

- **Front** : Angular 18+ (TypeScript), composants accessibles (Angular CDK a11y), PWA installable, 4 visuels saisonniers (Hiver Iceberg / Printemps / Été / Automne, sélection auto + switch), conforme RGAA 4.1.2 AA.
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
| `ecritures` | Écritures | id, exercice_id, journal_id, numero, date, libelle, origine (manuelle/regle/banque/OD/EDI), statut (brouillard/validee), hash_empreinte |
| `lignes_ecriture` | Lignes d'écriture | id, ecriture_id, compte_id, auxiliaire, libelle, debit, credit, analytique |
| `pieces` | Justificatifs | id, ecriture_id (optionnel), flux_id (rattachement ligne bancaire), societe_id, nom, type, stockage (LOCAL MVP / S3 cible), chemin, empreinte (anti-doublon SHA-256), texte_extrait (indexation), date |
| `regles_affectation` | Règles auto banque | id, societe_id, nom, critere (libelle/montant/tiers/frequence), valeur, compte, actif |
| `flux_bancaires` | Flux bancaires importés (MVP : import manuel) | id, societe_id, compte_iban, date, libelle, montant, devise, reference, piece_nom, statut (A_AFFECTER/AFFECTE), ecriture_id, suggestion (JSON), tiers (déduit du libellé, AFF-09), created_at |
| `cles_api` | Clés chiffrées | id, societe_id, service (ia/banque/facturation/edi), valeur_chiffree, date_expiration |
| `audit_log` | Piste d'audit | id, date, utilisateur_id, action, entite, empreinte_precedente (chaînage) |

- Écriture validée **non modifiable** : correction par OD inverse uniquement.
- Piste d'audit : hash chaîné (SHA-256 de l'enregistrement précédent), conforme NF Z 42-020 / NF 20306 ; export FEC par exercice.
- MVP livré : modèles Prisma en camelCase (`Societe`, `Utilisateur`, `FluxBancaire`, `RegleAffectation`, `CleApi`…) ; la cible production reste PostgreSQL.

---

## 3. API REST (conventions)

- Base : `/api/v1/...` ; JSON ; pagination `?page=&pageSize=` ; erreurs `{ code, message, details }` (400/401/403/404/409/422/500).
- Authentification : `POST /api/v1/auth/login` (email + mot de passe) → JWT (MVP ; refresh + `POST /api/v1/auth/totp` 2FA prévus en P2). En-tête `Authorization: Bearer <jwt>`.
- Routes livrées (MVP, `app/api/src/server.ts`) :
  - `POST /api/v1/auth/login`, `GET /api/v1/moi`
  - `GET /api/v1/societe`, `GET /api/v1/exercices`, `GET /api/v1/comptes`, `GET /api/v1/journaux`
  - `GET/POST /api/v1/ecritures`, `POST /api/v1/ecritures/{id}/valider`, `POST /api/v1/ecritures/{id}/annuler`
  - `GET /api/v1/etats/balance`, `GET /api/v1/etats/grand-livre`, `GET /api/v1/exports/fec?exerciceId=`
  - Affectation bancaire : `GET /api/v1/flux` (+ `?statut=`), `POST /api/v1/flux/import` (déduit le `tiers`), `POST /api/v1/flux/{id}/suggestion`, `POST /api/v1/flux/{id}/affecter`, `POST /api/v1/flux/valider-selection` (+ `lignesParFlux` pour les ventilations modifiées manuellement), `GET /api/v1/flux/memes-tiers?fluxId=` (AFF-09), `POST /api/v1/flux/suggestion-document` (AFF-10/12, UC-RAP-01/02 : lit les pièces déposées, ventilation propre par échéance)
  - `GET/POST /api/v1/regles`, `DELETE /api/v1/regles/{id}`
  - `GET /api/v1/configuration/cles`, `PUT /api/v1/configuration/cles/{service}`
  - Pièces justificatives (dépôt manuel, encart « Justificatif(s) ») : `POST /api/v1/pieces?nom=&fluxId=|ecritureId=` (corps binaire brut, ≤ 25 Mo, doublon → 409 `DOUBLON` par empreinte SHA-256), `GET /api/v1/pieces?fluxId=|ecritureId=`, `GET /api/v1/pieces/{id}` (métadonnées + texte extrait), `GET /api/v1/pieces/{id}/fichier`, `POST /api/v1/pieces/{id}/rattacher`, `DELETE /api/v1/pieces/{id}`
- Cibles non livrées en MVP : `factures` + PPF, `tva/declarations`, `edi/liasse`, webhooks signés (HMAC), upload S3 (stockage local `data/pieces` en MVP).

---

## 4. Sécurité

- TLS 1.3 (Caddy, Let's Encrypt en cloud, `mkcert` en local), HSTS, `Cache-Control: no-store` sur les données sensibles.
- Mots de passe : **Argon2id** ; 2FA TOTP obligatoire ; verrouillage après 5 échecs ; sessions JWT HttpOnly/Secure/SameSite=Strict.
- Clés API : chiffrées au repos (chiffrement applicatif AES-256, clé via variable d'environnement), jamais journalisées, saisies uniquement via l'espace Configuration (SFD CFG-01…07).
- RGPD : hébergement UE, minimisation, droit d'accès/effacement, registre des traitements, DPO désigné côté éditeur.
- Piste d'audit immuable (hash chaîné) + conservation **10 ans** (écritures, pièces, accusés EDI).
- Journaux applicatifs sans données sensibles ; supervision des connexions (SCA 90 jours, rappels).
- **Écart connu MVP (ECART-CFG, `docs/plan-de-tests.md` §3.2)** : clés API stockées en base64 au lieu d'AES-256, et `JWT_SECRET` par défaut en dur en local — à corriger avant toute production.

---

## 5. Modules techniques

| Module | Spécificités techniques |
| --- | --- |
| Socle comptable | validation des comptes contre le plan de l'exercice (PCG 2023–2026 embarqué, version selon date d'ouverture) ; équilibrage D=C contrôlé en transaction |
| Banque | **MVP** : import manuel de flux (`POST /flux/import`), règles `libelle_contient`, suggestion IA mock à la demande, validation groupée, sélection « même tiers » (AFF-09), suggestion depuis document déposé avec ventilation par échéance (AFF-10/12, UC-RAP-01/02). **Cible** : agrégateur PSD2 (ex. Powens/Bridge), SCA 90 j, récupération justificatifs + rattachement auto, CSV annualisé (BAN-11) |
| Pièces justificatives | **MVP livré** : dépôt manuel (`POST /pieces`, un fichier par requête), empreinte SHA-256 anti-doublon (409), stockage local `data/pieces`, indexation texte (txt/csv + PDF textuel via zlib ; images → OCR IA cible), rattachement flux/écriture. **Cible** : Object Storage S3 chiffré, OCR complet (BAN-05) |
| Assistant IA | appel API IA (clé en Configuration) ; contexte = guide de comptabilité interne de la société + historique ; suggestions jamais auto-appliquées (bouton/puce IA) ; ventilation par échéance (UC-RAP-01, lecture PDF/image d'un ou N justificatifs — MVP : parsing déterministe du texte extrait, appel réel via clé IA en production) |
| Facturation électronique | couche d'adaptation découplée (PDP/PPF) ; cycle de vie suivi ; contrôles SIREN/TVA/mentions |
| TVA | paramètre société propagé bout en bout ; CA3/CA12 ; franchise en base (mention art. 293 B CGI) |
| EDI fiscal | génération liasse depuis exercice clôturé ; contrôles de cohérence ; passerelle EDI (espace pro / partenaire agréé) ; accusés archivés ; mode dégradé export EDI/PDF |
| États & clôture | balance, grand livre, journaux, brouillard ; SIG ; clôture guidée (inventaire, IS, liasse) ; verrouillage avec dérogation tracée ; comparaison pluriannuelle |

---

## 6. Déploiement

### 6.1 Local (serveur « accueil » + VPN)

Voir `docs/hebergement-serveur-accueil.md` : conteneur derrière le proxy `/app/<id>/` du portail, filtrage VPN existant, PostgreSQL local, Caddy/mkcert pour TLS, WireGuard pour l'accès téléphone.

### 6.2 Cloud UE

- Hébergeur UE (Scaleway / OVHcloud / Hetzner) ; conteneur API + PostgreSQL managé + Object Storage S3 + Caddy (Let's Encrypt).
- Variables d'environnement pour tous les secrets ; aucune clé en dur.
- Sauvegardes : PITR PostgreSQL + snapshots stockage ; restauration testée mensuellement.

### 6.3 CI/CD

- GitHub Actions en place (`.github/workflows/ci.yml`), déclenché sur `main` et chaque PR : `markdownlint` (docs), `api-tests` (Prisma generate + `db push` SQLite + seed + vitest), `web-build` (`ng build --configuration production`). À étendre : déploiement automatique (SSH serveur accueil, ou registry + hébergeur cloud).
- Branchement : `main` protégée, PR obligatoire avec review + CI verte (convention déjà appliquée sur ce dépôt).

---

## 7. Performance, exploitation

- Temps cible : affectation d'une écriture bancaire < 30 s (SFD AFF-07) ; API p95 < 500 ms.
- Tâches planifiées : OD récurrentes, rappels SCA (90 j), calendrier fiscal, rafraîchissement bancaire quotidien.
- Supervision : logs structurés, métriques (requêtes, latence, erreurs), alertes sur échec de sauvegarde/EDI.

---

## 8. Conformité et limites

- RGAA v4.1.2 AA (13 thématiques web) : déclaration d'accessibilité publiée, 4 visuels saisonniers conformes (contrastes mesurés), tests clavier/lecteurs d'écran/zoom 200 %.
- FEC conforme, piste d'audit NF Z 42-020 / NF 20306, conservation 10 ans.
- Limites : travail préparatoire à valider par l'expert-comptable de l'entité ; taux/formulaires fiscaux à vérifier chaque année (impots.gouv.fr) ; le skill PCG couvre les plans 2023–2026.
- **Écarts connus du MVP** tracés dans `docs/plan-de-tests.md` §3.2 et codifiés en tests `skip` (`app/api/tests/ecarts-connus.test.ts`) : filtrage multi-sociétés sur plusieurs endpoints (ECART-ISO, TRV-03), format de date et nombre de colonnes de l'export FEC (ECART-FEC), tri chronologique du grand livre (ECART-TRI), OD inverse traçable (ECART-OD-04), contrôle « pas de validation de ses propres écritures » (ECART-SOC-06), chiffrement des clés (ECART-CFG).
