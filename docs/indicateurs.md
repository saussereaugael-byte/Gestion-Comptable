# Inventaire des indicateurs documentaires — source de vérité

> Chantier 3 (docs/revue-chantiers.md) : harmoniser les chiffres de la documentation.
> Ce document est la **source de vérité** pour les compteurs structurels cités dans les
> documents de présentation (README.md, app/README.md, AGENTS.md, docs/modeles/README.md).
> État mesuré le 01/01/2027 sur `main` (après PR #83) ; re-vérifié le 02/01/2027 après PR #84 (docs uniquement) — valeurs inchangées ; re-mesuré le 02/01/2027 après PR #85 : **70 fichiers / 654 tests** (F13 + durcissement callbacks). Chaque indicateur précise sa
> **définition**, sa **source** et la **commande de vérification** pour le recalculer.
>
> Règle : les documents d'**état courant** citent ces valeurs (ou renvoient ici) ; les
> anciens chiffres ne subsistent que comme **historique explicitement daté** (tables de
> versions du CDC/SFD/STD/plan de tests), jamais présentés comme l'état actuel.

## Indicateurs

| Indicateur | Définition | Valeur | Source | Commande de vérification |
| --- | --- | --- | --- | --- |
| Modèles Prisma | Nombre de blocs `model` dans le schéma | **22** | `app/api/prisma/schema.prisma` | `grep -cE "^model " app/api/prisma/schema.prisma` |
| Fichiers de tests API | Nombre de `*.test.ts` dans `app/api/tests/` | **70** | `app/api/tests/` | `ls app/api/tests/*.test.ts \| wc -l` |
| Tests API (assertions) | Nombre de tests exécutés par Vitest | **654** | suite Vitest | `cd app/api && DATABASE_URL="file:./test.db" npx vitest run` (colonne « Tests ») — mesuré sur base fraîche (conditions CI) le 02/01/2027 (PR #85) |
| Maquettes HTML | Fichiers `.html` dans `maquettes/` | **19** (18 numérotées + `index.html`) | `maquettes/` | `ls maquettes/*.html \| wc -l` |
| Écrans front (routes) | Nombre de routes déclarées dans le routeur Angular | **21** | `app/web/src/app/app.routes.ts` | `grep -cE "path:" app/web/src/app/app.routes.ts` |

## Correspondance avec les documents

| Document | Emplacement | Indicateur(s) cité(s) | Action |
| --- | --- | --- | --- |
| `docs/modeles/README.md` | § source de vérité | modèles | aligné sur 22 |
| `AGENTS.md` (projet) | § lecture IA, § architecture, § tests | modèles, fichiers de tests | aligné sur 22 / 70 |
| `README.md` | § front, § arborescence | écrans, maquettes | aligné sur 21 / 19 |
| `app/README.md` | § tests | tests API | aligné sur 654 |

## Point d'hygiène migrations — RÉSOLU (30/12/2026)

L'historique `app/api/prisma/migrations/` était en retard sur `schema.prisma` (évolutions
appliquées par `db push`). **Resynchronisé** par l'ajout de la migration de rattrapage
`20261230160000_resync_schema` (générée par `prisma migrate diff` de l'état des migrations
vers le schéma courant, avec reconstructions de tables SQLite préservant les données).

Validation effectuée : `prisma migrate deploy` sur base vierge applique les 4 migrations
(`init` → `add_adresse_societe` → `resync_schema` → `integrateur_universel` (PR #77)) et le diff du résultat avec
`schema.prisma` est **vide** (correspondance exacte).

Pour les bases existantes déjà alignées par `db push` (ex. `dev.db` local) : ne pas rejouer
les migrations ; les marquer comme appliquées via `prisma migrate resolve --applied
<nom_migration>` si l'on bascule ces bases sous `migrate`. Le workflow de dev reste `db push`.

**Limite prouvée (31/12/2026)** — ne jamais rejouer `migrate deploy` sur une base
**peuplée** alignée par `db push`. Testé sur une copie de `dev.db` (4 pièces) : la
reconstruction `Piece` de `20261230160000_resync_schema` échoue avec
`NOT NULL constraint failed: new_Piece.societeId`. Cause racine : les colonnes
`societeId` / `fluxId` / `chemin` / `texteExtrait` / `categorie` / `datePiece` de
`Piece` ont été introduites par `db push`, absentes de l'historique des migrations
(la `Piece` de l'init ne contient que `id`, `ecritureId`, `nom`, `type`, `empreinte`,
`stockage`, `createdAt` — vérifié) ; `societeId NOT NULL` n'a donc aucune source
possible dans un SQL statique. La liste de copie de l'INSERT correspond correctement
aux colonnes de l'état init : y ajouter les colonnes db-push casserait les bases
vierges (`no such column: societeId` — vérifié). Re-validation du même jour : base
vierge + `migrate deploy` → diff **vide** avec `schema.prisma` (`datePiece` est bien
couverte par la resync, aucune migration manquante). Si une base existante doit
passer sous `migrate` : repartir d'une base vierge migrée puis réimporter les
données — jamais rejouer l'historique sur une base peuplée.
