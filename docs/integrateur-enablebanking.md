# Intégrateur bancaire — procédure Enable Banking (lot 4, STD §9.6)

> **Objet** : connecter un établissement bancaire réel (ex. Swan) via **Enable Banking**
> en environment **SANDBOX** puis production, avec l'application Compta Gestion.
> État : lot 4 livré le 01/01/2027 (PR #83) — adaptation du client intégrateur à la
> **vraie API Enable Banking** (quick-start + API reference enablebanking.com).
> §3 mis à jour le 02/01/2027 : variante « tunnel cantonné à la seule URL de retour »
> retenue pour la production (docs/mise-en-production-mvp-local.md §7).
> Les lots 2–3 (PR #78/#79) avaient calé des formes « type EnableBanking » qui ne
> correspondaient pas à l'API réelle : ce lot corrige l'authentification, les formats
> de requêtes/réponses et la pagination. L'ancien format de configuration
> `{urlApi, cleApi}` (clé statique Bearer) reste supporté pour les fournisseurs génériques.

## 1. Ce que le lot 4 a changé côté API (`app/api/src/services/integrateur.service.ts`)

| Point | Avant (lots 2–3) | Après (lot 4 — API réelle Enable Banking) |
| --- | --- | --- |
| Authentification | `Authorization: Bearer <clé statique>` | **JWT RS256** signé à chaque appel avec la clé privée PEM de l'application : header `{typ:"JWT", alg:"RS256", kid:<applicationId>}`, payload `{iss:"enablebanking.com", aud:"api.enablebanking.com", iat, exp:iat+3600}` (`jwtEnableBanking()`, `crypto.sign("RSA-SHA256")`) |
| Configuration (CFG-05) | JSON `{urlApi, cleApi}` | JSON `{urlApi, applicationId, clePriveePem, pays?, psuType?}` — chiffré AES-256-GCM (service `BANQUE_INTEGRATEUR`), PEM validé à la lecture ; défauts `pays="FR"`, `psuType="business"` |
| Catalogue | `GET /aspsps` | `GET /aspsps?country=<pays>` (paramètre exigé par Enable Banking) ; banques identifiées par `name` + `country` |
| `POST /auth` | `{aspsp: "<id>", redirect_url, state}` | `{access:{valid_until:+90 j}, aspsp:{name, country} résolu dans le catalogue, state, redirect_url, psu_type}` — **redirect_url SANS query string** (whitelist exact dans le Control Panel ; le `state` est retourné dans la query string du retour) |
| Comptes (POST /sessions) | lus par `id`, IBAN à plat | lus par **`uid`**, IBAN dans **`account_id.iban`**, expiration du consentement depuis **`access.valid_until`** (repli +90 j) |
| Transactions | 1 appel `GET /accounts/{id}/transactions` | **pagination `continuation_key`** (bornée à 20 pages, anti-boucle sur clé répétée) + lecteurs **snake_case** : `booking_date`, `transaction_amount {amount, currency}`, `credit_debit_indicator` (CRDT/DBIT), `remittance_information` (liste jointe), `entry_reference` (référence/anti-doublon), `creditor`/`debtor {name}` (contrepartie côté opposé au titulaire) |
| Route de retour publique | paramètre `session` | **`state` tenu lieu de session** (`session` toujours lu pour rétrocompatibilité) + erreur amont `error`/`error_description` → 400 `CONSENTEMENT_REFUSE` |
| Écran Configuration (front) | 2 champs (URL + clé API) | sélecteur de mode : **Enable Banking** (URL, ID application, clé privée PEM en textarea, pays, psu_type) ou **clé statique** (URL + clé API) |

Tests : `app/api/tests/integrateur-enablebanking.test.ts` (14 tests écrits AVANT le code,
fetch mocké + paire RSA jetable vérifiant la signature JWT par `crypto.verify`).
Suite complète : **646/646** sur base fraîche (68 fichiers) — conditions CI
(`prisma db push` + seed sur base vierge) ; `ng build` OK.

## 2. Prérequis côté Enable Banking (Control Panel)

1. Compte sur <https://enablebanking.com/sign-in/> (lien de connexion par email).
2. **API applications** → « Add a new application » :
   - environnement **Sandbox** pour les essais, production ensuite ;
   - services : **Account Information** (et Payment Initiation si besoin) ;
   - **Redirect URLs** : déclarer **exactement** l'URL de retour de l'API (voir §3) —
     c'est elle qui recevra `?code=…&state=…` après le consentement SCA ;
   - submitting génère et télécharge la **clé privée** : fichier **`<application-id>.pem`**
     (le nom du fichier EST l'ID application, utilisé comme `kid` du JWT).
3. Relever l'**ID application** (UUID du fichier .pem) et conserver le .pem précieusement
   (il permet de signer les JWT ; l'application ne le renvoie jamais, il est stocké chiffré).

## 3. URL de retour à déclarer (whitelist)

La redirection après consentement SCA se fait **dans le navigateur de l'utilisateur** :

- **Usage local / sandbox (navigateur sur la même machine, sans tunnel)** :
  `http://127.0.0.1:5060/api/v1/connexions-bancaires/integrateur/retour`
  → c'est la valeur par défaut de `urlRetourIntegrateur()` ; rien à mettre dans `.env`.
  Enable Banking accepte **HTTP/localhost en sandbox** ; en **production, HTTPS est exigé**.
- **Mode tunnel cantonné — RECOMMANDÉ en production** : le tunnel n'expose **que** ce
  chemin de retour. Déclarer
  `https://<hostname>/api/v1/connexions-bancaires/integrateur/retour` **et** renseigner
  dans `app/api/.env` : `INTEGRATEUR_URL_RETOUR=https://<hostname>/api/v1/connexions-bancaires/integrateur/retour`.
  **`FRONT_URL` reste LOCAL** (`http://localhost:4200`) : après traitement côté serveur,
  la redirection 302 vers le front est suivie par le navigateur de l'utilisateur, sur la
  même machine (pattern callback OAuth Shine). Le front et le reste de l'API ne sont pas
  exposés (règle d'ingress filtrée + catch-all 404) — voir
  `docs/mise-en-production-mvp-local.md` §7 et l'exemple
  `docs/exemple-cloudflared-tunnel-cantonne.yml`.
- **Mode exposé complet (non retenu)** : exposer tout le front via le tunnel avec
  `FRONT_URL=https://<tunnel>` (étapes 8–9 du guide MEP) — implique tout le durcissement
  d'exposition (MODE_EXPOSE, ORIGINES_AUTORISEES, TOTP obligatoire, cookie Secure).

> **Piège** : l'URL déclarée doit correspondre **exactement** (schéma, hôte, port, chemin)
> à celle envoyée dans `POST /auth` — ne pas y ajouter de query string. Une URL de type
> `http://accueil/app/compta/login` (page de login du portail) ne convient pas : le `code`
> n'y serait jamais traité.

## 4. Configuration dans l'application

1. Démarrer l'API et le front (`python app/lancer_compta.py` via le portail, ou
   `npm run dev` dans `app/api` + `npm start` dans `app/web`).
2. **Configuration** → section **« Intégrateur bancaire universel (CFG-05, BAN-19) »** :
   - mode **« Enable Banking — JWT RS256 »** ;
   - URL de l'API : `https://api.enablebanking.com` ;
   - ID de l'application : l'UUID du fichier .pem (ex. `aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee`) ;
   - Clé privée : **coller le contenu complet du fichier .pem** (bloc `-----BEGIN … PRIVATE KEY-----`) ;
   - Pays : `FR` ; Type d'utilisateur : `business` (compte professionnel) ou `personal`.
3. **Enregistrer (chiffrée)** — le JSON part chiffré AES-256-GCM dans `CleApi`
   (service `BANQUE_INTEGRATEUR`) ; il n'est jamais relu ni affiché.

## 5. Connexion d'un compte (consentement SCA) et synchronisation

1. Écran **Banque** → lien **« → Intégrateur universel »** (`/banque/integrateur`).
   > Ne pas saisir la banque + l'IBAN sur l'écran `/banque` : cet écran sert aux
   > connecteurs natifs Qonto/Shine et au mode dégradé CSV/OFX/QIF ; une connexion y
   > créée manuellement n'a pas de `referenceExterne` et ne peut pas être synchronisée
   > via l'intégrateur (erreur `SYNCHRO_SANS_REFERENCE_EXTERNE`).
2. Section 2 : le catalogue se charge (`GET /aspsps?country=FR`) ; rechercher l'établissement
   (ex. **Swan**) et cliquer **Connecter**.
3. Le navigateur est redirigé chez Enable Banking puis vers la banque pour
   l'**authentification forte (SCA)** — aucun identifiant bancaire n'est saisi dans
   l'application (BAN-19/22). Dans le **Sandbox** Enable Banking, utiliser les utilisateurs
   de test fournis par le Control Panel (rubrique Sandbox).
4. Retour automatique sur `/api/v1/connexions-bancaires/integrateur/retour?code=…&state=…`
   → l'API échange le code (`POST /sessions`), active la ou les connexions
   (`ACTIF`, `referenceExterne = uid`, consentement 90 j BAN-02) puis redirige le
   navigateur vers `/banque/integrateur?integrateur=OK` (ou `ERREUR`).
5. Section 4 « Comptes connectés via l'intégrateur » : choisir l'année (BAN-18) et cliquer
   **Synchroniser** — les écritures sont importées avec anti-doublon (BAN-16) et
   rattachement des virements internes (BAN-07). **Reconnecter** relance le SCA
   (renouvellement tous les 90 jours, BAN-02).

## 6. Dépannage

| Symptôme | Cause probable | Piste |
| --- | --- | --- |
| `INTEGRATEUR_CONFIG_INVALIDE` | JSON incomplet ou PEM illisible | résaisir ID application + contenu complet du .pem dans Configuration |
| `401` de l'intégrateur sur chaque appel | JWT invalide (mauvaise clé, `kid` ≠ ID application) | vérifier que l'ID saisi est bien le nom du fichier .pem et que le .pem correspond à cette application |
| `400` sur `POST /auth` | `aspsp` ou `redirect_url` non conforme | l'établissement doit venir du catalogue (`?country=FR`) ; l'URL de retour doit être whitelistée **exactement** (§3) |
| `BANQUE_INTEGRATEUR_INCONNUE` | établissement absent du catalogue du pays configuré | vérifier le pays (CFG-05) et le nom exact dans le catalogue |
| Retour `?error=access_denied` | consentement refusé/annulé chez la banque | relancer **Connecter** |
| `AUCUN_COMPTE_INTEGRATEUR` | aucun compte autorisé dans la session | vérifier les comptes autorisés côté banque lors du SCA |
| `SYNCHRO_SANS_REFERENCE_EXTERNE` | connexion créée manuellement sur `/banque` | refaire le parcours par `/banque/integrateur` (§5) |
| Consentement expiré | SCA 90 j (BAN-02) | bouton **Reconnecter** |
| Retour SCA puis page /login | cookie SameSite=Strict non joint au retour cross-site (F13, confirmé en sandbox le 02/01/2027) | mettre `COOKIE_SAMESITE=lax` dans `app/api/.env`, redémarrer l'API, relancer **Connecter** (PR #85) |

## 7. Limites connues

- La **contrepartie** normalisée (creditor/debtor) n'est pas persistée dans `FluxBancaire`
  (pas de colonne dédiée — hors scope du lot 4) ; elle est calculée par le normaliseur.
- Le consentement affiché suit `access.valid_until` retourné par Enable Banking ;
  certaines banques plafonnent la validité en deçà de 90 j.
- F11 (guide MEP) : RGPD/DPA/durée de conservation à traiter contractuellement avant
  de connecter un compte réel en production.
