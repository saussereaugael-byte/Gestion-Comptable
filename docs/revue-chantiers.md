# Revue structurante — chantiers prioritaires

> Base analysée : `origin/main` au commit `3b1dfae` (30/12/2026).
> Nature de ce document : note de revue et de planification. **Cette PR ne corrige pas les quatre chantiers** ; elle les documente pour permettre leur traitement dans des PR ultérieures, avec des périmètres et des tests explicites.

## Appréciation générale

Le projet est **bien structuré et sérieusement documenté pour un MVP**. La séparation entre l’API, le front Angular, les services métier et le schéma Prisma est lisible ; le CDC, la SFD, les STD, le plan de tests et les modèles Merise donnent une trace utile des décisions. La piste d’audit, les contrôles d’équilibre des écritures, les tests API et la CI constituent des bases solides.

Cette appréciation ne doit pas masquer quatre chantiers structurants : un écart de conformité FEC, un filtrage multi-sociétés incomplet sur les journaux, des chiffres documentaires divergents et **le découplage de `server.ts` en routeurs métier**.

## Synthèse des chantiers

| N° | Chantier | Priorité | Constat principal | Résultat attendu |
| --- | --- | --- | --- | --- |
| 1 | Compléter le FEC avec les références et dates de pièces | P1 — conformité | `PieceRef` est présente mais toujours vide ; `PieceDate` est exigée par le CDC sans être produite | Un export FEC traçable et conforme aux règles documentées |
| 2 | Appliquer le filtrage `societeId` aux journaux | P1 — isolation des données | `creerEcriture` recherche un journal uniquement par son code | Impossible de rattacher une écriture au journal d’une autre société |
| 3 | Harmoniser les chiffres de la documentation | P2 — qualité documentaire | Les nombres de modèles, tests, écrans et maquettes varient selon les fichiers | Une définition et une source de vérité pour chaque indicateur |
| 4 | Découpler `server.ts` en routeurs métier | P2 — maintenabilité | Environ 1 900 lignes et une seule grande composition de routes | Des routeurs métier testables et un `server.ts` limité à la composition |

## 1. Combler l’écart FEC `PieceRef` / `PieceDate`

### 1.1 Constat et référence métier

Le CDC §2.12 (`cahier-des-charges.md:192`) et la SFD JUS-05 (`specifications-fonctionnelles-detaillees.md:364`) exigent que la référence de la pièce (`PieceRef`) et sa date (`PieceDate`) figurent dans le FEC pour chaque écriture.

Dans l’implémentation actuelle :

- `app/api/src/services/fec.service.ts:23-27` déclare la colonne `PieceRef`, mais pas `PieceDate` ;
- `app/api/src/services/fec.service.ts:52` écrit systématiquement une chaîne vide pour `PieceRef` ;
- `app/api/prisma/schema.prisma:166-184` conserve le nom, l’empreinte et `createdAt` de la pièce, sans référence métier ni date de pièce explicitement définie ;
- les relations `Ecriture.pieces` et `Ecriture.piecesCom` (`app/api/prisma/schema.prisma:143-144`) permettent déjà de distinguer le rattachement principal et le justificatif commun.

L’écart porte donc à la fois sur l’alimentation de l’export et sur la définition des données sources. Il ne suffit pas de remplacer la chaîne vide par le nom du fichier sans définir la référence unique et la date attendues.

### 1.2 Travail à réaliser

1. Définir avec le métier la référence stable d’une pièce et sa date métier, en distinguant la date du document de `createdAt`, qui est un timestamp technique.
2. Arbitrer le mapping FEC entre les 18 colonnes actuellement testées et l’exigence `PieceDate` du CDC/SFD ; documenter toute évolution de format dans le CDC, la SFD et les STD plutôt que de l’introduire silencieusement.
3. Charger les pièces rattachées lors de l’export et alimenter chaque ligne d’écriture, y compris pour un justificatif commun rattaché à plusieurs écritures. Définir une règle déterministe lorsqu’une écriture possède plusieurs pièces.
4. Conserver un comportement explicite pour une écriture sans pièce et pour les écritures exonérées, sans inventer de référence.
5. Ajouter des tests sur une pièce simple, plusieurs pièces, un justificatif commun, une écriture sans pièce, le format de date et l’isolation entre sociétés.

