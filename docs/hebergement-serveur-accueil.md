# Héberger l'application derrière le portail local « accueil »

| | |
|---|---|
| **Portail** | `http://accueil/` — serveur Python local (stdlib) : page d'accueil + filtrage VPN + proxy inverse `/app/<id>/` + démarrage/arrêt des applications |
| **Objectif** | Servir l'application comptable en local (poste + téléphone via VPN) sans achat matériel ni coût cloud |

> Procédure générique : aucune IP, nom de poste ou clé réelle n'y figure. Les valeurs entre `<...>` sont à remplacer localement.

---

## 1. Principe

Le portail « accueil » écoute sur `0.0.0.0:80` mais **refuse (403) toute requête** dont l'IP source n'est pas le loopback ou un sous-réseau VPN (détection auto des adaptateurs WireGuard/NordLynx/Tailscale/OpenVPN + liste CIDR dans `config.json`). Les applications restent sur `127.0.0.1` et ne sont joignables que via le proxy `/app/<id>/…`.

**L'application comptable sera donc un 4ᵉ bloc** déclaré dans `config.json`, servi sur un port interne dédié (ex. 5060), derrière le même filtrage VPN.

## 2. Prérequis

- Le portail « accueil » fonctionnel (`http://accueil/`, `config.json`, `server.py`).
- Docker Desktop (ou Docker Engine) installé sur le serveur hôte.
- WireGuard (ou équivalent) configuré : le serveur hôte et les clients (poste, téléphone) partagent le même VPN (plage ex. `100.64.0.0/10`).
- Nom `accueil` déclaré dans le fichier hosts de chaque client (`<IP_VPN_du_serveur> accueil`), jamais l'IP LAN.

## 3. Déploiement (pas à pas)

1. **Créer le dossier de déploiement** à côté des autres applications, ex. `..\compta-app\` avec :
   - `docker-compose.yml` :

```yaml
services:
  db:
    image: postgres:16
    restart: unless-stopped
    environment:
      POSTGRES_DB: compta
      POSTGRES_USER: compta
      POSTGRES_PASSWORD: ${DB_PASSWORD}   # secret, jamais en dur
    volumes:
      - compta_pgdata:/var/lib/postgresql/data
    # reste sur le réseau docker interne ; exposé uniquement en 127.0.0.1 si besoin
    ports:
      - "127.0.0.1:5433:5432"

  api:
    image: registry/compta-api:latest
    restart: unless-stopped
    environment:
      ASPNETCORE_URLS: http://0.0.0.0:5060
      ConnectionStrings__Default: Host=db;Port=5432;Database=compta;Username=compta;Password=${DB_PASSWORD}
      Jwt__Secret: ${JWT_SECRET}
      Totp__Issuer: ComptaApp
    depends_on:
      - db
    ports:
      - "127.0.0.1:5060:5060"

  caddy:
    image: caddy:2
    restart: unless-stopped
    volumes:
      - ./Caddyfile:/etc/caddy/Caddyfile
      - caddy_data:/data
    ports:
      - "127.0.0.1:5443:443"   # TLS interne (mkcert) exposé en loopback uniquement

volumes:
  compta_pgdata:
  caddy_data:
```

- `Caddyfile` (TLS interne via certificats `mkcert`) :

```caddyfile
https://compta.local {
  tls /certs/compta.local.pem /certs/compta.local-key.pem
  reverse_proxy api:5060
}
```

- `.env` (à la racine, **non versionné**, dans `.gitignore`) : `DB_PASSWORD`, `JWT_SECRET`.

1. **Build de l'image API** depuis le dépôt (CI GitHub Actions) : `docker build -t registry/compta-api:latest .` puis `docker compose up -d`.
2. **Déclarer l'application dans `config.json`** du portail accueil :

```json
{
  "id": "compta-app",
  "nom": "Compta TPE/PME",
  "description": "Application comptable (PCG, banque, facturation électronique, TVA, EDI fiscal).",
  "dossier": "..\\compta-app",
  "port": 5060,
  "commande": ["docker", "compose", "up", "-d"],
  "couleur": "#0f766e"
}
```

   Régénérer la page (`generer_page.py`) puis vérifier `http://accueil/`.
4. **Accès** : `http://accueil/app/compta-app/` (HTTP interne via le proxy) ou `https://<hote-vpn>:5443/` (TLS) selon la configuration retenue. Le filtrage VPN s'applique automatiquement.
5. **Arrêt/démarrage** : boutons de la carte (API `/api/lancer/compta-app`, `/api/arreter/compta-app`) ou `docker compose stop/start`.

