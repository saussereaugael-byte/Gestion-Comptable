# Spécifications Techniques Détaillées — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | 1.0 |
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
API ASP.NET Core 9 (.NET)  ── tâches planifiées (OD récurrentes, rappels SCA/fiscaux)
        │
        ├── PostgreSQL 16 (données + piste d'audit)
        ├── Object Storage S3-compatible (pièces justificatives, chiffrées au repos)
        └── Services externes (clés saisies en Configuration) :
             banque PSD2 (agrégateur), plateforme facturation électronique,
             EDI administration fiscale, API IA (assistant de saisie)
```

- **Front** : Angular 18+ (TypeScript), composants accessibles (Angular CDK a11y), PWA installable, 4 visuels saisonniers (Hiver Iceberg / Printemps / Été / Automne, sélection auto + switch), conforme RGAA 4.1.2 AA.
- **Back** : ASP.NET Core 9, API REST, authentification JWT + TOTP (2FA), rôles (saisie / validation / clôture).
- **Base** : PostgreSQL 16 (schéma dédié par société possible), accès concurrent multi-utilisateurs.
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
| `pieces` | Justificatifs | id, ecriture_id, nom, type, stockage (S3), empreinte (anti-doublon), date |
| `regles_affectation` | Règles auto banque | id, societe_id, critere (libelle/montant/tiers/frequence), compte, actif |
| `cles_api` | Clés chiffrées | id, societe_id, service (ia/banque/facturation/edi), valeur_chiffree, date_expiration |
| `audit_log` | Piste d'audit | id, date, utilisateur_id, action, entite, empreinte_precedente (chaînage) |

- Écriture validée **non modifiable** : correction par OD inverse uniquement.
- Piste d'audit : hash chaîné (SHA-256 de l'enregistrement précédent), conforme NF Z 42-020 / NF 20306 ; export FEC par exercice.

---

## 3. API REST (conventions)

- Base : `/api/v1/...` ; JSON ; pagination `?page=&pageSize=` ; erreurs `{ code, message, details }` (400/401/403/404/409/422/500).
- Authentification : `POST /api/v1/auth/login` (email + mot de passe) → JWT courte durée + refresh ; `POST /api/v1/auth/totp` (2FA). En-tête `Authorization: Bearer <jwt>`.
- Principales ressources :
  - `GET/POST /api/v1/ecritures`, `POST /api/v1/ecritures/{id}/valider`, `POST /api/v1/ecritures/{id}/annuler` (OD inverse)
  - `GET /api/v1/flux-bancaires` (à affecter), `POST /api/v1/flux-bancaires/{id}/affecter`, `POST /api/v1/flux-bancaires/suggestion-ia`
  - `GET /api/v1/etats/balance|grand-livre|journal|brouillard`, `GET /api/v1/exports/fec?exercice=`
  - `GET/POST /api/v1/regles-affectation`, `GET /api/v1/pieces`, `POST /api/v1/pieces` (upload multi)
  - `GET/POST /api/v1/factures` (clients + fournisseurs), `POST /api/v1/factures/{id}/envoyer-ppf`
  - `GET /api/v1/tva/declarations`, `POST /api/v1/edi/liasse/{exercice}` (génération + télétransmission + accusé)
  - `GET/PUT /api/v1/configuration` (clés API chiffrées, paramètres société — jamais renvoyées en clair)
- Webhooks entrants (banque, PPF) signés (HMAC) et vérifiés.

---

## 4. Sécurité

- TLS 1.3 (Caddy, Let's Encrypt en cloud, `mkcert` en local), HSTS, `Cache-Control: no-store` sur les données sensibles.
- Mots de passe : **Argon2id** ; 2FA TOTP obligatoire ; verrouillage après 5 échecs ; sessions JWT HttpOnly/Secure/SameSite=Strict.
- Clés API : chiffrées au repos (chiffrement applicatif AES-256, clé via variable d'environnement), jamais journalisées, saisies uniquement via l'espace Configuration (SFD CFG-01…07).
- RGPD : hébergement UE, minimisation, droit d'accès/effacement, registre des traitements, DPO désigné côté éditeur.
- Piste d'audit immuable (hash chaîné) + conservation **10 ans** (écritures, pièces, accusés EDI).
- Journaux applicatifs sans données sensibles ; supervision des connexions (SCA 90 jours, rappels).

---

## 5. Modules techniques

| Module | Spécificités techniques |
| --- | --- |
| Socle comptable | validation des comptes contre le plan de l'exercice (PCG 2023–2026 embarqué, version selon date d'ouverture) ; équilibrage D=C contrôlé en transaction |
| Banque | agrégateur PSD2 (ex. Powens/Bridge) ; SCA 90 j avec rappels ; récupération justificatifs + rattachement auto (réf/date/montant) ; mode dégradé dépôt manuel (empreinte anti-doublon) |
| Assistant IA | appel API IA (clé en Configuration) ; contexte = guide de comptabilité interne de la société + historique ; suggestions jamais auto-appliquées (bouton/puce IA) ; ventilation par échéance (UC-RAP-01, lecture PDF/image d'un ou N justificatifs) |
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

- GitHub Actions (déjà en place : markdownlint) : étendre avec build front (Angular), tests unitaires front/back, tests d'intégration (API + PostgreSQL de test), lint, déploiement automatique (local via SSH sur le serveur accueil, ou cloud via registry + hébergeur).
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