### 1.3 Critères d’acceptation

- Les références et dates exigées sont présentes et cohérentes avec les pièces rattachées.
- L’ordre des colonnes, les formats de montants et de dates et les exports existants sont vérifiés par les tests.
- Le CDC, la SFD, les STD et le plan de tests décrivent le même contrat FEC.

## 2. Corriger le filtrage `societeId` manquant sur les journaux

### 2.1 Constat et risque

`creerEcriture` charge l’exercice, puis recherche le journal avec :

```typescript
const journal = await prisma.journal.findFirst({ where: { code: input.journalCode } });
```

Cette requête se trouve à `app/api/src/services/compta.service.ts:88`. Elle ne filtre pas par société, alors que le modèle `Journal` porte bien un `societeId` et une unicité composite `@@unique([societeId, code])` (`app/api/prisma/schema.prisma:111-120`). La route de liste `GET /api/v1/journaux` est, elle, correctement filtrée dans `app/api/src/server.ts:405-407`.

Si deux sociétés possèdent un journal avec le même code (`OD`, `BQ`, etc.), `findFirst` peut sélectionner celui de l’autre société. Une écriture pourrait alors être rattachée à un journal étranger, avec un impact sur les états, la piste d’audit et les exports. Le contrôle de société sur l’exercice ne corrige pas cette requête de journal.

### 2.2 Travail à réaliser

1. Dériver le `societeId` de l’exercice déjà chargé dans `creerEcriture` et utiliser la clé composite `societeId_code` pour résoudre le journal.
2. Auditer les autres lectures et écritures de journaux dans les services et routes, afin que le filtrage ne dépende pas uniquement d’un contrôle effectué en amont par un appelant.
3. Conserver une erreur explicite lorsque le journal n’existe pas dans la société, sans révéler l’existence d’un journal appartenant à une autre société.
4. Ajouter un test avec deux sociétés possédant les mêmes codes de journaux, puis vérifier le `journalId` et la société de chaque écriture créée. Ajouter un cas de tentative de rattachement inter-sociétés.

### 2.3 Critères d’acceptation

- Aucune écriture ne peut être rattachée à un journal d’une autre société.
- Le filtrage est garanti dans le service métier, pas seulement dans une route particulière.
- La suite API existante et les nouveaux tests multi-sociétés passent.

## 3. Harmoniser les chiffres de la documentation

### 3.1 Constat et exemples

Les documents ne partagent ni les mêmes valeurs ni toujours la même définition des indicateurs. Sur la base analysée :

- `docs/modeles/README.md:12` annonce **18 modèles**, `AGENTS.md:23` et `AGENTS.md:47` annoncent **19 modèles**, alors que `schema.prisma` en compte **22** ;
- `app/README.md:15` et `app/README.md:28` mentionnent **177 tests**, `cahier-des-charges.md:289` en mentionne **218**, `AGENTS.md:18` une suite **231/231**, et le plan de tests conserve des résultats datés différents, dont **359/359** ;
- `AGENTS.md:48` annonce **24 fichiers de tests**, alors que le répertoire en contient **38** sur la base analysée ;
- `README.md:77`, `README.md:91` et `app/README.md:16` parlent de **13 écrans** et **14 maquettes**, alors que le front déclare davantage de routes et que `maquettes/` contient **17 maquettes numérotées plus `index.html`**.

Ces chiffres peuvent être historiques, mais les documents de présentation ne distinguent pas toujours un état courant d’un résultat daté. Il faut aussi définir ce qui est compté : routes techniques, écrans navigables, fichiers de tests, suites ou assertions, maquettes numérotées ou page d’index.

