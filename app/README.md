# Application comptable TPE/PME — MVP

MVP développé selon le CDC / la SFD / les STD du dépôt (`cahier-des-charges.md`, `specifications-fonctionnelles-detaillees.md`, `docs/specifications-techniques-detaillees.md`).

## Stack (MVP)

- **API** : Node.js 26 + TypeScript + Express + Prisma — `app/api/`
  - Auth JWT (Argon2id), rôles SAISIE/VALIDATION/CLOTURE, **2FA TOTP** optionnelle
  - Écritures multi-lignes avec contrôle d'équilibre, validation (empreinte SHA-256 chaînée), annulation par OD inverse, **numérotation par journal**
  - États : balance, grand livre, compte de résultat, bilan, SIG, comparaison N/N-k ; exports **FEC** (NF Z 42-020), CSV, PDF
  - OD récurrentes + régularisations guidées ; clôture guidée (IS, report à nouveau, verrouillage)
  - Banque : connecteurs **Qonto/Shine natifs** + PSD2 déclaratif (SCA 90 j), import CSV, rapprochement, lettrage (AFF-04)
  - **TVA** CA3/CA12, **facturation électronique** (cycle de vie, conformité), **EDI fiscal** (liasse, AR, calendrier)
  - Configuration : clés API chiffrées au repos AES-256-GCM, jamais renvoyées en clair
  - Tests : vitest + supertest (367 tests, 40 fichiers — cf. `docs/indicateurs.md`)
- **Front** : Angular 18 (standalone) — `app/web/` — **13 écrans** (tableau de bord, écritures, saisie, balance, affectation, OD, états, banque, factures, FE, TVA, EDI, configuration, déclaration d'accessibilité), **4 visuels saisonniers** (Hiver Iceberg / Printemps / Été / Automne) à sélection auto + switch
- **Base** : SQLite en local (démo) — schéma compatible **PostgreSQL** (changer `provider` dans `prisma/schema.prisma` et `DATABASE_URL` pour la production)

## Démarrage rapide

```bash
# API
cd app/api
npm install
npx prisma generate
npx prisma db push
npm run prisma:seed          # société démo, exercice 2026, PCG 2026, user demo@compta.local / demo1234
npm test                     # 604 tests (63 fichiers)
npm run dev                  # http://127.0.0.1:5060

# Front (dans un autre terminal)
cd app/web
npm install
npx ng serve --proxy-config proxy.conf.json   # http://localhost:4200 (proxy /api → 5060)
```

## Déploiement local (serveur « accueil »)

Voir `docs/hebergement-serveur-accueil.md` : `docker-compose.yml` à la racine de `app/` expose l'API en `127.0.0.1:5060` derrière le proxy du portail.

## Limites restantes (P3)

- SQLite local (mono-poste) ; cible prod = PostgreSQL + S3 chiffré
- Webhooks signés (HMAC), appel IA réel (mock déterministe sans clé), tableaux de bord avancés, notes de frais, espace collaboratif
- Les maquettes complètes (14 écrans) sont dans `maquettes/`
