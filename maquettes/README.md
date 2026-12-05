# Maquettes des écrans — thème Iceberg

Maquettes HTML statiques des écrans de l'application comptable TPE/PME, conformes aux spécifications fonctionnelles détaillées (thème Iceberg, §3) et couvrant les modules §6.1 à §6.10.

## Contenu

- `assets/iceberg.css` — design system Iceberg (tokens, composants)
- `index.html` — galerie des maquettes
- `01` à `12` — un écran par module fonctionnel

## Écrans

| Écran | Module couvert |
| --- | --- |
| `01-tableau-de-bord.html` | Tableaux de bord (TRV-05) |
| `02-affectation-bancaire.html` | Affectation bancaire + assistant IA (AFF-01…07) |
| `03-saisie-od.html` | Opérations diverses (OD-01…04) |
| `04-etats-comptables.html` | Socle comptable, états, piste d'audit (SOC-01…07) |
| `05-cloture-exercice.html` | Clôture guidée (HIS-01…06) |
| `06-historique-exercices.html` | Comparatif N / N-1 / N-2 |
| `07-connexion-bancaire.html` | Banque PSD2 + justificatifs (BAN-01…09) |
| `08-facturation-electronique.html` | Facturation électronique (FE-01…06) |
| `09-tva.html` | TVA activable / désactivable (TVA-01…06) |
| `10-edi-fiscal.html` | EDI fiscal annuel (EDI-01…09) |
| `11-configuration.html` | Configuration : clés API + paramètres société (CFG-01…07) |
| `12-facturation-clients.html` | Facturation clients (TRV-01) |
| `13-accessibilite.html` | Déclaration d'accessibilité RGAA v4.1.2 + plan du site (ACC-01…08) |

## Accessibilité (RGAA v4.1.2, niveau AA)

Le design system `assets/iceberg.css` applique les critères du référentiel : contrastes WCAG mesurés (texte ≥ 4,5:1, composants d'interface ≥ 3:1), focus clavier toujours visible, liens du contenu soulignés, information jamais véhiculée par la seule couleur (badges « Débit »/« Crédit » explicites). Les pages intègrent un skip link, un fil d'Ariane, des en-têtes de tableaux scopés (`th scope="col"`), des étiquettes de formulaires associées (`label for`, `fieldset/legend`, `autocomplete`), et le panneau de l'assistant IA est restitué aux technologies d'assistance (`role="complementary"`, `role="status"`). La mise en page reste utilisable à 200 % de zoom. Voir `13-accessibilite.html` pour la déclaration d'accessibilité complète.

## Ouverture

Ouvrir `index.html` dans un navigateur. Aucune dépendance externe : la feuille de style est locale.
