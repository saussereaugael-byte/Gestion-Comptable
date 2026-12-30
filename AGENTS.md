# AGENTS.md — Gestion Comptable (projet canonique)

> **Chemin canonique du projet** : `C:\Users\tu_ti\Documents\Second cerveau\Casquette\Gestion-Comptable`
> Dépôt GitHub : `saussereaugael-byte/Gestion-Comptable` (branche `main`) — le répertoire local ci-dessus en est le clone de travail.
>
> **Ne PAS confondre** avec les autres répertoires de la machine qui ne sont PAS ce projet :
> `C:\Users\tu_ti\main-check`, `C:\Users\tu_ti\sci-gestion`, `C:\Users\tu_ti\cmp`, `C:\Users\tu_ti\fusion`,
> `C:\Users\tu_ti\pr4`, `C:\Users\tu_ti\maquettes`, `C:\Users\tu_ti\docs` (copies anciennes, instantanés de branches
> ou brouillons). Toute évolution du projet « Gestion Comptable » se fait dans le chemin canonique ci-dessus
> (et est poussée sur le dépôt GitHub), jamais ailleurs.

Application comptable TPE/PME : front Angular (`app/web`), API REST Node/TypeScript/Express/Prisma (`app/api`),
maquettes HTML (`maquettes/`), spécifications (`docs/`). Base **SQLite** en local (MVP), **PostgreSQL** cible production.

## Points d'attention à l'ouverture du dépôt

- **Historique de corruption** : `app/api/src/server.ts`, `app/api/prisma/schema.prisma` et `app/web/src/app/api.service.ts` ont un temps contenu `[object Object]` (15 octets) sur `origin/main` — cause : flag `skip-worktree` posé en local, qui masquait le contenu sain du working tree. **Corrigé par le commit `85f406c`** (flag levé, contenus sains commités) : `api-tests` et `web-build` repassent au vert en CI. Piège à retenir : un fichier en `skip-worktree` ne remonte jamais ses modifications — vérifier `git ls-files -v | grep ^S` avant de pousser.
- **Flux OAuth2 Shine par redirection : FAIT** (commits `c1f4e29` + `f8204af`, issus de la PR #35) — routeur `app/api/src/routes/banque-oauth.ts` monté dans `server.ts` via `app.use("/api/v1/connexions-bancaires", banqueOauthRouter)`, bouton « Se connecter à Shine » aligné sur l'`ApiService` local (clé `compta_token`, base relative `api/v1`), variables `SHINE_*` dans `app/api/.env` (gitignoré), tests `app/api/tests/oauth-shine.test.ts` **exécutés et OK** (5/5 ; suite complète 231/231).

## Pour qui et comment lire ce dépôt

- **Humain** : `README.md`, `GUIDE-UTILISATION.md`, et les schémas visuels Mermaid dans `docs/modeles/` (rendus automatiquement sur GitHub).
- **IA (agent)** : lire ce fichier, puis `docs/modeles/README.md` (convention de restitution), `MCD.md`, `MLD.md`, `MPD.md`. **Source de vérité du schéma** : `app/api/prisma/schema.prisma` (22 modèles — cf. `docs/indicateurs.md`).

## Commandes essentielles (depuis `app/api`)

| Commande | Rôle |
| --- | --- |
| `npm run dev` | API en watch (`tsx watch src/server.ts`) |
| `npm run build` / `npm start` | Build / démarrage production |
| `npm test` | Tests Vitest (`tests/*.test.ts`) |
| `npm run prisma:generate` | Client Prisma |
| `npm run prisma:migrate` | `prisma migrate dev` |
| `npm run prisma:seed` | Seed PCG (`prisma/seed/pcg-2026.csv`) |
| `npm run db:reset` | Reset + seed |

Front (`app/web`) : `npm install`, `npm start` (ng serve), `npm run build`. Ne jamais commiter de secret (`.env`, clés).

## Architecture

```text
app/api/src/server.ts        — entrée Express (helmet, cors, routes)
app/api/src/auth.ts          — JWT + Argon2id + rôles (SAISIE | VALIDATION | CLOTURE), 2FA TOTP
app/api/src/chiffrement.ts   — AES-256-GCM (clés API)
app/api/src/routes/          — routeurs montés dans server.ts (banque-oauth : flux OAuth2 Shine)
app/api/src/services/        — logique métier (compta, affectation, banque + connecteurs Studio/Shine, IA, OCR, TVA, FEC, EDI, facturation, pièces, TOTP, CSV/OFX/QIF…)
app/api/prisma/schema.prisma — schéma de données (source de vérité, 22 modèles, voir docs/modeles/)
app/api/tests/               — 40 fichiers de tests Vitest + fixtures (cf. docs/indicateurs.md)
app/web/src/app/             — application Angular (PWA)
maquettes/                   — maquettes HTML statiques
docs/                        — CDC/SFD/STD, hébergement, plan de tests, modèles Merise (docs/modeles/)
```

## Conventions et règles métier à respecter

- **Dates métier en `JJ/MM/AAAA`** (chaînes) ; `DateTime` réservé aux timestamps techniques (`createdAt`).
- **Écriture** : statuts `BROUILLARD | VALIDEE | ANNULEE` ; origines `MANUELLE | REGLE | BANQUE | OD | EDI`. Écriture validée **immutable** (correction par OD inverse uniquement). Équilibrage débit = crédit en transaction.
- **Piste d'audit** : hash chaîné SHA-256 (`empreinte`, `empreintePrecedente`), conforme NF Z 42-020 / NF 20-306.
- **Pièces** : anti-doublon par empreinte SHA-256 ; stockage `LOCAL` (MVP) / `S3` (cible).
- **Clés API** (`CleApi`) : chiffrées au repos (AES-256-GCM) ; unicité (societeId, service).
- **Multi-sociétés** : filtrage par `societeId` obligatoire côté API.
- **Plan comptable** : comptes rattachés à l'`Exercice` (version PCG 2023–2026 selon date d'ouverture).

## Documentation du modèle de données (MCD / MLD / MPD)

Dans `docs/modeles/` (identique sur GitHub) : `MCD.md` (entités/associations/cardinalités),
`MLD.md` (relations, PK/FK, unicités), `MPD.md` (DDL SQLite + notes PostgreSQL, mapping Prisma).

Convention de restitution : chaque document contient **à la fois** un diagramme Mermaid (visuel, rendu par GitHub)
et des tableaux structurés (parsables par une IA). Tout changement de schéma se documente dans
`app/api/prisma/schema.prisma` **et** `docs/modeles/` ensemble.

## CI

`.github/workflows/ci.yml` (branche `main`) : markdownlint sur tous les `**/*.md` (MD013/MD036 off), tests API Vitest, build front Angular.
