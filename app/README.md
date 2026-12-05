# Application comptable TPE/PME — MVP

MVP développé selon le CDC / la SFD / les STD du dépôt (`cahier-des-charges.md`, `specifications-fonctionnelles-detaillees.md`, `docs/specifications-techniques-detaillees.md`).

## Stack (MVP)

- **API** : Node.js 26 + TypeScript + Express + Prisma — `app/api/`
  - Auth JWT (Argon2id), rôles SAISIE/VALIDATION/CLOTURE
  - Écritures multi-lignes avec contrôle d'équilibre, validation (empreinte SHA-256 chaînée), annulation par OD inverse
  - États : balance, grand livre ; export **FEC** (NF Z 42-020)
  - Plan comptable PCG 2026 (861 comptes) seedé depuis CSV ; validation des comptes par exercice
  - Configuration : clés API chiffrées au repos, jamais renvoyées en clair
  - Tests : vitest + supertest (9 tests)
- **Front** : Angular 18 (standalone) — `app/web/` — thème Hiver « Iceberg », login, liste/validation des écritures, saisie multi-lignes, balance
- **Base** : SQLite en local (démo) — schéma compatible **PostgreSQL** (changer `provider` dans `prisma/schema.prisma` et `DATABASE_URL` pour la production)

## Démarrage rapide

```bash
# API
cd app/api
cp .env.example .env 2>/dev/null || true   # .env déjà fourni en dev
npm install
npx prisma generate
npx prisma db push
npm run prisma:seed          # société démo, exercice 2026, PCG 2026, user demo@compta.local / demo1234
npm test                     # 9 tests
npm run dev                  # http://127.0.0.1:5060

# Front (dans un autre terminal)
cd app/web
npm install
npx ng serve --proxy-config proxy.conf.json   # http://localhost:4200 (proxy /api → 5060)
```

## Déploiement local (serveur « accueil »)

Voir `docs/hebergement-serveur-accueil.md` : `docker-compose.yml` à la racine de `app/` expose l'API en `127.0.0.1:5060` derrière le proxy du portail.

## Limites du MVP

- SQLite local (mono-poste) ; cible prod = PostgreSQL (provider à changer)
- Pas de 2FA TOTP ni de connexion bancaire/EDI/PPF (clés prêtes en Configuration)
- Front : 4 écrans (login, écritures, saisie, balance) ; les 15 maquettes complètes sont dans `maquettes/`

<!-- CI: branche feature/app-mvp — MVP vérifié localement (9/9 tests API, build Angular OK) -->
