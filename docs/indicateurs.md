# Inventaire des indicateurs documentaires — source de vérité

> Chantier 3 (docs/revue-chantiers.md) : harmoniser les chiffres de la documentation.
> Ce document est la **source de vérité** pour les compteurs structurels cités dans les
> documents de présentation (README.md, app/README.md, AGENTS.md, docs/modeles/README.md).
> État mesuré le 30/12/2026 sur `main` (après PR #42). Chaque indicateur précise sa
> **définition**, sa **source** et la **commande de vérification** pour le recalculer.
>
> Règle : les documents d'**état courant** citent ces valeurs (ou renvoient ici) ; les
> anciens chiffres ne subsistent que comme **historique explicitement daté** (tables de
> versions du CDC/SFD/STD/plan de tests), jamais présentés comme l'état actuel.

## Indicateurs

| Indicateur | Définition | Valeur | Source | Commande de vérification |
| --- | --- | --- | --- | --- |
| Modèles Prisma | Nombre de blocs `model` dans le schéma | **22** | `app/api/prisma/schema.prisma` | `grep -cE "^model " app/api/prisma/schema.prisma` |
| Fichiers de tests API | Nombre de `*.test.ts` dans `app/api/tests/` | **40** | `app/api/tests/` | `ls app/api/tests/*.test.ts \| wc -l` |
| Tests API (assertions) | Nombre de tests exécutés par Vitest | **367** | suite Vitest | `cd app/api && DATABASE_URL="file:./test.db" npx vitest run` (colonne « Tests ») |
| Maquettes HTML | Fichiers `.html` dans `maquettes/` | **18** (17 numérotées + `index.html`) | `maquettes/` | `ls maquettes/*.html \| wc -l` |
| Écrans front (routes) | Nombre de routes déclarées dans le routeur Angular | **21** | `app/web/src/app/app.routes.ts` | `grep -cE "path:" app/web/src/app/app.routes.ts` |

## Correspondance avec les documents

| Document | Emplacement | Indicateur(s) cité(s) | Action |
| --- | --- | --- | --- |
| `docs/modeles/README.md` | § source de vérité | modèles | aligné sur 22 |
| `AGENTS.md` (projet) | § lecture IA, § architecture, § tests | modèles, fichiers de tests | aligné sur 22 / 40 |
| `README.md` | § front, § arborescence | écrans, maquettes | aligné sur 21 / 18 |
| `app/README.md` | § tests | tests API | aligné sur 367 |

## Point d'hygiène connexe (hors chantier 3)

L'historique `app/api/prisma/migrations/` est en retard sur `schema.prisma` (évolutions
appliquées par `db push`). À resynchroniser dans un chantier dédié ; en attendant, la
commande de référence pour l'état du schéma reste `npx prisma db push`.