## 3bis. Intégration de l'application comptable (front Angular + API Node)

L'application est servie derrière le portail via **un seul port** (le front statique + proxy /api) :

- `app/serveur_statique.py` (bibliothèque standard) : sert le build Angular `web/dist/web/browser` sur `127.0.0.1:4200` (fallback `index.html` pour le routing) et **proxifie `/api/*` vers l'API Node `127.0.0.1:5060`**.
- `app/lancer_compta.py` : démarre l'API (sous-processus, `npx tsx src/server.ts` dans `app/api`) si elle ne répond pas, puis lance le serveur statique. L'arrêt par le portail (`taskkill /T`) tue tout l'arbre.
- Le front utilise des **URL d'API relatives** (`api/v1/...` résolues via `<base href="/">`) : le portail réécrit automatiquement `href="/"` en `href="/app/<id>/"`, donc les appels partent en `/app/<id>/api/...` et sont dépixélisés par le proxy du portail avant d'atteindre le serveur statique.

Entrée `config.json` du portail (dossier relatif au portail, port du front statique) :

```json
{
  "id": "compta",
  "nom": "Gestion Comptable",
  "description": "Comptabilité TPE/PME : PCG, banque (Qonto/Shine/PSD2), TVA CA3/CA12, facturation électronique, EDI fiscal, clôture.",
  "dossier": "..\\..\\..\\..\\<dossier-app>\\app",
  "port": 4200,
  "commande": ["python", "lancer_compta.py"],
  "couleur": "#14648A"
}
```

Vérifications : `http://accueil/api/apps` (carte « en ligne »), `http://accueil/app/compta/` (front, `<base href="/app/compta/">`), `http://accueil/app/compta/api/v1/health` (API via proxy). Démarrage/arrêt : `POST /api/lancer/compta` / `POST /api/arreter/compta`.

## 4. Réseau et accès téléphone

- Le téléphone rejoint le même VPN WireGuard (app mobile WireGuard + config client) ; son navigateur ouvre `http://accueil/app/compta-app/` (résolution `accueil` → IP VPN du serveur).
- L'app Angular est une **PWA** : installable depuis le navigateur du téléphone (« Ajouter à l'écran d'accueil »).
- Aucune ouverture de port vers Internet : seuls le port 80 du portail (filtré VPN) et éventuellement 5443 en loopback/VPN sont utilisés.

## 5. Sauvegardes

- `pg_dump` chiffré automatisé (tâche planifiée) : `docker exec compta-db pg_dump -U compta compta | gpg -c -o backup_$(date +%F).sql.gpg` vers un disque externe.
- Test de restauration mensuel documenté.

## 6. Points de vigilance

- Le portail filtre par **IP VPN** mais n'authentifie pas : l'application doit apporter sa propre auth (**JWT + TOTP 2FA**, mots de passe Argon2id) — prévu dans les STD.
- Toujours du **HTTPS** côté client dès que possible (Caddy/mkcert en local, Let's Encrypt en cloud).
- Les clés API (IA, banque, PPF, EDI) sont saisies dans l'espace **Configuration** de l'app (chiffrées en base), jamais dans `config.json` ni `.env` commités.
- **`CLE_CHIFFREMENT_HEX` est OBLIGATOIRE en production et dès qu'on enregistre de vraies clés API** (revue sécurité point 4) : c'est la clé AES-256-GCM (64 caractères hex) qui chiffre les clés API au repos. Sans elle, l'API refuse de démarrer en production ; en dev, une clé locale est persistée dans `.cle-chiffrement-dev.key` (gitignoré) pour que les secrets survivent aux redémarrages. Générer une clé : `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`. Prévoir une **procédure de rotation** : toute rotation rend les anciennes valeurs chiffrées indéchiffrables (prévoir de re-saisir les clés API).
- **Session par cookie HttpOnly** (revue sécurité point 2) : le JWT est posé dans un cookie `HttpOnly; SameSite=Strict` (`Secure` en production) à la connexion, plus stocké dans `localStorage`. En production, configurer `ORIGINES_AUTORISEES` (origines séparées par des virgules) pour restreindre le CORS et activer la vérification d'origine anti-CSRF sur les mutations.
- `config.json`, `.env`, `etat.json`, `.cle-chiffrement-dev.key` et les certificats ne sont **pas versionnés** (`.gitignore`).
