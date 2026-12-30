# Modèle de données — MCD / MLD / MPD

Documentation du modèle de données de l'application comptable (projet canonique :
`C:\Users\tu_ti\Documents\Second cerveau\Casquette\Gestion-Comptable`, dépôt GitHub
`saussereaugael-byte/Gestion-Comptable`), selon la méthode Merise :

```text
MCD (conceptuel)  →  MLD (logique)  →  MPD (physique)
   MCD.md    →   MLD.md    →   MPD.md
```

- **Source de vérité** : `app/api/prisma/schema.prisma` (22 modèles — cf. `docs/indicateurs.md`, MVP SQLite local, cible PostgreSQL).
- Tout changement de schéma se fait dans `schema.prisma` **et** dans ces trois documents.

## Convention de restitution (compromis humain / IA)

Chaque document contient **les deux formes** :

| Forme | Pour qui | Où |
| --- | --- | --- |
| Diagramme **Mermaid** (`erDiagram`) | Humains — rendu visuel automatique sur GitHub et la plupart des éditeurs | Section « Vue d'ensemble » de chaque document |
| **Tableaux structurés** (entités, attributs, cardinalités, clés) | IA et humains — parsage direct, diff facile | Sections « Dictionnaire » de chaque document |

Un agent IA doit se fier aux tableaux ; un humain peut lire directement le diagramme.

## Niveau → niveau

| Document | Contenu | Granularité |
| --- | --- | --- |
| `MCD.md` | Entités, associations, cardinalités, règles de gestion | Métier, indépendant de la technique |
| `MLD.md` | Relations, clés primaires (PK), clés étrangères (FK), contraintes d'unicité | Logique, indépendant du SGBD |
| `MPD.md` | DDL SQL (SQLite MVP, notes PostgreSQL), mapping modèle Prisma, index | Physique, dépendant du SGBD |
