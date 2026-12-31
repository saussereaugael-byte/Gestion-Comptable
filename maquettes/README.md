# Maquettes des écrans — thème Iceberg

Maquettes HTML statiques des écrans de l'application comptable TPE/PME, conformes aux spécifications fonctionnelles détaillées (thème Iceberg, §3) et couvrant les modules §6.1 à §6.10.

## Contenu

- `assets/iceberg.css` — design system de base **Hiver « Iceberg »** (tokens, composants, puce IA, zone de dépôt)
- `assets/theme-printemps.css`, `theme-ete.css`, `theme-automne.css` — surcouches des 3 autres saisons (variables uniquement)
- `assets/theme-saison.js` — applique le visuel de la saison courante selon la date du jour + **switch de thème en haut à droite de chaque page** (choix persisté, « Auto » par défaut)
- `index.html` — galerie des maquettes
- `01` à `18` — un écran par module fonctionnel

## Visuels saisonniers (4 thèmes, tous conformes RGAA AA)

| Visuel | Période | Fichier |
| --- | --- | --- |
| Hiver — Iceberg | 21/12 → 20/03 | `iceberg.css` (base) |
| Printemps | 20/03 → 21/06 | `theme-printemps.css` |
| Été | 21/06 → 23/09 | `theme-ete.css` |
| Automne | 23/09 → 21/12 | `theme-automne.css` |

Contrastes WCAG mesurés ≥ 4,5:1 (texte) / ≥ 3:1 (composants) pour les 4 palettes — voir `14-accessibilite.html`.

## Écrans

| Écran | Module couvert |
| --- | --- |
| `01-tableau-de-bord.html` | Tableaux de bord (TRV-05) : cartes KPI + bouton **« ↻ Rafraîchir »** et **3 graphiques SVG natifs** — courbe mensuelle du solde cumulé 512, donut des charges par poste, barres CA/charges/résultat N vs N-1 (TRV-05, livré 12/2026) + **compteurs « écritures non justifiées » et « pièces en attente de transmission »** (JUS-30/32, SFD §6.14) |
| `02-affectation-bancaire.html` | Affectation bancaire + **puce IA à la demande**, latitude de correction, pièce jointe, **rapprochement multi-lignes** : bouton unique « IA — Même fournisseur, créancier ou client », encart « Justificatif(s) » en dépôt multiple (un ou N PDF/images lus par l'IA), « Suggérer l'affectation », validation groupée (AFF-01…12, UC-RAP-01/02) — **UC-RAP-01 : ventilation propre à chaque échéance mensuelle** (12 mois = 12 ventilations 164/6611 distinctes, lues par l'IA dans le tableau d'amortissement) + **colonne « Justification » (badge Justifiée / Non justifiée / Exonérée — JUS-10/12) et filtre « Non justifiées » (JUS-13)** |
| `03-saisie-od.html` | Opérations diverses + puce IA (OD-01…05) + **badge « Exonérée »** sur l'indicateur de justification (journal OD non soumis à l'obligation de justificatif — JUS-02) |
| `04-etats-comptables.html` | Socle comptable, états, piste d'audit (SOC-01…07) + **colonne « Justification » dans la piste d'audit** (JUS-12) |
| `05-cloture-exercice.html` | Clôture guidée (HIS-01…06) |
| `06-historique-exercices.html` | Historique N / N-1 / N-2 |
| `07-connexion-bancaire.html` | **Synchro du compte sélectionné**, fallback CSV annualisé, encart glisser-déposer (BAN-01…12) + **colonne « Justification » dans le rapprochement à 3 temps** (JUS-15 : flux + pièce + écriture → Justifiée) |
| `08-facturation-electronique.html` | Facturation électronique (FE-01…06) |
| `09-tva.html` | TVA activable / désactivable (TVA-01…06) |
| `10-edi-fiscal.html` | EDI fiscal annuel (EDI-01…09) |
| `11-configuration.html` | **Clés API et identifiants des services externes uniquement** (CFG-01…06) — depuis la v1.11 (SFD), les informations société/organisation, le type de société, les normes comptables et les droits & rôles ne figurent plus ici mais dans `15-organisation.html` |
| `12-facturation-clients.html` | Facturation clients (TRV-01) |
| `13-comparaison-exercices.html` | **Comparaison d'exercices** : structure conforme au compte de résultats annuel (liasse 2052), 5 exercices 2026→2022, SIG inclus (HIS-02) |
| `14-accessibilite.html` | Déclaration d'accessibilité RGAA v4.1.2 + plan du site (ACC-01…08) |
| `15-organisation.html` | Page **Organisation** (SFD §6.12 v1.10, ORG-01…06) — **seule page** (depuis la v1.11) portant les informations société + récupération auto SIRET/SIREN + utilisateur actif (ORG-01/02), **lecture seule** du guide de comptabilité interne (ORG-03), normes comptables applicables (ORG-04, ex-CFG-09) et tableau des **droits & rôles** avec édition des rôles par le dirigeant (rôle CLÔTURE) (ORG-05) |
| `16-compte-de-resultats-export.html` | Export PDF « Compte de résultats » — comparatif N/N-1, formalisme maquette de restitution |
| `17-etats-bilan-complet.html` | **Volet Bilan détaillé** (niveau compte, comme le CR) + exports **Bilan (PDF/CSV)** et **« Bilan + Résultat »** (un seul PDF multi-sections, défaut année page + N-1, `annees=` pour plusieurs bilans), PDF rendus dans le **visuel saisonnier actif** de l'utilisateur |
| `18-connexion-bancaire-integrateur.html` | **Intégrateur bancaire universel multi-établissements** (SFD §6.5 v1.22, BAN-19…22) : choix du mode de connexion (intégrateur universel / connecteurs natifs Qonto-Shine / mode dégradé universel), **catalogue des banques PSD2** avec recherche, session de consentement SCA et **URL de retour HTTPS publique** (tunnel, DEP-02), comptes connectés via l'intégrateur |

