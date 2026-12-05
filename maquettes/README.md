# Maquettes des écrans — thème Iceberg

Maquettes HTML statiques des écrans de l'application comptable TPE/PME, conformes aux spécifications fonctionnelles détaillées (thème Iceberg, §3) et couvrant les modules §6.1 à §6.10.

## Contenu

- `assets/iceberg.css` — design system Iceberg (tokens, composants, puce IA, zone de dépôt)
- `index.html` — galerie des maquettes
- `01` à `13` — un écran par module fonctionnel

## Écrans

| Écran | Module couvert |
| --- | --- |
| `01-tableau-de-bord.html` | Tableaux de bord (TRV-05) |
| `02-affectation-bancaire.html` | Affectation bancaire + **puce IA à la demande**, latitude de correction, pièce jointe, **rapprochement multi-lignes** : sélection même crédit/fournisseur, « Suggérer l'affectation » depuis un document déposé, validation groupée (AFF-01…11, UC-RAP-01/02) |
| `03-saisie-od.html` | Opérations diverses + puce IA (OD-01…05) |
| `04-etats-comptables.html` | Socle comptable, états, piste d'audit (SOC-01…07) |
| `05-cloture-exercice.html` | Clôture guidée (HIS-01…06) |
| `06-historique-exercices.html` | Historique N / N-1 / N-2 |
| `07-connexion-bancaire.html` | **Synchro du compte sélectionné**, fallback CSV annualisé, encart glisser-déposer (BAN-01…12) |
| `08-facturation-electronique.html` | Facturation électronique (FE-01…06) |
| `09-tva.html` | TVA activable / désactivable (TVA-01…06) |
| `10-edi-fiscal.html` | EDI fiscal annuel (EDI-01…09) |
| `11-configuration.html` | Clés API + **type de société (société numérique / SCI)** + normes applicables (CFG-01…09) |
| `12-facturation-clients.html` | Facturation clients (TRV-01) |
| `13-comparaison-exercices.html` | **Comparaison d'exercices** : année en cours par défaut vs un ou N exercices passés (HIS-02) |

## Conventions transverses

- **Puce IA** : l'assistant IA n'est jamais déclenché automatiquement ; il est appelé via la puce « IA » sur chaque écran de saisie pour pré-remplir. L'utilisateur peut corriger, modifier, créer chaque écriture et déposer une pièce jointe quand elle n'est pas présente.
- **Synchronisation bancaire** : écran dédié permettant de sélectionner le compte à synchroniser, avec à défaut le chargement d'exports comptables annualisés en CSV et un encart de glisser-déposer de documents.
- **Rapprochement multi-lignes** (UC-RAP-01/02) : sur l'écran d'affectation bancaire, puces IA « lignes du même crédit / même fournisseur », encart glisser-déposer du document de référence (tableau d'amortissement, échéancier), bouton « Suggérer l'affectation » et validation groupée en un seul acte.

## Ouverture

Ouvrir `index.html` dans un navigateur. Aucune dépendance externe : la feuille de style est locale.
