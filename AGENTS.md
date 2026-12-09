# AGENTS.md — compta-api (Gestion Comptable TPE/PME)

API REST de gestion comptable pour TPE/PME (MVP). Node.js / TypeScript / Express 4 / Prisma 5.
Base **SQLite en local/démo**, **PostgreSQL** cible production (même schéma Prisma, provider à switch).

## Pour qui et comment lire ce dépôt

- **Humain** : guide d'utilisation `GUIDE-UTILISATION.md` et schémas visuels Mermaid dans `docs/modeles/` (rendus automatiquement sur GitHub).
- **IA (agent)** : lire ce fichier puis `docs/modeles/README.md` (convention de restitution), `docs/modeles/MCD.md`, `MLD.md`, `MPD.md`. La **source de vérité** du schéma est `prisma/schema.prisma` ; les documents `docs/modeles/` en sont la documentation.

## Commandes essentielles

| Commande | Rôle |
| --- | --- |
| `npm run dev` | API en watch (`tsx watch src/server.ts`) |
| `npm run build` / `npm start` | Build TypeScript / démarrage production |
| `npm test` | Tests Vitest (`tests/*.test.ts`) |
| `npm run prisma:generate` | Génération du client Prisma |
| `npm run prisma:migrate` | Migration dev (`prisma migrate dev`) |
| `npm run prisma:seed` | Seed du plan comptable PCG (`prisma/seed/pcg-2026.csv`) |
| `npm run db:reset` | Reset complet + seed |

Variables d'environnement : voir `.env` (modèle `app/api/.env.example`). Ne jamais commiter de secret.

## Architecture

```text
src/server.ts        — point d'entrée Express (helmet, cors, routes)
src/auth.ts          — JWT + Argon2id + rôles (SAISIE | VALIDATION | CLOTURE)
src/chiffrement.ts   — chiffrement AES-256-GCM (clés API, secrets)
src/services/        — logique métier (compta, affectation, csv-bancaire, fec, pieces)
prisma/schema.prisma — schéma de données (source de vérité, voir docs/modeles/)
prisma/seed/         — seed PCG 2026
tests/               — tests Vitest + fixtures
```

## Conventions et règles métier à respecter

- **Dates métier stockées en `JJ/MM/AAAA`** (chaînes) ; `DateTime` uniquement pour les timestamps techniques (`createdAt`).
- **Écriture** : statuts `BROUILLARD | VALIDEE | ANNULEE` ; origines `MANUELLE | REGLE | BANQUE | OD | EDI`. Une écriture validée n'est **jamais modifiée** : annulation par OD inverse uniquement. Équilibrage débit = crédit contrôlé en transaction.
- **Piste d'audit** : hash chaîné SHA-256 (`empreinte`, `empreintePrecedente`) conforme NF Z 42-020 / NF 20-306.
- **Pièces justificatives** : anti-doublon par `empreinte` = SHA-256 du contenu ; stockage `LOCAL` (MVP) ou `S3` (cible).
- **Clés API** (`CleApi`) : toujours chiffrées au repos (AES-256-GCM), jamais en clair.
- **Multi-sociétés** : toute entité métier est rattachée à `Societe` ; le filtrage par société est obligatoire côté API.
- **Plan comptable** : comptes rattachés à l'`Exercice` (version PCG selon date d'ouverture, 2023–2026).

## Documentation du modèle de données (MCD / MLD / MPD)

Située dans `docs/modeles/` (identique sur le dépôt GitHub `Gestion-Comptable`) :

| Niveau | Fichier | Contenu |
| --- | --- | --- |
| MCD (conceptuel) | `docs/modeles/MCD.md` | Entités, associations, cardinalités (Merise) |
| MLD (logique) | `docs/modeles/MLD.md` | Relations, clés primaires/étrangères, unicités |
| MPD (physique) | `docs/modeles/MPD.md` | DDL SQL (SQLite MVP / PostgreSQL cible), mapping Prisma |

Convention de restitution : chaque document contient **à la fois** un diagramme Mermaid (visuel, pour les humains, rendu par GitHub) et des tableaux structurés (lisibles par une IA). Ne documenter un changement de schéma que dans `prisma/schema.prisma` + `docs/modeles/` ensemble.

## Dépôt GitHub

`saussereaugael-byte/Gestion-Comptable` (branche `main`) : `app/api` reflète ce répertoire local, `docs/` les spécifications, `maquettes/` le front. CI : markdownlint sur tous les `.md` + tests API + build front.
