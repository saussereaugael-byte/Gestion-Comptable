# Revue de code — points 1 à 4 : sécurité et mise en qualité

> Document de revue établi le 30/12/2026 sur `main` (commit `e433861`).
> Objet : documenter et préciser les points 1 à 4 de la revue pour préparer une campagne de mise en qualité.
> **Aucun correctif n'est appliqué par ce document** : chaque point décrit le constat, le risque et la correction cible.
> Les points 5 à 16 de la revue (CORS, découpage de `server.ts`, FEC PieceRef, documentation, CI…) sont hors périmètre de ce fichier.

## Synthèse

| Point | Fichier concerné | Sévérité | Effort estimé |
| --- | --- | --- | --- |
| 1 — Contrôle `societeId` incomplet à la création d'écriture | `app/api/src/server.ts:218-229` | Moyenne | Faible |
| 2 — JWT stocké dans `localStorage` (front) | `app/web/src/app/api.service.ts:10,32-33,39` | Élevée (cible prod) | Moyen |
| 3 — JWT accepté en query param `?token=` (OAuth Shine) | `app/api/src/routes/banque-oauth.ts:17-29` | Moyenne | Moyen |
| 4 — Clé de chiffrement dérivée d'un secret éphémère en dev | `app/api/src/chiffrement.ts:10-14` + `app/api/src/auth.ts:8-16` | Moyenne | Faible |

---

## Point 1 — Contrôle `societeId` incomplet à la création d'écriture

**Fichier** : `app/api/src/server.ts`, route `POST /api/v1/ecritures` (lignes 218-229).

### 1.1 Constat

```typescript
const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
if (ex && ex.societeId !== req.user!.societeId) {
  return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
}
const e = await creerEcriture(exerciceId, req.body as EcritureInput, req.user!.id);
```

La condition `ex && ex.societeId !== ...` ne retourne 403 que si l'exercice **existe** et appartient à une autre société. Deux cas dégradés :

- **Exercice inexistant** (`ex === null`) : le contrôle est court-circuité et l'appel part dans `creerEcriture`, qui lève « Exercice introuvable » → réponse **422** au lieu d'un **404** propre.
- **ExerciceId non numérique** (`Number(req.body.exerciceId)` → `NaN`) : non validé en entrée, il retombe dans le même chemin d'erreur générique 422.

Le contrôle de société repose donc sur le service métier au lieu d'être garanti par la route, contrairement aux autres routes (`GET /api/v1/comptes`, états, exports…) qui passent par le helper `exerciceDeLaSociete()` avec un 403 systématique.

### 1.2 Risque

- Pas de fuite de données inter-sociétés avérée aujourd'hui (le service vérifie), mais **contrôle non uniforme** : le comportement dépend de l'implémentation de `creerEcriture`, pas d'une garantie de la route.
- Codes d'erreur incohérents (422 au lieu de 403/404) qui compliquent le traitement côté front et les tests.
- Ce pattern `if (ex && ...)` est un **anti-pattern répétable** : toute future route copiée sur ce modèle hériterait du défaut.

### 1.3 Correction cible

1. Aligner la route sur le helper existant : `if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) return 403;` — ou distinguer explicitement 404 (inexistant) / 403 (autre société).
2. Valider `exerciceId` en entrée (`Number.isFinite`) avant toute requête Prisma.
3. À plus long terme : centraliser ce contrôle dans un middleware `exerciceDeLaSociete` réutilisable sur toutes les routes paramétrées.

### 1.4 Tests à ajouter

- Création d'écriture avec un `exerciceId` inexistant → 404 (ou 403 selon convention retenue), pas 422.
- Création avec un `exerciceId` d'une autre société → 403.
- Création avec un `exerciceId` non numérique → 400.

---

## Point 2 — JWT stocké dans `localStorage` côté front

**Fichier** : `app/web/src/app/api.service.ts` (lignes 10, 32-33, 39) ; token émis par `app/api/src/auth.ts` (`signToken`, expiration 8 h).