## Accessibilité (RGAA v4.1.2, niveau AA)

Le design system `assets/iceberg.css` applique les critères du référentiel : contrastes WCAG mesurés (texte ≥ 4,5:1, composants d'interface ≥ 3:1), focus clavier toujours visible, liens du contenu soulignés, information jamais véhiculée par la seule couleur. Les pages intègrent un skip link, un fil d'Ariane, des en-têtes de tableaux scopés (`th scope="col"`), des étiquettes de formulaires associées (`label for`, `autocomplete`), et les puces IA sont de vrais boutons actionnables au clavier avec libellé explicite. La mise en page reste utilisable à 200 % de zoom. Voir `14-accessibilite.html` pour la déclaration d'accessibilité complète.

## Conventions transverses

- **Puce IA** : l'assistant IA n'est jamais déclenché automatiquement ; il est appelé via la puce « IA » sur chaque écran de saisie pour pré-remplir. L'utilisateur peut corriger, modifier, créer chaque écriture et déposer une pièce jointe quand elle n'est pas présente.
- **Synchronisation bancaire** : écran dédié permettant de sélectionner le compte à synchroniser, avec à défaut le chargement d'exports comptables annualisés en CSV et un encart de glisser-déposer de documents.
- **Rapprochement multi-lignes** (UC-RAP-01/02) : sur l'écran d'affectation bancaire, puces IA « lignes du même crédit / même fournisseur », encart glisser-déposer du document de référence (tableau d'amortissement, échéancier), bouton « Suggérer l'affectation » et validation groupée en un seul acte.
- **Contraste épinglé** : les boutons d'action de la page OD (maquette `03-saisie-od.html`) utilisent des couleurs fixées (fond `#14648A`, texte `#FFFFFF`) indépendants du thème saisonnier, pour garantir la lisibilité (livré 12/2026).

## Ouverture

Ouvrir `index.html` dans un navigateur. Aucune dépendance externe : la feuille de style est locale.
