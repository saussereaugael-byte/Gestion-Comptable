# Mise en production — MVP local mono-utilisateur + tunnel HTTPS

> **Objet** : plan opérationnel pour mettre en production le MVP de l'application comptable en **usage local mono-utilisateur** (serveur local + SQLite), avec **exposition web par tunnel HTTPS** — indispensable pour les URL de retour OAuth2/SCA des connecteurs bancaires (Shine) et de l'**intégrateur universel type EnableBanking** (récupération des exports comptables).
> **Références** : CDC §1.5 (modes de déploiement), SFD §6.15 (DEP-01…05) et §6.5 (BAN-19…22), STD §6.4 et §9.6/§9.7 (v2.30), MCD/MLD/MPD (évolution spécifiée v1.22).
> **Date** : 31/12/2026. **Statut** : plan — **P0 côté code livré (PR #71–#76)** ; **P1 TERMINÉ (API + front, PR #77 à #83)** (voir §2). **Variante retenue le 02/01/2027** : tunnel **cantonné à la seule URL de retour bancaire** (§7) — l'application n'est pas exposée sur le web ; **F13 + durcissement callbacks livrés (PR #85)**, **F12 gitignore livré (PR #86)**.

---

## 1. Périmètre du MVP visé

Un seul utilisateur (le dirigeant), sa ou ses sociétés, sur sa propre machine : tenue comptable complète, affectation bancaire, OD, états et clôture, pièces justificatives, exports FEC/CSV/PDF, connexion bancaire **via intégrateur universel** (n'importe quel établissement) ou connecteurs natifs, accès depuis le web via tunnel HTTPS avec authentification forte.

> **Variante retenue (§7, 02/01/2027)** : le tunnel HTTPS ne sert qu'à l'**URL de retour bancaire** (consentement SCA) ; l'application elle-même n'est **pas exposée sur le web** — l'accès reste local/VPN via le portail « accueil ».

---

## 2. Priorisation — déjà développé vs reste à faire

### 2.1 Déjà développé (livré sur `main`, 583 tests API verts)

- **Socle comptable** : PCG 2026, journaux, écritures multi-lignes équilibrées, piste d'audit hash chaîné, rôles, clôture guidée (IS, soldation, report à nouveau), exercices verrouillés.
- **Affectation bancaire** : saisie experte, règles automatiques, validation groupée, lettrage, sélecteur de compte pop-up, correction par OD inverse.
- **OD** : libres, récurrentes, régularisations guidées, extourne guidé depuis l'écran Écritures.
- **États** : balance, grand livre, CR, bilan, SIG, comparaison N/N-k, drill-down, exports FEC/CSV/PDF.
- **Pièces et justification** : dépôt multi-formats, empreinte SHA-256 anti-doublon, OCR texte/PDF, indicateur justifiée/non justifiée/exonérée, justificatif commun, lots de transmission.
- **Banque (partiel)** : connexions PSD2 déclaratives, **connecteurs natifs Qonto/Shine** (clés chiffrées AES-256-GCM, **OAuth2 Shine par redirection livré**), synchronisation manuelle, **import CSV/OFX/QIF annualisé avec anti-doublon renforcé**, filtre année, repli chargement IA via connecteur Studio Shine.
- **Organisation et habilitations** : infos société, guide interne, normes, droits & rôles, auto-enregistrement avec validation admin, mot de passe oublié.
- **Sécurité de base** : JWT 8 h en cookie HttpOnly SameSite=Strict, Argon2id, **2FA TOTP livrée (optionnelle)**, helmet, anti-CSRF (si configuré), clés API chiffrées au repos.

### 2.2 Reste à faire — ordre de priorité pour ce MVP

| Priorité | Lot | Contenu | Références |
| --- | --- | --- | --- |
| **P0 — bloquant** | **Durcissement sécurité avant exposition** | Rate-limiting login/TOTP ; `ORIGINES_AUTORISEES` obligatoire ; 2FA TOTP obligatoire en mode exposé ; cookie `Secure` paramétrable ; correction de la traversée de répertoire du serveur statique ; API liée à 127.0.0.1 ; sauvegardes chiffrées + restauration testée | STD §9.7, §3 ci-dessous (F1…F12) |
| **P1** | **Connecteur intégrateur universel** | Schéma (`ConnexionBanque.referenceExterne` / `sessionIntegrateur` + migration, `CleApi` service `BANQUE_INTEGRATEUR`) ; routes catalogue / sessions / retour ; synchronisation via intégrateur ; front (maquette 18) ; CFG-05 étendu (URL + clé) | SFD BAN-19…22, STD §9.6, MCD/MLD/MPD v1.22 — **TERMINÉ (API + front, PR #77 à #83)** |
| **P2** | **Installation locale outillée** | `.env` de production (secrets forts, `ORIGINES_AUTORISEES`, `FRONT_URL` = URL du tunnel) ; base SQLite dédiée (ex. `prod.db`, **ajoutée au `.gitignore`**) ; `db push` + seed PCG ; compte utilisateur + société réels ; scripts de démarrage/arrêt/sauvegarde | STD §6.4 |
| **P3** | **Tunnel HTTPS + déclarations** | Cloudflare Tunnel (recommandé) ; URL de retour déclarée chez Shine (`SHINE_OAUTH_REDIRECT_URI`) et chez l'intégrateur ; tests de bout en bout via l'URL publique — **variante retenue : tunnel cantonné à la seule URL de retour (§7)** | SFD DEP-02, BAN-22 |
| Hors MVP | Reports assumés | SaaS multi-sociétés PostgreSQL, facturation électronique PDP/PPF réelle, EDI impots réel, OCR images (BAN-05), multi-versions PCG (DOC-06), tableaux de bord avancés | STD §9.1…9.5 |

**Règle** : tant que P0 n'est pas livré et vérifié, **aucune exposition via tunnel**. P1 peut être développé en parallèle mais ne se teste en conditions réelles qu'après P3.

---

## 3. Failles de sécurité à instruire AVANT toute exposition via tunnel

Constats établis par revue du code le 31/12/2026. Le portail « accueil » (filtrage VPN) est **contourné** par le tunnel : la sécurité applicative doit donc être **autonome**.

| ID | Faille | Constat (preuve) | Sévérité | Correctif attendu |
| --- | --- | --- | --- | --- |
| F1 | **Pas de rate-limiting** sur l'authentification | Aucun `express-rate-limit` ni équivalent dans `src/` ni `package.json` ; `POST /api/v1/auth/login` et TOTP illimités | **Critique** | Ajouter un rate-limit (ex. 5 essais / 15 min par IP + compteur par compte) sur login et validation TOTP |
| F2 | **Anti-CSRF et CORS inactifs par défaut** | `antiCsrf` et le CORS laissent tout passer quand `ORIGINES_AUTORISEES` est vide (comportement dev) ; or `app/api/.env` **ne contient pas** `ORIGINES_AUTORISEES` | **Critique** | **Livré (PR #74)** : `MODE_EXPOSE=true` sans `ORIGINES_AUTORISEES` → démarrage refusé (`verifierConfigurationExposition()`, `src/http/exposition.ts`, exit 1 déterministe) ; 5 tests + vérification live dans les deux sens ; reste à renseigner l'URL du tunnel dans `.env` (étape 9) |
| F3 | **2FA TOTP optionnelle** | `Utilisateur.totpSecret` nullable ; le login n'exigeait le code que « si activé » | **Élevée** | **Livré (PR #75)** : `TOTP_OBLIGATOIRE=true` → login sans TOTP refusé (403 `TOTP_OBLIGATOIRE`) + désactivation 2FA interdite (403) ; `totpObligatoire()` dans `src/http/exposition.ts` ; 5 tests ; reste opérationnel : enrôlement en local avant exposition (étape 10) |
| F4 | **Cookie `Secure` lié à `NODE_ENV`** | `secure: process.env.NODE_ENV === "production"` ; `NODE_ENV` absent du `.env` local → cookie posé **sans** `Secure` ; inversement, forcer `Secure` casserait l'accès local en http | **Élevée** | **Livré (PR #76)** : `cookieSecure()` (`src/http/exposition.ts`, env `COOKIE_SECURE` true/false/absent → repli NODE_ENV) utilisé au login et au logout ; 3 tests (cookie réel vérifié dans les deux sens) ; reste opérationnel : `COOKIE_SECURE=true` en exposé (étape 5) |
| F5 | **Robustesse des secrets** | `JWT_SECRET` present dans `.env` (valeur à auditer : longueur/aléatoire) ; `CLE_CHIFFREMENT_HEX` absent → clé de chiffrement **dérivée de `JWT_SECRET`** | **Critique** | Secrets longs aléatoires dédiés (`JWT_SECRET` ≥ 32 octets, `CLE_CHIFFREMENT_HEX` indépendante), hors git, procédure de rotation |
| F6 | **Traversée de répertoire du serveur statique** | `serveur_statique.py::_fichier` bloquait `..` mais `os.path.join(DIST, relatif)` avec un chemin à **lettre de lecteur** (`GET /C:/...`) résolvait hors de `DIST` sous Windows → **lecture de fichier arbitraire** (`.env`, base, pièces) — **fuite démontrée en live le 31/12/2026** (statut 200 + contenu du fichier témoin) | **Critique** | **Livré (PR #73)** : `realpath` + confinement par préfixe (`normcase`) dans DIST, couvre UNC et liens symboliques ; contrôle répétable `python app/verifier-securite-statique.py` (4 contrôles PASS après correctif) + smoke test réel (`GET /` 200, `GET /C:/Windows/win.ini` 403) |
| F7 | **API écoutant sur toutes les interfaces** | `app.listen(PORT)` sans hôte dans `server.ts` → Node écoute sur `0.0.0.0` : l'API est joignable **depuis le LAN** sans passer par le tunnel | **Élevée** | Lier explicitement `127.0.0.1` (paramètre `HOST`) ; pare-feu Windows en défense en profondeur |
| F8 | **Choix et configuration du tunnel** | ngrok (URL publique devnable, pas de contrôle d'accès natif) vs Cloudflare Tunnel (tunnel nommé + politique Access) | **Élevée** | Cloudflare Tunnel recommandé : tunnel nommé, DNS dédié ; **variante retenue (§7)** : n'exposer QUE le chemin de retour API (règle d'ingress + catch-all 404), **sans** politique Access sur ce hostname (elle casserait le retour SCA) — le state token suffit |
| F9 | **Exposition de la base et des pièces** | Le proxy `/api` et le serveur de fichiers doivent ne servir **que** le build Angular et l'API ; `data/` est bien ignoré par git (`app/api/.gitignore`) mais reste lisible par F6 | **Élevée** | Corrigé par F6 + revue des routes servies ; jamais de listing de répertoire |
| F10 | **Sauvegardes absentes ou non testées** | Aucune procédure de sauvegarde/restauration documentée pour la base SQLite et `data/pieces` | **Élevée** | Sauvegarde **chiffrée** quotidienne (base + pièces) sur disque externe hors machine + **restauration testée** (DEP-04) |
| F11 | **Dépendance à l'intégrateur tiers** | Données bancaires transitant chez un tiers (EnableBanking ou équivalent) : RGPD, DPA, durée de conservation, disponibilité | **Moyenne** | Vérifier DPA/sous-traitance RGPD du provider, minimisation des données, modes dégradés (BAN-21) et connecteurs natifs en repli |
| F12 | **Secrets et données dans git** | `.env`, `dev.db`, `data/` sont ignorés ; en revanche une base de production nommée autrement (ex. `prod.db`) **ne le serait pas** | **Moyenne** | **Livré (PR #86)** : `prod.db` (+ journal) ajouté aux `.gitignore` racine et `app/api` ; revue `git status` avant chaque commit |
| F13 | **Retour cross-site et cookie `SameSite=Strict`** | Le cookie de session `compta_token` est `SameSite=Strict` (`routes/auth.ts`) : il n'est **pas joint** au retour cross-site de la banque ou de l'intégrateur (redirection du navigateur). L'activation du consentement se fait côté serveur (endpoint public à state token, PR #82) mais l'`authGuard` peut renvoyer vers /login après la redirection 302 vers le front — même limite théorique sur le flux OAuth Shine existant (callback public puis redirection) | **Moyenne** | **Livré (PR #85)** : `cookieSameSite()` (env `COOKIE_SAMESITE`, défaut Strict) — **besoin confirmé en sandbox le 02/01/2027** (retour /login après le SCA) ; renseigner `COOKIE_SAMESITE=lax` dans `.env` pour un parcours sans reconnexion ; audit Lax documenté (STD §9.7) ; 4 tests écrits avant |

---

## 4. Étapes de mise en production (check-list ordonnée)

1. **Livrer P0** (durcissement, §3 F1…F7, F10) sur une branche dédiée, avec tests vitest de non-régression pour chaque correctif (rate-limit, CSRF configuré, traversée de répertoire, host 127.0.0.1). **Condition bloquante** pour toute la suite.
2. **Mettre à jour le poste** : `git pull` sur `main`, `npm ci` dans `app/api` et `app/web`, `npx prisma generate`.
3. **Builder le front de production** : `cd app/web && npx ng build --configuration production` (le serveur statique sert `web/dist/web`).
4. **Créer la base de production dédiée** : `DATABASE_URL="file:./prod.db"` dans `app/api/.env`, `npx prisma db push`, `npm run prisma:seed` (PCG), puis créer la société réelle et le compte utilisateur via l'application. **Ajouter `prod.db` au `.gitignore`** (F12) — **fait (PR #86)**.
5. **Configurer `.env` de production** : `JWT_SECRET` et `CLE_CHIFFREMENT_HEX` longs aléatoires (F5), `DOSSIER_PIECES` dédié, `HOST=127.0.0.1` (F7). En **mode cantonné (§7, retenu)** : `FRONT_URL` reste local et `MODE_EXPOSE`/`ORIGINES_AUTORISEES`/`TOTP_OBLIGATOIRE`/`COOKIE_SECURE` restent désactivés (l'application n'est pas exposée) ; en exposition complète : `ORIGINES_AUTORISEES` (F2), `FRONT_URL` = URL publique du tunnel, `COOKIE_SECURE=true` (F4), `TOTP_OBLIGATOIRE=true` (F3).
6. **Démarrer en local** (`python app/lancer_compta.py` : API 5060 + front statique 4200) et **valider en local** `http://127.0.0.1:4200` : login, 2FA, création d'une écriture, export FEC, dépôt d'une pièce.
7. **Mettre en place les sauvegardes chiffrées** (base + `data/pieces`) sur disque externe avec tâche planifiée Windows, puis **tester une restauration** complète (F10).
8. **Créer le tunnel HTTPS cantonné** (variante retenue, détail §7) : Cloudflare Tunnel **nommé** + hostname dédié (`cloudflared tunnel login`, `create`, route DNS), règle d'ingress filtrée sur le **seul** chemin `/api/v1/connexions-bancaires/integrateur/retour` vers `http://127.0.0.1:5060` + **catch-all 404** — le front (4200) et le reste de l'API ne sont **pas** exposés. Exemple : `docs/exemple-cloudflared-tunnel-cantonne.yml`. **URL stable obligatoire** (whitelist exacte chez l'intégrateur) : tunnel nommé + domaine à vous, pas de quick tunnel.
9. **Finaliser la configuration du retour** : renseigner `INTEGRATEUR_URL_RETOUR=https://<hostname>/api/v1/connexions-bancaires/integrateur/retour` dans `app/api/.env` ; **`FRONT_URL` reste LOCAL** (`http://localhost:4200`) — endpoint public à state token : l'API traite le consentement côté serveur puis **redirige en 302** vers `${FRONT_URL}/banque/integrateur?integrateur=OK|ERREUR`, redirection suivie par le navigateur local (pattern du callback OAuth Shine). Déclarer l'URL **exacte** (sans query string) dans le Control Panel Enable Banking, et chez Shine (`SHINE_OAUTH_REDIRECT_URI`) si ce connecteur est utilisé ; ne jamais laisser la valeur par défaut `127.0.0.1` en production, injoignable depuis la banque.
10. **Activer la 2FA TOTP** du compte utilisateur (recommandée même en local) et **tester le parcours complet en local** : login + TOTP, navigation, une synchronisation bancaire ; puis le parcours de connexion bancaire de bout en bout, dont le retour SCA via l'URL publique du tunnel (§7).
11. **P1 livré** (API : PR #77–#79 ; front : PR #80–#82 — CFG-05, écran `/banque/integrateur`, finition SCA) : **configurer l'intégrateur** dans l'écran Configuration (CFG-05 : URL + clé API, chiffrées) et **connecter un compte bancaire réel** via le catalogue + consentement SCA (maquette 18). **Vigilance SameSite (F13)** : le cookie de session `SameSite=Strict` n'est pas joint au retour cross-site de la banque — l'activation a bien lieu côté serveur, mais l'authGuard peut renvoyer vers /login après la redirection 302 ; se reconnecter puis ouvrir `/banque/integrateur` pour constater les comptes activés.
12. **Vérifications finales go/no-go** (§5), puis ouverture effective de l'accès. En cas de doute : arrêter le tunnel (`cloudflared tunnel stop`) — l'accès local/VPN via le portail « accueil » reste disponible.

---

## 5. Critères go/no-go avant ouverture du tunnel

> **Mode cantonné (§7)** : ces critères visent une exposition complète de l'application.
> Avec le seul tunnel cantonné, se limitent à : tests verts, sauvegarde chiffrée +
> restauration testée, `git status` propre, test d'intrusion sur le hostname du tunnel
> (tout chemin autre que le retour → 404 ; scan LAN → seul 127.0.0.1 répond) et URL de
> retour déclarée puis testée de bout en bout.

- [ ] P0 livré, tests verts (suite complète + tests dédiés aux correctifs de sécurité).
- [ ] F1…F7 et F10 corrigés et vérifiés en conditions réelles locales.
- [ ] `ORIGINES_AUTORISEES` restreinte à l'URL exacte du tunnel ; anti-CSRF actif (tester un POST depuis une autre origine → 403).
- [ ] 2FA TOTP activée et exigée ; cookie observé `Secure; HttpOnly; SameSite=Strict` dans le navigateur.
- [ ] Test d'intrusion simple : `GET /C:/windows/win.ini` via le tunnel → 403/404 (F6) ; scan des ports LAN → seul 127.0.0.1 répond (F7).
- [ ] Sauvegarde chiffrée effectuée **et restauration testée**.
- [ ] `git status` propre : aucun secret, aucune base, aucune pièce dans les fichiers suivis (F12).
- [ ] URL de retour HTTPS déclarée et testée chez le connecteur bancaire visé.

---

## 6. Exploitation courante (après go)

- Démarrage/arrêt : `python app/lancer_compta.py` + `cloudflared tunnel run <nom>` ; en mode cantonné (§7), l'arrêt du tunnel interrompt les retours SCA bancaires sans affecter l'accès local/VPN (l'application n'est de toute façon pas exposée).
- Sauvegardes quotidiennes chiffrées + revue mensuelle des logs d'audit (piste d'audit hash chaîné).
- Renouvellement SCA bancaire tous les 90 jours (rappels BAN-02) ; rotation des secrets en cas de doute.
- Mises à jour : `git pull` + rebuild front + `prisma db push` si le schéma évolue, **toujours après sauvegarde**.

---

## 7. Variante retenue (02/01/2027) : tunnel cantonné à la seule URL de retour bancaire

> **Décision** : le besoin de tunnel se limite à l'**adresse de retour API** de la
> connexion bancaire (`/api/v1/connexions-bancaires/integrateur/retour`). Le tunnel ne
> doit **pas** exposer le reste de l'application.

### 7.1 Pourquoi c'est possible

Le consentement SCA se déroule **dans le navigateur de l'utilisateur**, sur la même
machine que l'API (MVP local mono-utilisateur) :

1. « Connecter » dans l'app locale → `POST .../integrateur/sessions` en local → l'API
   appelle l'intégrateur (`POST /auth`) avec `redirect_url` = URL publique du tunnel ;
2. le navigateur fait le SCA chez la banque, qui le redirige vers
   `https://<hostname>/api/v1/connexions-bancaires/integrateur/retour?code=…&state=…` —
   **seul passage par le tunnel** ;
3. l'API traite le consentement côté serveur (endpoint public à **state token** UUID,
   pattern PR #82) puis répond **302** vers
   `${FRONT_URL}/banque/integrateur?integrateur=OK|ERREUR` ;
4. `FRONT_URL` **reste local** (`http://localhost:4200`) : le navigateur, sur la même
   machine, suit la redirection chez lui (préférer `localhost`/`127.0.0.1`, exemptés des
   mécanismes « HTTPS-First » des navigateurs).

Enable Banking accepte **HTTP/localhost en sandbox** et **exige HTTPS en production** :
le flux complet se teste donc **sans tunnel** en sandbox (valeur par défaut
`http://127.0.0.1:5060/...`), le tunnel n'est nécessaire que pour un compte réel.

### 7.2 Mise en œuvre

- **Cloudflare Tunnel nommé + hostname dédié** (URL **stable** : la whitelist de
  l'intégrateur exige une correspondance exacte — pas de quick tunnel type
  trycloudflare/ngrok gratuit).
- Règle d'ingress filtrée par chemin + **catch-all 404** :
  `docs/exemple-cloudflared-tunnel-cantonne.yml`. Seule la route `.../integrateur/retour`
  (et optionnellement `.../SHINE/oauth/callback` si le connecteur natif Shine est utilisé,
  même pattern public à state token) est proxifiée vers `http://127.0.0.1:5060`.
- **Pas de politique Cloudflare Access** sur ce hostname : l'interstitiel OTP casserait
  le retour SCA. La protection est le state token in-devignable.
- `.env` : `INTEGRATEUR_URL_RETOUR=https://<hostname>/...`, `COOKIE_SAMESITE=lax`
  (F13, PR #85 — parcours SCA sans reconnexion), `TRUST_PROXY=1` (rate-limit par IP
  réelle derrière cloudflared) ; `FRONT_URL` inchangé (local), `MODE_EXPOSE` désactivé
  (voir `app/api/.env.example`).
- Durcissement **livré (PR #85)** : rate-limit dédié sur les deux callbacks publics
  (`limiteurRetourPublic()`, défaut 30/15 min par IP, env `RETOUR_RATE_LIMIT_MAX`) +
  `TRUST_PROXY=1` derrière cloudflared pour compter par IP client réelle
  (`trustProxyHops()`, `server.ts`).

### 7.3 Impact sur le plan

| Item | Exposition complète (plan initial) | Tunnel cantonné (retenu) |
| --- | --- | --- |
| Surface exposée | front + toute l'API | 1 endpoint GET public à state token |
| MODE_EXPOSE / ORIGINES_AUTORISEES / TOTP_OBLIGATOIRE / COOKIE_SECURE | obligatoires | sans objet (app non exposée) |
| Go/no-go §5 | tous les critères | critères réduits (note en §5) |
| F5 secrets, F10 sauvegardes, F11 RGPD/DPA | requis | **requis inchangés** (F12 gitignore livré PR #86, F13 SameSite livré PR #85) |
| Accès utilisateur | web via tunnel + local/VPN | **local/VPN uniquement** (portail « accueil ») |

### 7.4 Reste à faire spécifique

1. **Sandbox sans tunnel — FAIT le 02/01/2027** : flux SCA complet validé avec l'URL de
   retour `127.0.0.1` par défaut ; F13 confirmé (retour /login, cookie Strict non joint
   au retour cross-site) → correctif livré (PR #85) : renseigner `COOKIE_SAMESITE=lax`
   dans `.env`, redémarrer l'API et re-tester le parcours.
2. **Production** : créer le tunnel nommé + hostname, appliquer la config d'exemple
   (`TRUST_PROXY=1` derrière cloudflared), renseigner `INTEGRATEUR_URL_RETOUR`, déclarer
   l'URL exacte dans le Control Panel, tester avec un établissement pilote.
3. **F12 fait (PR #86)** : `prod.db` (+ journal) aux `.gitignore`. Restent **F5** (secrets : `CLE_CHIFFREMENT_HEX` indépendante, audit `JWT_SECRET`), **F10** (sauvegardes chiffrées + restauration testée) et **F11** (RGPD/DPA) avant tout compte réel, indépendamment du tunnel.