### 2.1 Constat

```typescript
private token: string | null = localStorage.getItem("compta_token");
// ...
localStorage.setItem("compta_token", r.token);
// ...
localStorage.removeItem("compta_token");
```

Le JWT est persisté dans `localStorage` et rejoint à chaque requête via le header `Authorization: Bearer …` (`headers()`).

### 2.2 Risque

- **Vol de token par XSS** : tout script injecté dans la page (dépendance compromise, contenu utilisateur mal assaini) peut lire `localStorage` et exfiltrer le JWT, qui est valide 8 h et porte `role` + `societeId`.
- Pas de protection native du navigateur sur `localStorage` (contrairement à un cookie `HttpOnly`).
- Impact d'autant plus sensible que les rôles `VALIDATION` / `CLOTURE` autorisent des opérations sensibles (validation, clôture, gestion des clés API).

### 2.3 Correction cible (cible production — le MVP local en 127.0.0.1 est peu exposé)

1. Émettre le JWT dans un **cookie `HttpOnly; Secure; SameSite=Strict`** posé par l'API à la connexion, et supprimer le stockage `localStorage`.
2. Adapter le front : `withCredentials: true` sur les appels, suppression du header `Authorization` manuel.
3. En contrepartie, traiter le **risque CSRF** : `SameSite=Strict` + jeton anti-CSRF sur les mutations, ou vérifier l'en-tête `Origin`.
4. Conserver une durée de vie courte du token (8 h actuellement) et prévoir un mécanisme de refresh sécurisé.

### 2.4 Tests à ajouter

- Login → cookie de session présent avec flags `HttpOnly`, `Secure`, `SameSite`.
- Appel API sans cookie → 401 ; avec cookie valide → 200.
- Vérification qu'aucune donnée de session n'est lisible depuis `localStorage` côté front.

---

## Point 3 — JWT accepté en query param `?token=` sur le flux OAuth Shine

**Fichier** : `app/api/src/routes/banque-oauth.ts`, fonction `authHeaderOuQuery` (lignes 17-29), utilisée sur `GET /SHINE/oauth/autoriser`.

### 3.1 Constat

```typescript
function authHeaderOuQuery(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.headers.authorization && typeof req.query.token === "string" && req.query.token) {
    try {
      const p = verifyToken(req.query.token);
      req.user = { id: p.sub, email: p.email, role: p.role, societeId: p.societeId };
      next();
      return;
    } catch { /* 401 */ }
  }
  authMiddleware(req, res, next);
}
```

Le commentaire de la route assume ce choix : « Auth : header Authorization, ou `?token=` pour une navigation plein écran depuis le front ».

### 3.2 Risque

- **Fuite du JWT dans les logs** : les URL sont journalisées par les proxies, reverse-proxies, journaux navigateur et outils de monitoring — le token y apparaîtrait en clair.
- **Exposition via l'historique navigateur** et l'en-tête `Referer` lors de navigations ultérieures.
- Le token transitive alors par des canaux non chiffrés en fin de chaîne (logs), hors du contrôle de l'application.

### 3.3 Correction cible

1. **Supprimer le passage du JWT en query param.** Pour la navigation plein écran vers l'URL d'autorisation Shine, préférer :
   - un appel API préalable (fetch avec header `Authorization`) qui retourne l'URL d'autorisation, puis `window.location.href` vers cette URL **sans** token applicatif ;
   - ou un **jeton éphémère à usage unique** (type `state` OAuth), stocké côté serveur avec expiration courte, qui ne rejoue pas la session JWT.
2. Si le paramètre `?token=` doit temporairement survivre : journaliser son absence dans les logs, documenter le risque accepté dans `docs/specifications-techniques-detaillees.md`, et prévoir une date de retrait.
3. Vérifier que le `state` OAuth est bien validé au callback (protection CSRF du flux) — contrôle à confirmer dans `shineOauthCallback` (`app/api/src/services/banque-connecteurs.service.ts`).

