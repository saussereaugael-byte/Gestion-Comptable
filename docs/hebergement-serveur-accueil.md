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
- `config.json`, `.env`, `etat.json` et les certificats ne sont **pas versionnés** (`.gitignore`).