### 3.2 Travail à réaliser

1. Établir un inventaire des indicateurs avec, pour chacun, sa définition, sa source et la commande de vérification.
2. Mettre à jour les documents de présentation (`README.md`, `app/README.md`, `AGENTS.md`, documents de modèles et synthèses concernées) à partir de cet inventaire.
3. Conserver les anciens chiffres uniquement comme historique explicitement daté, avec la version ou le commit concerné ; ne pas les mélanger avec l’état courant.
4. Préférer une commande ou un contrôle CI qui vérifie les compteurs structurels, plutôt que de multiplier des valeurs saisies manuellement.

### 3.3 Critères d’acceptation

- Deux documents décrivant le même état courant ne donnent pas des valeurs contradictoires.
- Chaque nombre est reproductible à partir d’une source identifiée et datée.
- Les notes historiques restent lisibles sans être présentées comme l’état actuel.
- Markdownlint et la CI restent verts.

## 4. Découpler `server.ts` en routeurs métier

### 4.1 Constat et objectif

`app/api/src/server.ts` compte environ **1 912 lignes** sur la base analysée. Il concentre l’authentification, l’administration, l’organisation, les écritures, les états, les exports, la banque, les pièces, les OD, la TVA, la facturation, l’EDI, TOTP et la configuration. Seul `app/api/src/routes/banque-oauth.ts` est actuellement extrait dans un routeur dédié.

Ce fichier est devenu un point de convergence de trop de responsabilités : toute évolution métier augmente le risque de régression et rend les revues plus difficiles. L’objectif n’est pas de réécrire la logique métier, mais de déplacer les déclarations de routes vers des modules cohérents.

### 4.2 Travail à réaliser

1. Faire de `server.ts` une racine de composition : middlewares globaux, client Prisma partagé, montage des routeurs, contrôle de santé et démarrage.
2. Extraire progressivement des routeurs par domaine, par exemple `auth`, `organisation`, `ecritures`, `etats-exports`, `banque-pieces`, `od`, `tva`, `facturation`, `edi` et `configuration`.
3. Déplacer les helpers partagés (`exerciceDeLaSociete`, contrôles d’appartenance et middlewares) dans un module commun, sans dupliquer la logique métier dans les routeurs.
4. Préserver les contrats HTTP : URLs, ordre des routes paramétrées et routes statiques, rôles, codes d’erreur, parseurs `express.raw` et limites de taille des uploads.
5. Traiter un domaine par PR, avec des tests de caractérisation avant déplacement, puis la suite API complète et le build front après chaque extraction.

### 4.3 Critères d’acceptation

- `server.ts` ne contient plus les déclarations métier détaillées et sert uniquement à composer l’application.
- Chaque routeur a un périmètre métier clair et ne duplique pas les services existants.
- Aucun changement involontaire d’URL, de statut HTTP, d’authentification ou de gestion des uploads.
- Les tests API et le build front restent verts après chaque étape.

## Ordre de traitement recommandé

Les numéros ci-dessus suivent la demande initiale. Pour la livraison, l’ordre suggéré est **2 → 1 → 3 → 4** :

1. **2 — journaux** : correction localisée à fort enjeu d’isolation multi-sociétés.
2. **1 — FEC** : chantier réglementaire nécessitant un arbitrage métier sur les données de pièce.
3. **3 — documentation** : chantier transverse à faible risque, à réaliser avec des sources de vérité reproductibles.
4. **4 — découplage** : refactoring progressif, à effectuer après avoir sécurisé les contrats par des tests de caractérisation.

## Hors périmètre de cette PR

Cette PR ajoute uniquement la présente note de revue. Elle ne modifie ni le générateur FEC, ni les requêtes Prisma, ni les compteurs documentaires existants, ni l’organisation des routes. Ces changements devront faire l’objet de PR séparées afin de garder des revues et des retours arrière ciblés.