### 3.4 Tests à ajouter

- Appel de `/SHINE/oauth/autoriser` avec `?token=` → refusé (401/400) une fois le correctif appliqué.
- Callback OAuth avec `state` invalide ou rejoué → refusé.
- Vérification qu'aucun token n'apparaît dans les URL journalisées.

---

## Point 4 — Clé de chiffrement dérivée d'un secret éphémère en dev

**Fichiers** : `app/api/src/chiffrement.ts`, fonction `cle()` (lignes 10-14) ; `app/api/src/auth.ts` (lignes 8-16).

### 4.1 Constat

```typescript
// chiffrement.ts
function cle(): Buffer {
  const hex = process.env.CLE_CHIFFREMENT_HEX ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, "hex");
  return crypto.createHash("sha256").update(process.env.JWT_SECRET ?? "").digest();
}
```

```typescript
// auth.ts — en dev, JWT_SECRET est aléatoire à chaque démarrage
const JWT_SECRET = process.env.JWT_SECRET ?? (process.env.NODE_ENV === "production"
  ? (() => { throw new Error("JWT_SECRET obligatoire en production"); })()
  : crypto.randomBytes(32).toString("hex"));
```

En l'absence de `CLE_CHIFFREMENT_HEX`, la clé AES-256-GCM protégeant les clés API (`CleApi.valeurChiffree`) est le **SHA-256 de `JWT_SECRET`**, qui est **régénéré aléatoirement à chaque boot** en dev.

### 4.2 Risque

- **Perte d'accès aux secrets chiffrés** : une clé API enregistrée en dev devient **indéchiffrable après redémarrage** de l'API (`dechiffrer` échouera sur le tag GCM). Perte silencieuse de données pour l'utilisateur.
- **Absence de séparation des secrets** : la clé de chiffrement au repos dérive du secret de signature JWT. Si l'un est compromis, l'autre l'est par construction. En production, `CLE_CHIFFREMENT_HEX` dédié est requis de fait, mais rien ne l'impose au démarrage.
- Le repli silencieux (pas d'erreur, pas de warning spécifique à `chiffrement.ts`) retarde la détection du problème.

### 4.3 Correction cible

1. **Fail-fast au démarrage** : si `CLE_CHIFFREMENT_HEX` est absent, afficher un avertissement explicite (« les clés API chiffrées ne survivront pas au redémarrage ») voire refuser de démarrer hors dev/test.
2. En dev, **persister une clé locale** (fichier gitignoré, ex. `.env` ou fichier dédié) plutôt que dériver d'un secret éphémère.
3. Documenter dans `app/api/.env.example` et `docs/hebergement-serveur-accueil.md` que `CLE_CHIFFREMENT_HEX` est **obligatoire** dès qu'on enregistre de vraies clés API, et prévoir une procédure de rotation.
4. À terme : valider la présence et le format des secrets au boot dans un module de configuration centralisé (étendre l'approche `JWT_SECRET obligatoire en production`).

### 4.4 Tests à ajouter

- Démarrage sans `CLE_CHIFFREMENT_HEX` et sans `JWT_SECRET` → comportement documenté (warning ou erreur) vérifié par un test.
- Chiffrer avec une clé, redémarrer avec une **autre** clé dérivée → `dechiffrer` échoue de façon explicite (test du message d'erreur).
- Round-trip `chiffrer`/`dechiffrer` avec `CLE_CHIFFREMENT_HEX` fixe → inchangé.

---

## Prochaine étape suggérée

Traiter les points par ordre **2 → 3 → 1 → 4** : les points 2 et 3 conditionnent l'ouverture du SaaS à de vrais utilisateurs (P4 du CDC), tandis que les points 1 et 4 sont des correctifs locaux à faible effort qui peuvent être livrés immédiatement avec leurs tests.
