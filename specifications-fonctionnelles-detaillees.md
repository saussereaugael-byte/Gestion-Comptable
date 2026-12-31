# Spécifications Fonctionnelles Détaillées — Application Comptable TPE/PME

| | |
|---|---|
| **Projet** | Application comptable SaaS pour TPE/PME françaises (vision expert-comptable) |
| **Version du document** | **1.23** (12/2026 : §6.9 — **EDI-10…13 : fichier de balance après inventaire pour télédéclaration manuelle** sur le portail de l'administration fiscale (service en ligne de la liasse fiscale, ex-TELEDEC) : export TXT/CSV depuis l'exercice clôturé, préremplissage des tableaux comptables de la liasse par le portail, dépôt manuel sur l'espace dédié, contrôles avant export ; §5 et CDC §2.8 / user story 15 alignés) ; **1.22** (12/2026 : §6.5/§6.8/§6.15/§7/§8/§9 — **intégrateur bancaire universel multi-établissements** (BAN-19…22 : connexion de n'importe quel compte via un intégrateur provider-agnostic type EnableBanking, catalogue PSD2 FR/EU, consentement SCA standardisé, couche d'adaptation isolée, connecteurs natifs Qonto/Shine conservés, mode dégradé universel) et **mode de déploiement local mono-utilisateur avec exposition par tunnel HTTPS** (DEP-01…05 : SQLite local, 2FA TOTP obligatoire en mode exposé, sauvegardes chiffrées) ; CDC aligné §1.2/§1.5/§2.5/§3/§4/§5/§6) ; **1.21** (12/2026 : §6.4 + tableau de bord — (1) HIS-10 corrigé : le **RAN de clôture manuelle d'année est conservé** (solde d'ouverture au 01/01/N+1, utile en vue filtrée et au graphe de trésorerie) mais **exclu du cumulé** de l'exercice support (marqueur « clôture manuelle de l'année » exclu de la balance sans filtre, classes 1-5) — l'actif/passif n'est plus doublé au bilan de l'exercice en cours ; (2) tableau de bord « Trésorerie mensuelle » : la courbe démarre du **solde reporté de l'année N-1** (dernier solde du 512 avant le 01/01/N) et non de 0, et la ligne est **lissée** (Catmull-Rom → Bézier) ; maquette 01 ; tests `tests/cloture-annee.test.ts` (RAN présent + cumulé non doublé + filtre 2023) + `dashboard.component.spec.ts` (3 tests)) ; **1.20** (12/2026 : §6.4 — **HIS-12 : états d'un exercice/année clôturé(e) conservés valorisés** — (1) **snapshot de clôture** `Exercice.etatCloture` (JSON par année clôturée : soldes 6/7 hors soldation) figé à la clôture d'exercice et à la clôture manuelle d'année (HIS-10) ; (2) **horsCloture systématique** : `compteDeResultat`/`sig` lisent le snapshot quand il existe, sinon excluent les écritures de soldation (« Clôture de l'exercice » et « Clôture de l'année ») quand l'exercice est verrouillé ou filtré sur une année clôturée — le CR/SIG d'un exercice clôturé reste donc détaillé et valorisé (page États, comparaison HIS-02, exports CSV/PDF) ; **le bilan n'est pas impacté** : il conserve l'écriture de soldation (120 au passif) ; 5 tests `tests/etat-cloture.test.ts`) ; **1.19** (12/2026 : §6.4 — correctifs exports États — (1) HIS-05/HIS-02 : le comparatif N/N-1 de l'export PDF Compte de résultats restitue en colonne « Balance N-1 » les écritures de l'année N-1 (y compris quand elles sont rattachées au même exercice que N — ex. toutes les écritures 2022…2026 sur l'exercice 2026) ; (2) les libellés de comptes longs (ex. 6511) sont repliés sur 2 lignes dans le PDF au lieu de chevaucher la colonne « % » ; maquette 16) ; **1.18** (12/2026 : §6.4 — **HIS-11 : barème de l'IS paramétrable par année d'application** (paramètre légal national, sans dépendance à la société) : table `TrancheIS` (anneeApplication, ordre, seuilCaHtMax, taux, plafondBenefice — MCD/MLD/MPD màj), service `parametres-legaux.service.ts` (`calculIS`, `tranchesISPourAnnee`, `definirTranchesIS`, barème légal par défaut 15 % jusqu'à 42 500 € si CA HT < 10 695 000 € puis 25 %), routes `GET /api/v1/bareme-is?annee=` et `PUT /api/v1/bareme-is` (rôle ADMINISTRATEUR, audit `MODIFICATION_BAREME_IS`), la clôture (exercice et rattrapage d'année) calcule l'IS avec les tranches de l'année concernée ; front : section « Barème IS » sur la page Configuration (réservée ADMINISTRATEUR, maquette 11 màj) ; 10 tests `tests/bareme-is.test.ts`) ; **1.17** (12/2026 : §6.4 — **HIS-10 : clôture manuelle (rattrapage) d'une année passée** depuis la page États avec le filtre sur l'année visée : bouton « Clôturer l'année N (rattrapage manuel) », `POST /api/v1/exercices/{id}/cloturer-annee` — IS 25 %, soldation 6/7→120 au 31/12/N, report à nouveau des classes 1-5→119 au 01/01/N+1, **sans nouvel exercice ni verrouillage**, idempotent (409 si déjà clôturée) ; filtre sur l'année en cours = clôture complète inchangée (ouverture N+1) ; garde-fou serveur : dateCloture doit appartenir à l'année de l'exercice clôturé (422) ; maquette 05) ; **1.16** (12/2026 : §6.12 ORG-03 — **chargement manuel du guide de comptabilité interne** par fichier (HTML/PDF textuel/TXT, rôle CLÔTURE) : `POST /api/v1/organisation/guide`, extraction du texte, stockage `societe.guideInterne`, tracé `CHARGEMENT_GUIDE_INTERNE` ; le volet reste en lecture seule ; maquette 15 màj ; 5 tests dans `tests/organisation.test.ts`) ; **1.15** (12/2026 : §6.4 — **volet Bilan détaillé** (HIS-08 : niveau compte, même détail que le compte de résultat, drill-down Écritures avec filtre année conservé) + **exports Bilan et « Bilan + Résultat »** (HIS-09 : `GET /api/v1/exports/bilan` et `GET /api/v1/exports/bilan-complet`, formats PDF/CSV, multi-années par défaut année de la page + N-1 via `annees=`, **tous les PDF de la page États rendus dans le visuel saisonnier actif de l'utilisateur** via `theme=` — hiver/printemps/été/automne, palettes des maquettes) ; maquette `17-etats-bilan-complet.html`) ; **1.14** (12/2026 : JUS-36 **justification en masse** — bouton « Justifier la sélection (N) » sur l'écran Écritures : dépôt d'une PJ (justificatif commun) puis `POST /api/v1/ecritures/justifier-selection` qui la rattache à toutes les écritures sélectionnées → `JUSTIFIEE`, tracé `JUSTIFICATION_SELECTION` ; livré front + API + tests) ; **1.13** (12/2026 : **livraisons backlog §9 STD** — §6.14 JUS livrée (RG9 + JUS-16/17/26/27/28, lots, compteurs, contrôles JUS-33/35, routes justificatifs) ; §6.12/§6.13 livrées (Organisation + habilitations AUT-01…06, `Utilisateur.statut`) ; TRV-05 avancé livré (aging 411/401 + alertes + compteurs JUS-32) ; écarts DOC-06 (multi-versions PCG, fallback) et DOC-07 (clé IA bloquante) corrigés, BAN-05 OCR images vérifié livré ; front : écrans 13/15/16 + badges JUS + case JUS-27 + cloche admin + Configuration dédoublonnée) ; **1.12** (12/2026 : §6.14 complétée à partir du CDC §2.12 — JUS-16 **lien bidirectionnel pièce ↔ écritures** (vue depuis la pièce : `GET /api/v1/pieces/{id}/ecritures`) et **classement des pièces par exercice et ordre chronologique**, JUS-17 **pièce rattachable volontairement sur une écriture exonérée** (OD / versement associé 455) sans changer l'état `EXONEREE` ; DOC-11 levé) ; **1.11** (12/2026 : §6.14 — exonération du justificatif pour les **versements d'associés** créditant le **compte courant d'associé (455)** : détection automatique JUS-26 + dérogation manuelle par écriture JUS-27 (attribut `exonerationJustificatif`) + badge JUS-28 ; impacts MCD/MLD/MPD mis à jour (§6.14.5) ; **dédoublonnage** : la page Configuration (§6.8) ne conserve plus que les clés API et identifiants des services externes — les paramètres société (ex-CFG-07/08), les normes comptables (ex-CFG-09) et les droits & rôles sont exclusivement dans la page **Organisation** (§6.12, ORG-01/04/05) ; maquettes `11-configuration.html` simplifiée et `02-affectation-bancaire.html` mise à jour) ; **1.10** (12/2026 : §6.12 dédoublonnée — famille d'ID unique ORG-01…06, ex-STE-01…05 supprimés et regroupés (voir note de §6.12), dénomination « Organisation » retenue) ; 1.9 (12/2026 : ajout §6.14 « Justification des écritures — indicateur justifiée / non justifiée » JUS-01…25 + sélecteur de justificatif commun existant JUS-24/25 ; **renumérotation** : l'ex-§6.14 « page Organisation » (v1.6) est fusionnée en §6.12 depuis la v1.7 — la §6.14 désigne désormais la justification des écritures, la note de §6.12 précise ce point) ; 1.8 (12/2026 : OD-09 panneau « écriture à extourner » dans le formulaire OD quand une écriture est sélectionnée en amont (query param `source` transmis par le bouton « Nouvelle écriture » de l'écran Écritures, SOC-10) ; AFF-17 filtre année de l'écran Affectation alimenté par les **années des flux bancaires** elles-mêmes (`anneesFlux` renvoyé par `GET /api/v1/flux`), et non plus seulement par les années des écritures comptables — un flux non affecté n'a pas encore d'écriture) ; 1.7 (12/2026 : fusion §6.12 + ex-§6.14 — page unique « Organisation » regroupant l'ex-écran Société (STE-01…05) et ORG-01…06 ; titre de l'écran : **Organisation**, maquette `maquettes/15-organisation.html`) ; 1.6 (12/2026 : ex-§6.14 page Organisation ORG-01…06 — infos société + lecture du guide interne + normes comptables + droits & rôles éditables par le dirigeant pour les utilisateurs de sa société) ; 1.5 (12/2026 : §6.12 écran Société — récupération automatique des informations sur saisie SIRET/SIREN, affichage de l'utilisateur actif ; §6.13 volet authentification/habilitations P4 — auto-enregistrement avec validation administrateur par cloche, mot de passe oublié par email) ; 1.4 (12/2026 : AFF-14/OD-07 sélecteur compte — saisie du n° exact (ex. 616) présélectionne le compte sans clic, Entrée valide) ; 1.3 (12/2026 : OD-07 sélecteur compte pop-up dans formulaire OD, OD-08 profils de régularisation prédéfinis) |
| **Références** | Cahier des charges du dépôt projet ; Plan Comptable Général français (règlement ANC n° 2014-03 modifié, réforme applicable aux exercices ouverts depuis le 01/01/2025) ; Guide de comptabilité interne type (document paramétrable par société) |
| **Thème de design** | **Iceberg** (voir §3) |

> **Règles de rédaction** : ce document est volontairement générique. Il ne contient aucune adresse locale, aucune donnée personnelle, aucune clé d'API. Toutes les informations sensibles (clés, identifiants, connexions) sont saisies par l'utilisateur dans l'espace **Configuration** de l'application (§6.8).

---

## 1. Contexte et objectifs

### 1.1 Objet

Développer une application comptable SaaS destinée aux TPE/PME françaises, conçue selon une **vision expert-comptable** : l'utilisateur maîtrise la technique comptable (affectation des comptes, opérations diverses, états financiers) et pilote la conformité fiscale de bout en bout.

### 1.2 Utilisateurs cibles

- **Utilisateur unique en déploiement local** (premier usage) : application hébergée sur son propre serveur local avec base de données locale, exposée sur le web via un tunnel HTTPS sécurisé (§6.15).
- **Utilisateur principal** : dirigeant ou comptable interne de TPE/PME ayant des compétences comptables.
- **Utilisateur secondaire** : expert-comptable externe collaborant sur les dossiers.
- **Administrateur** : valide ou refuse les demandes d'habilitation des nouveaux utilisateurs (§6.13).
- **Autres profils** : collaborateurs avec droits restreints (saisie seule, ou lecture seule).

### 1.3 Périmètre général

Tenue comptable complète selon le PCG, connexions bancaires avec récupération automatique des justificatifs, facturation électronique via la plateforme publique, télétransmission EDI des formulaires fiscaux annuels, gestion TVA activable/désactivable par société, et **guidage intelligent de la saisie** fondé sur un guide de comptabilité interne propre à chaque société.

---

## 2. Référentiels métier

### 2.1 Plan comptable

- Plan comptable PCG français intégré et **modifiable** par société (comptes auxiliaires clients/fournisseurs, comptes personnalisés au-delà de 5 chiffres rattachés à un préfixe existant du plan).
- La version du plan utilisée dépend de la **date d'ouverture de l'exercice** (ex. : plan en vigueur pour un exercice ouvert en 2026 ; plan 2025 pour un exercice ouvert en 2025 ; plans antérieurs pour les exercices ouverts avant le 01/01/2025).
- Toute imputation proposée ou saisie est **validée contre le plan de l'exercice concerné** ; un code inconnu est signalé avec ses comptes voisins.

### 2.2 Guide de comptabilité interne (référentiel de guidage)

Chaque société peut charger ou paramétrer un **guide de comptabilité interne** (document structuré décrivant les écritures types de l'entité : achats, ventes, dividendes de participations, frais bancaires, assurances, honoraires, abonnements logiciels, seuils d'immobilisation, règles de TVA, clôture, points fiscaux propres au statut — ex. société à l'IS détenant des titres de sociétés civiles immobilières).

Ce guide sert de **base de connaissances** au module d'aide à la saisie (§6.2) : lors de la saisie d'une écriture, l'assistant analyse le libellé et l'opération et propose une imputation conforme au guide interne de la société, en citant la règle du guide correspondante. Le guide reste un document de travail interne ; l'application affiche systématiquement un avertissement indiquant que les taux et formulaires fiscaux doivent être vérifiés chaque année auprès des sources officielles.

### 2.3 Normes comptables françaises applicables et type de société

- L'application se conforme aux **normes comptables françaises** : PCG (règlement ANC n° 2014-03 modifié), piste d'audit et export FEC (art. L.47 A LPF ; référentiels NF Z 42-020 / NF 20306), conservation 10 ans (art. L.123-22 C. com.), facturation électronique (art. 289 CGI, réforme 2026-2027), TVA (CGI, dont art. 293 B pour la franchise en base).
- Paramètre **type de société** sélectionnable dans la page **Organisation** (§6.12, ORG-01 ; la page Configuration ne contient plus ce paramètre depuis la v1.11) :
  - **Société numérique** (commerciale / prestations de services) : liasse fiscale 2050-2059 (réel normal IS) ou 2033 (simplifié), déclaration de résultats 2065 (IS) ou 2035/2042 (IR), TVA CA3/CA12, compte de résultat par nature (classes 6/7) avec SIG.
  - **SCI** : à l'IS, liasse **2072** (+ 2050-SD) ; à l'IR (transparence), déclaration **2044** des revenus fonciers ; TVA selon le type de location (nue : non assujettie ; meublée : assujettie, CA3/CA12) ; comptes spécifiques 26/27 (titres de SCI), 61/70 (loyers), inventaire des biens détenus.
- Le type de société paramétré (page Organisation, §6.12 ORG-01) pilote les formulaires EDI proposés, les états et les contrôles de cohérence (normes affichées en ORG-04).

---

## 3. Thème de design « Iceberg »

### 3.1 Principes directeurs

- Esthétique **froide et cristalline** : tons bleu glacier, blanc neige, transparences légères évoquant la glace et l'eau calme.
- Interface épurée, cartes aux coins légèrement arrondis, ombres portées très discrètes, grands espaces blancs.
- Hiérarchie visuelle nette : titres sombres (bleu ardoise profond), accents turquoise/glacier pour les actions principales.

### 3.2 Palette (tokens de design)

| Token | Rôle | Valeur indicative |
|---|---|---|
| `--ice-bg` | Fond général | `#F1F7FA` (bleu-gris très pâle) |
| `--ice-surface` | Cartes, panneaux | `#FFFFFF` |
| `--ice-ink` | Texte principal | `#12314E` (bleu ardoise profond) |
| `--ice-muted` | Texte secondaire | `#4F6E85` |
| `--ice-accent` | Actions principales, liens | `#1E88B0` (bleu glacier) |
| `--ice-accent-2` | Second accent (validation) | `#0F766E` (turquoise) |
| `--ice-line` | Bordures | `#D6E6EE` |
| `--ice-warn-bg` / `--ice-warn` | Alertes | `#FEF2F2` / `#DC2626` |
| `--ice-note-bg` | Encadrés d'information | `#EAF4FB` |

### 3.3 Composants

- **Barre latérale de navigation** fixe, fond blanc, icônes fines, onglet actif souligné d'un liseré bleu glacier.
- **Cartes** : fond blanc, bordure `1px solid var(--ice-line)`, ombre `0 1px 2px rgba(18,49,78,.06)`.
- **Badges de débit/crédit** : pastilles arrondies, fond ambré pour le débit, fond vert d'eau pour le crédit ; les codes comptables s'affichent en police monospace dans une puce bleu pâle.
- **Encadrés** : avertissement à liseré rouge, note à liseré bleu glacier (comme dans les guides internes).
- **Typographie** : police sans-serif système (Segoe UI / Helvetica Neue / Arial), corps 10 pt, titres hiérarchisés.
- **États vides et assistants** : illustrations minimalistes aux mêmes teintes froides ; l'assistant de saisie (IA) est présenté comme un panneau latéral translucide.

### 3.4 Accessibilité des contrastes (RGAA 4.1.2 / WCAG 2.1)

- Texte normal : rapport de contraste **≥ 4,5:1** ; texte large et composants d'interface : **≥ 3:1** (critères RGAA 3.1 à 3.3).
- Palette mesurée : `--ice-ink` #12314E sur blanc = 12,6:1 ; `--ice-muted` #4F6E85 sur blanc = 5,4:1 ; texte/liens accent `--ice-accent-ink` #14648A = 6,5:1 ; bouton primaire blanc sur #14648A = 6,5:1 ; badges erreur #B91C1C sur #FEF2F2 = 5,9:1 ; succès #0F766E sur blanc = 5,5:1.
- L'information n'est **jamais véhiculée par la seule couleur** (RGAA 10.9) : badges « Débit »/« Crédit » avec libellé explicite, liens du contenu soulignés.
- Focus clavier toujours visible (anneau 3 px, RGAA 10.7) ; zoom 200 % sans perte de contenu (RGAA 10.4/10.11).

### 3.5 Visuels saisonniers (4 thèmes)

En complément du visuel **Hiver « Iceberg »** (§3.2), l'application propose trois autres visuels : **Printemps**, **Été**, **Automne**. **Selon la date du jour, le visuel de la saison courante s'applique automatiquement** (Hiver : 21/12 → 20/03 ; Printemps : 20/03 → 21/06 ; Été : 21/06 → 23/09 ; Automne : 23/09 → 21/12), via une surcouche de variables CSS (`theme-printemps.css`, `theme-ete.css`, `theme-automne.css` sur la base `iceberg.css` + `theme-saison.js`) ; un sélecteur manuel permet de forcer un visuel.

| Visuel | Période | Palette | Contrastes mesurés (WCAG 2.1) |
| --- | --- | --- | --- |
| Hiver — Iceberg | 21/12 → 20/03 | bleu glacier / ardoise | ink 12,3:1, muted 5,0:1, accent 6,0:1 — AA |
| Printemps | 20/03 → 21/06 | vert prairie | ink 11,7:1, muted 5,6:1, accent 6,0:1 — AA |
| Été | 21/06 → 23/09 | sable / doré | ink 12,4:1, muted 6,1:1, accent 5,0:1 — AA |
| Automne | 23/09 → 21/12 | roux / citrouille | ink 13,0:1, muted 5,5:1, accent 6,7:1 — AA |

**Les 4 visuels sont conformes à la déclaration d'accessibilité** (RGAA v4.1.2 AA) : chaque palette a des contrastes texte ≥ 4,5:1 et composants ≥ 3:1 mesurés, et la bascule de thème ne change que les couleurs (structure, focus, lecteurs d'écran inchangés).

**Switch de thème (TH-01)** : un sélecteur (« switch ») est présent **en haut à droite de chaque page** ; il propose « Auto (saison du jour) » (défaut), Hiver, Printemps, Été, Automne. Le choix de l'utilisateur est **persisté** (stockage local) et appliqué à toutes les pages ; en « Auto », le visuel suit la date du jour. Le sélecteur est un champ natif étiqueté (accessible clavier et lecteurs d'écran).

---

## 4. Architecture fonctionnelle (vue d'ensemble)

```text
├── 6.1  Socle comptable (PCG, journaux, états, piste d'audit, rôles)
├── 6.2  Affectation des écritures bancaires + aide à la saisie (IA + guide interne)
├── 6.3  Opérations diverses (OD)
├── 6.4  Historique et clôture des exercices
├── 6.5  Connexion bancaire et justificatifs
├── 6.6  Facturation électronique (plateforme publique)
├── 6.7  TVA activable / désactivable + déclarations
├── 6.8  Configuration (clés API et identifiants des services externes uniquement — infos société, normes et droits & rôles : voir §6.12 Organisation)
├── 6.9  Télétransmission EDI des formulaires fiscaux annuels
├── 6.10 Modules transverses (facturation clients, multi-sociétés, tableaux de bord)
├── 6.11 Accessibilité numérique (RGAA 4.1.2) et déclaration d'accessibilité
├── 6.12 Page « Organisation » (ORG-01…06 : infos société, guide interne, normes, droits & rôles éditables par le dirigeant — titre écran : Organisation)
├── 6.13 Authentification et habilitations (P4 : auto-enregistrement, validation admin, mot de passe oublié)
├── 6.14 Justification des écritures — indicateur « justifiée / non justifiée » (P1)
└── 6.15 Mode de déploiement local + exposition tunnel HTTPS (DEP-01…05)
```

---

## 5. Parcours utilisateur de référence

1. **Onboarding** : création de la société (dénomination, SIREN, forme juridique, régime fiscal — IS ou IR, régime de TVA), choix de l'exercice, import ou paramétrage du plan de comptes et du guide de comptabilité interne.
2. **Connexion bancaire** : liaison du compte professionnel via un **intégrateur bancaire universel multi-établissements** (type EnableBanking, open banking PSD2 — catalogue des banques, consentement SCA standardisé) ou via les connecteurs natifs Qonto/Shine ; les clés et consentements sont gérés dans Configuration.
3. **Saisie quotidienne** : les flux bancaires importés sont proposés à l'affectation ; l'assistant IA suggère compte, auxiliaire et ventilation TVA conformément au guide interne ; l'utilisateur valide en quelques secondes, avec rattachement automatique de la pièce justificative.
4. **OD** : modèles récurrents (abonnements, salaires, amortissements) générés périodiquement, modifiables avant validation.
5. **Clôture** : écritures d'inventaire guidées, constatation de l'IS, états financiers, verrouillage de l'exercice.
6. **Conformité** : factures électroniques émises/suivies, déclarations TVA, liasse fiscale annuelle télétransmise par EDI avec accusé de réception archivé — **ou, en mode manuel, dépôt sur le portail de l'administration fiscale d'un fichier de balance après inventaire exporté de l'application** (EDI-10…13, §6.9.1), qui préremplit les tableaux comptables de la liasse sans ressaisie.

---

## 6. Spécifications fonctionnelles détaillées par module

### 6.1 Socle comptable

| ID | Exigence fonctionnelle |
|---|---|
| SOC-01 | Plan comptable PCG modifiable par société, avec comptes auxiliaires clients (41x) et fournisseurs (40x). Validation de tout code saisi contre le plan de l'exercice. |
| SOC-02 | Journaux : banque, caisse, achats, ventes, opérations diverses (OD). Chaque écriture appartient à un journal, est multi-lignes, et doit être équilibrée (total débit = total crédit) avant validation. |
| SOC-03 | États comptables consultables et exportables : balance générale, balance auxiliaire, grand livre, livre-journal, brouillard. |
| SOC-04 | **Piste d'audit** : origine de chaque écriture tracée (saisie manuelle, règle automatique, flux bancaire, OD, EDI), horodatage, empreinte (hash) chaînée. |
| SOC-05 | Écriture validée **non modifiable** ; seule correction possible : OD inverse (traçabilité complète). |
| SOC-06 | Droits et rôles : **saisie** / **validation** / **clôture** ; un utilisateur « saisie » ne peut ni valider ni annuler (403). **Assoupli (décision produit 12/2026)** : l'auto-validation est autorisée — un utilisateur ayant le droit de validation peut valider sa propre écriture (tracé dans la piste d'audit). |
| SOC-07 | Affectation analytique éventuelle par ligne d'écriture. |
| SOC-08 | **Correction d'une écriture (livré 12/2026)** : écriture en **brouillard** modifiable directement (édition des lignes) ; écriture **validée** dévalidable pour repasser en brouillard, et annulable uniquement par **OD inverse** (traçabilité) ; **validation en masse** d'une sélection d'écritures (même fournisseur/client) en un seul acte. |
| SOC-09 | **Écran Écritures (livré 12/2026)** : colonne « compte affecté (hors banque) » avec **sens D/C** et montant, filtre par fournisseur/client (auxiliaire ou libellé), filtre par compte (préfixe), filtre par **année**, sélection multiple + validation en masse, mise à jour du statut **sans rechargement**, et **conservation des filtres** à l'ouverture/retour du formulaire d'édition (query params). |
| SOC-10 | **Bouton « + Nouvelle écriture » avec écriture(s) sélectionnée(s) (livré 12/2026)** : le bouton ouvre **toujours** une nouvelle écriture **vierge** (« en blanc ») ; si la sélection contient une ou plusieurs écritures, leurs id sont transmis au formulaire via le query param `source` (séparés par des virgules, triés) — une OD multi-lignes pouvant extourner plusieurs écritures en une seule fois (les filtres courants `aux`/`compte`/`annee` restent transmis). |

### 6.2 Affectation des écritures bancaires et aide à la saisie (Priorité 1)

| ID | Exigence fonctionnelle |
|---|---|
| AFF-01 | Vue « saisie expert » : liste des flux bancaires importés, affectation compte par compte, choix de l'auxiliaire tiers, ventilation TVA ligne à ligne. |
| AFF-02 | Règles d'affectation automatique (par libellé, montant, tiers, fréquence) avec **validation manuelle systématique** possible avant génération de l'écriture. |
| AFF-03 | **Puce IA à la demande** : l'IA ne pré-remplit **jamais automatiquement** ; elle est déclenchée par une puce « IA » sur chaque écran de saisie. Elle propose compte PCG, auxiliaire et ventilation TVA, **appuyée sur le guide de comptabilité interne de la société** (règle citée) et sur l'historique des affectations similaires. Aucune écriture n'est générée sans action de l'utilisateur. |
| AFF-04 | Zone brouillard / « en attente » avant validation ; filtres (date, montant, tiers, statut) ; lettrage bancaire. |
| AFF-05 | Saisie rapide : favoris de comptes, comptes fréquents, raccourcis clavier, contrepartie automatique sur le compte banque (512). |
| AFF-06 | Rattachement d'une pièce justificative directement sur la ligne bancaire (voir §6.5). |
| AFF-07 | Temps cible : affecter une écriture bancaire avec sa pièce rattachée en **moins de 30 secondes**. |
| AFF-08 | **Latitude utilisateur** : sur chaque écriture, l'utilisateur peut corriger, modifier ou créer l'affectation (compte, auxiliaire, ventilation TVA), et déposer une pièce jointe quand celle-ci n'est pas déjà présente. |
| AFF-09 | **Sélection multi-lignes par critère** via le bouton unique **« IA — Même fournisseur, créancier ou client »** : sélectionner en une fois toutes les écritures bancaires propres à un même client, créancier ou fournisseur (y compris un même crédit/prêt sur une année) ; à défaut, sélectionner une seule ligne puis utiliser le bouton **IA** pour afficher automatiquement toutes les lignes du même tiers. |
| AFF-10 | **Bouton « Suggérer l'affectation »** sur une sélection multi-lignes : l'IA analyse le document joint (tableau d'amortissement, échéancier, relevé annuel) et propose la ventilation par ligne (ex. remboursement du principal vs intérêts). L'utilisateur confirme ou modifie manuellement ; la validation applique l'affectation à **toutes les lignes sélectionnées en un seul acte**. |
| AFF-12 | **Ventilation propre à chaque échéance** : lors de la lecture d'un tableau d'amortissement (PDF ou image) par l'IA, chaque échéance mensuelle a sa propre ventilation (ex. compte 164 Emprunts pour le principal / 6611 pour les intérêts) — la part d'intérêts diminue progressivement tandis que la part de principal augmente. L'IA récupère **la ventilation de chaque mois** (12 mois pour une année) et propose, **pour chacune des lignes bancaires sélectionnées, sa ventilation distincte** (une ligne = un mois = une paire principal/intérêts propre). L'utilisateur peut modifier toute ventilation mois par mois avant validation ; aucune ventilation n'est appliquée en bloc uniforme. |
| AFF-11 | **Dépôt d'un ou plusieurs justificatifs** via l'encart « Justificatif(s) » (glisser-déposer multiple de PDF ou d'images) : tableau d'amortissement d'un prêt, échéancier de primes d'assurance, relevé annuel de mensualisation. La suggestion IA lit **un ou N documents déposés** pour proposer les affectations aux écritures idoines ; les pièces sont conservées avec les écritures (10 ans). **Taille maximale par fichier : 25 Mo** (au-delà : 413 `TROP_GROS`). |
| AFF-13 | **Affectation manuelle libre (livré 12/2026)** : éditeur de répartition ligne à ligne (compte, libellé, débit/crédit) ; la contrepartie banque **512 est ajoutée automatiquement** pour équilibrer ; sens indicatif (flux entrant = crédit produit/client, banque au débit ; flux sortant = débit charge, banque au crédit). |
| AFF-14 | **Sélecteur de compte en pop-up (livré 12/2026)** : recherche texte filtrable (n° ou libellé), navigation clavier **↑/↓**, **Entrée** pour choisir — si une seule occurrence, elle est sélectionnée directement ; **ergonomie clavier (12/2026)** : si la saisie correspond exactement au n° d'un compte (ex. « 616 »), ce compte est **présélectionné sans clic** dans la liste et **Entrée valide directement** la sélection. |
| AFF-15 | **Validation groupée (livré 12/2026)** : sélection de plusieurs flux rattachés au **même fournisseur/client** et affectation comptable appliquée à toute la sélection en un seul acte (`POST /flux/valider-selection`). |
| AFF-16 | **Correction d'affectation (livré 12/2026)** : bouton « Corriger » — écriture en brouillard : retour modifiable sans OD ; écriture validée : **OD inverse + annulation tracée** (`POST /flux/{id}/corriger`). |
| AFF-17 | **Filtres écran Affectation (livré 12/2026)** : statut, fournisseur/client (texte), **année** ; colonnes **Débit / Crédit** avec n° et libellé des comptes affectés. L'**IA reste hors du chemin critique** : aucun appel IA à la validation, puce « IA » à la demande avec repli mock (`ia: false`). **Correction 12/2026 (v1.8)** : la liste des années proposées est alimentée par les **années constatées dans les flux bancaires** (`anneesFlux`, renvoyé par `GET /api/v1/flux`), et non plus par les seules années des écritures comptables — un flux non encore affecté n'a généré aucune écriture, son année doit pourtant rester sélectionnable (ex. 2025 et 2026 présents tous deux). |

#### Cas d'usage de rapprochement multi-lignes

**UC-RAP-01 — Rapprochement des lignes bancaires d'une année relatives au remboursement d'un prêt**

- L'utilisateur dépose le **tableau d'amortissement** (ou le détail d'amortissement de l'année considérée) au format **PDF ou photo** via l'encart glisser-déposer (AFF-11).
- Il sélectionne **toutes les écritures relatives au crédit concerné sur l'année**, ou bien sélectionne **une seule ligne** et lance la **suggestion IA** pour afficher automatiquement toutes les lignes du même crédit (AFF-09).
- Une fois les lignes affichées et sélectionnées, il peut effectuer l'affectation **manuelle**, ou utiliser le bouton **« Suggérer l'affectation »** (AFF-10) : à partir du **PDF ou de la photo** déposé, l'IA lit le tableau d'amortissement, **extrait la ventilation de chaque échéance mensuelle** (AFF-12) et propose **pour chaque ligne bancaire sa ventilation propre** — par exemple pour une année : janvier 800,00 € de principal / 200,00 € d'intérêts, …, décembre 950,00 € de principal / 50,00 € d'intérêts, soit 12 ventilations distinctes (D 164 principal / D 6611 intérêts / C 512 banque, ligne par ligne). L'utilisateur peut corriger mois par mois, puis valide : l'affectation est appliquée à toutes les lignes en un seul acte.
- L'utilisateur peut **confirmer les affectations proposées ou les modifier manuellement** ; sa validation applique l'affectation comptable à toutes les lignes sélectionnées **en un seul acte de gestion**.

**UC-RAP-02 — Affectation groupée des lignes d'un même fournisseur (ex. primes d'assurance)**

- Sur la ligne sélectionnée (ex. « Prime d'assurance »), l'utilisateur clique sur le bouton **IA** pour récupérer dans l'affichage **toutes les lignes du même fournisseur** (AFF-09).
- Il les sélectionne toutes s'il le souhaite, puis utilise **IA — Suggérer l'affectation** pour obtenir la proposition d'affectation (AFF-10).
- Sa **validation implique l'affectation comptable de toutes les lignes sélectionnées et affichées** ; il peut aussi déposer la pièce jointe correspondante (échéancier de primes d'assurance, relevé annuel de la mensualisation) via l'encart glisser-déposer (AFF-11).

### 6.3 Opérations diverses (OD) (Priorité 1)

| ID | Exigence fonctionnelle |
|---|---|
| OD-01 | Saisie d'OD libre : journal OD dédié, multi-lignes, équilibrage débit/crédit contrôlé en temps réel. |
| OD-02 | OD récurrentes : modèles (abonnements, salaires, amortissements, dotations) générés périodiquement, **modifiables avant validation**. |
| OD-03 | OD de régularisation guidées : charges/produits constatés d'avance (486/487), factures non parvenues / à établir (4181/4187, 4481/4487), régularisation TVA (4458). |
| OD-04 | Annulation d'une écriture validée uniquement par OD inverse. |
| OD-05 | **Puce IA à la demande** sur le formulaire OD (pré-remplissage non bloquant) ; chaque ligne reste modifiable avant validation et une pièce justificative peut être déposée sur l'écriture. |
| OD-06 | **Produits constatés d'avance (livré 12/2026)** : produits courants pré-remplis au compte **7611** ; encaissements de **janvier** correspondant aux PCA de l'exercice passé : **D 512 / C 487** ; constatation de PCA à la clôture N-1 (OD) : **D 487 / C 7611**. |
| OD-07 | **Sélecteur de compte en pop-up dans le formulaire OD (livré 12/2026)** : bouton « choisir un compte » ouvrant une modale identique à l'écran Affectation (AFF-14) — recherche par n° ou libellé, navigation clavier ↑/↓, Entrée pour choisir, Échap pour fermer, auto-sélection si un seul résultat ; **saisie du n° exact (ex. 616) = présélection sans clic, Entrée valide** (AFF-14, ergonomie 12/2026). |
| OD-08 | **Profils de régularisation prédéfinis (livré 12/2026)** : l'utilisateur préenregistre des structures d'OD (nom, description, lignes avec compte + sens Débit/Crédit). À la saisie d'une OD, il sélectionne un profil : les lignes sont pré-remplies avec les comptes du profil, il ne reste qu'à saisir les montants et le libellé. Gestion CRUD des profils dans l'onglet OD (création, liste, suppression). |
| OD-09 | **Extourne guidé depuis l'écran Écritures (livré 12/2026)** : quand une ou plusieurs écritures sont sélectionnées et que l'utilisateur clique sur « + Nouvelle écriture » (SOC-10), le formulaire d'OD s'ouvre **vierge** mais affiche **à droite** un panneau « Écriture à extourner » en lecture seule **par écriture sélectionnée** : en-tête (n°, date, journal, libellé) + tableau de **structure identique au formulaire** (Compte — libellé, Auxiliaire, Libellé, Débit, Crédit). Cas d'usage : régulariser des CCA (486) / PCA (487) / FNP-FEC (4181/4187…) par OD en extournant le(s) compte(s) d'attente vers la charge (classe 6) ou le produit (classe 7) de l'année concernée — **une seule OD multi-lignes peut extourner plusieurs écritures** (comptablement valide : l'écriture équilibrée mouvement les comptes d'attente de chaque écriture d'origine) ; les écritures d'origine restent visibles pour guider la saisie. Quand **plusieurs** écritures sont sélectionnées, un panneau « **Vision consolidée par compte à extourner** » s'affiche en tête de la colonne de droite : totaux débit/crédit **agrégés par compte (et auxiliaire)** sur l'ensemble des écritures sources — l'OD d'extourne se saisissant par compte mouvementé, pas par écriture d'origine. Maquette : `maquettes/03-saisie-od.html`. |

### 6.4 Historique et clôture des exercices (Priorité 1)

| ID | Exigence fonctionnelle |
|---|---|
| HIS-01 | Archivage des exercices clôturés : bilan, compte de résultat, balance, grand livre consultables à tout moment. |
| HIS-02 | **Comparaison d'exercices** : page dédiée affichant par défaut l'**année en cours**, avec comparaison possible contre **un ou N exercices passés** sélectionnés (postes du bilan, du compte de résultat et **SIG**, avec variations calculées). |
| HIS-03 | Report à nouveau et à-nouveaux automatiques à la clôture. |
| HIS-04 | Verrouillage d'exercice avec dérogation tracée (qui, quand, pourquoi). |
| HIS-05 | Export par exercice : FEC conforme, PDF, tableur. |
| HIS-06 | Assistant de clôture guidé : rapprochement bancaire final, inventaire, écritures d'inventaire, constatation de l'impôt sur les sociétés (ex. D 695 / C 444), états financiers, affectation du résultat. |
| HIS-10 | **Clôture manuelle (rattrapage) d'une année passée non clôturée (livré 12/2026)** : avec le filtre « Année » de la page États sur une année passée (ex. 2022), le bouton « Clôturer » devient « Clôturer l'année 2022 (rattrapage manuel) » — `POST /api/v1/exercices/{id}/cloturer-annee` : constatation IS, soldation des comptes 6/7 de l'année contre 120 (31/12/N) et report à nouveau des comptes de bilan (classes 1-5 cumulées) contre 119 (01/01/N+1), **sans ouvrir de nouvel exercice ni verrouiller** l'exercice en cours — permet de refaire manuellement toute l'histoire avec les écritures déjà importées. Idempotent (409 `DEJA_CLOTUREE`). Le filtre sur l'année en cours conserve la clôture complète (HIS-03/06 : ouverture N+1). Garde-fou : `dateCloture` doit être dans l'année de l'exercice clôturé (422 `DATE_CLOTURE_HORS_EXERCICE`). |
| HIS-12 | **États d'un exercice clôturé conservés valorisés et détaillés (livré 12/2026)** : à chaque clôture (exercice complet ou année en rattrapage HIS-10), un **snapshot** des soldes 6/7 hors soldation est figé dans `Exercice.etatCloture` (JSON par année) ; le CR, le SIG, la page États, la comparaison HIS-02 et les exports (CSV/PDF, comparatif N/N-1) lisent ce snapshot quand il existe, et à défaut excluent l'écriture de soldation pour tout exercice verrouillé — le CR d'une année clôturée n'est jamais à 0 et reste comparable à l'année en cours. **Le bilan conserve l'écriture de soldation** (résultat en 120 au passif) : aucun impact bilan. |
| HIS-11 | **Barème de l'IS paramétrable par année d'application (livré 12/2026)** : paramètre légal **national** (table `TrancheIS`, sans lien à une société). Chaque tranche = un taux, un plafond de bénéfice auquel s'applique ce taux (vide = illimité) et un seuil de CA HT max pour en bénéficier (vide = sans limite) ; le calcul de l'IS à la clôture entre dans la 1ʳᵉ tranche dont le seuil de CA est respecté, applique son taux jusqu'à son plafond, puis passe le reliquat à la tranche suivante. Si aucune tranche n'est enregistrée pour une année, le barème légal en vigueur s'applique (2026 : 15 % jusqu'à 42 500 € de bénéfice si CA HT < 10 695 000 €, puis 25 %). Édition réservée au rôle ADMINISTRATEUR depuis la page Configuration (`PUT /api/v1/bareme-is`, tracé `MODIFICATION_BAREME_IS`) ; lecture `GET /api/v1/bareme-is?annee=`. Le barème ne dépend **pas** de la société. |
| HIS-07 | **Filtre par année et comptabilisation annuelle (livré 12/2026)** : `GET /exercices` renvoie aussi les **années constatées dans les écritures** (`anneesEcritures`) ; filtres `?annee=` sur Écritures, Affectation, balance, CR, bilan, SIG et comparaison (`?annees=`). La balance/le CR d'un exercice sont **limités par défaut à l'année de l'exercice** pour les comptes de gestion (6/7) ; les comptes patrimoniaux (1–5) sont **cumulés pluriannuels** (un actif/emprunt de 2022 reste visible au bilan 2026 — STD v2.1). **Drill-down** : clic sur un montant du CR ou du bilan → écran Écritures préfiltré (compte + exercice + année). |
| HIS-08 | **Volet Bilan détaillé (livré 12/2026)** : la page États remplace le « bilan simplifié » par un volet au même niveau de détail que le compte de résultat — postes **par compte** à l'actif et au passif, totaux, drill-down vers les écritures du compte (filtre année conservé). |
| HIS-09 | **Exports Bilan et « Bilan + Résultat » (livré 12/2026, maquette 17)** : en haut de page États et dans le bloc Bilan — `GET /api/v1/exports/bilan?exerciceId&format=pdf\|csv` et `GET /api/v1/exports/bilan-complet?...`. **Plusieurs bilans possibles** (`annees=2026,2024,2022` — colonnes par année) ; **défaut : année de la page + N-1**. Le PDF Bilan respecte le même formalisme que `compte_de_résultats.pdf` (maquette 16 : encart société, niveaux bloc/sous-poste/compte, totaux, pied de page paginé) ; le PDF « Bilan + Résultat » enchaîne les deux sections dans un seul document. **Tous les PDF exportés depuis la page États sont rendus dans le visuel saisonnier actif de l'utilisateur** (`theme=hiver\|printemps\|ete\|automne`, palettes des 4 thèmes des maquettes ; défaut hiver/Iceberg). Le filtre « Année » de la page s'applique aux exports. |

### 6.5 Connexion bancaire et récupération des justificatifs (Priorité 1)

| ID | Exigence fonctionnelle |
|---|---|
| BAN-01 | Agrégation bancaire sécurisée via open banking (PSD2), banques françaises et européennes, multi-comptes et multi-banques par société, rafraîchissement quotidien. Pour **Shine**, connexion possible par **redirection OAuth2** (authorization_code) : l'utilisateur est redirigé vers Shine, y consent, et l'application récupère le token d'accès via le callback — sans saisie manuelle de clés côté banque. |
| BAN-02 | Authentification forte (SCA) : consentement, renouvellement tous les 90 jours, rappels avant expiration, reconnexion simplifiée. |
| BAN-03 | Historique à l'import : jusqu'à 90 jours (PSD2), plus profond selon les banques ; gestion des doublons et des mises à jour de statut. |
| BAN-04 | **Récupération automatique des pièces justificatives** déposées sur l'espace client de la banque (avis d'opération, ordres de virement, avis de prélèvement, talons de chèques, RIB, contrats de crédit) avec rattachement automatique à l'écriture bancaire correspondante (référence, date, montant). |
| BAN-05 | Bac de classement des pièces entrantes, rattachement manuel assisté, indexation OCR (montant, tiers, date). |
| BAN-06 | Rapprochement à trois temps : flux bancaire + pièce justificative + écriture comptable, avec alerte en cas d'écart. |
| BAN-07 | Virements internes : rattachement automatique entre comptes de la même société. |
| BAN-08 | Mode dégradé : dépôt manuel (glisser-déposer, photo mobile) avec détection de doublon par empreinte. |
| BAN-09 | Conservation des pièces avec l'exercice clôturé (**10 ans**), origine tracée. |
| BAN-10 | **Écran de synchronisation dédié** : l'utilisateur sélectionne le compte bancaire à synchroniser et déclenche la synchronisation manuelle (en complément du rafraîchissement quotidien). |
| BAN-11 | **Mode dégradé multi-formats** : à défaut de connexion PSD2, chargement manuel de l'**export comptable annualisé généré par l'application bancaire** via un **encart glisser-déposer dédié, identique à celui des justificatifs** et nommé « Export comptable généré par l'application bancaire » ; formats acceptés : **CSV, OFX ou QIF** (détection automatique à partir de l'extension ou du contenu), avec contrôle de doublons. Pour le CSV, la structure attendue est celle du CDC (24 colonnes type banque FR : `Transaction ID`, `Date de la valeur`, `Date d'opération`, `IBAN`, `Type de transaction`, `Transaction personnelle`, `Category`, `Débit`, `Crédit`, `Solde mouvement`, `Solde bancaire`, `Libellé`, `Nom de la contrepartie`, `Montant HT`, `Montant de TVA total`, `Montant de TVA 20%`, `Montant de TVA 10%`, `Montant de TVA 8.50%`, `Montant de TVA 5.50%`, `Montant de TVA 2.10%`, `Montant de TVA personnalisé`, `Pièces`, `Date d'ajout pièces`, `Commentaire`) ; séparateur canonique `;` (tabulation ou `,` détectés en repli par fréquence sur l'en-tête), encodage lu **côté serveur** (UTF-8, ou Windows-1252 converti automatiquement — indépendamment de l'affichage dans un tableur), montants en format français « 1 234,56 ». |
| BAN-12 | **Encart glisser-déposer de documents** sur l'écran bancaire (et par ligne d'écriture) : dépôt manuel de justificatifs, détection de doublon par empreinte, indexation OCR. |
| BAN-13 | **Encart glisser-déposer « Factures »** sur l'écran de connexion bancaire : dépôt des **factures extraites** (PDF, images) pour classement dans le bac de pièces et rattachement ultérieur. |
| BAN-14 | **Encart glisser-déposer multi-fichiers « Relevés bancaires »** sur l'écran de connexion bancaire : dépôt de **tous les relevés bancaires** de la période en une fois (PDF, images), détection de doublon par empreinte, indexation OCR. |
| BAN-15 | **Arborescence d'export attendue** (fichiers générés par l'application bancaire du téléphone) : `<SOCIÉTÉ>_<début>_<fin>_EXPORT/BANQUE_<début>_<fin>/` (ex. `GAEL_&_ASEL_2026-11-01_2026-11-30_EXPORT/BANQUE_2026-11-01_2026-11-30/`) — l'export comptable annualisé (CSV/OFX/QIF) est déposé dans le dossier `BANQUE_<période>`, les factures extraites via l'encart « Factures » et les relevés via l'encart « Relevés bancaires ». |
| BAN-16 | **Contrôle anti-doublon renforcé à l'import** : les lignes déposées sont comparées aux flux bancaires **et aux écritures déjà présentes en base** (lignes au compte 512, appariées sur date + montant) — ex. les six premiers mois déjà saisis et réextraits dans le fichier de novembre. **Les lignes déjà présentes sont conservées, seules les nouvelles sont ajoutées**, et un **message de résultat** signale ce qui a été fait (ajouts / doublons ignorés / déjà en comptabilité). |
| BAN-17 | **Repli par chargement IA** : si la connexion directe vers **Shine** n'est pas opérationnelle, chargement IA via le **connecteur Shine présent sur Mistral Studio** (outil de liste des écritures bancaires), capable de **rapatrier toutes les écritures d'une année** ; le mode utilisé (DIRECT / IA_CONNECTEUR) est tracé et renvoyé. |
| BAN-18 | **Sélection d'une année** sur l'écran de connexion bancaire : si une année est sélectionnée, **seules les écritures bancaires relatives à cette année sont chargées** (filtre appliqué à la synchronisation et à la liste des flux). |
| BAN-19 | **Intégrateur bancaire universel multi-établissements** : connexion de **n'importe quel compte bancaire, quel que soit l'établissement hébergeur** (néobanque, banque régionale, banque en ligne) via un intégrateur **provider-agnostic** (ex. **EnableBanking**, ou équivalent Powens/Bridge/Tink) — **catalogue des banques supportées** (établissements PSD2 français et européens) présenté dans l'écran de connexion bancaire, sélection de la banque puis **consentement SCA standardisé** chez l'intégrateur ; URL de l'API de l'intégrateur et clé API **configurables dans l'espace Configuration (CFG-05), chiffrées au repos, aucune valeur codée en dur**. |
| BAN-20 | **Couche d'adaptation provider-agnostic isolée** : le connecteur intégrateur est derrière une interface commune (listage des banques, ouverture de session de consentement, récupération des comptes, synchronisation des écritures) — les **connecteurs natifs Qonto/Shine** (clés API, OAuth2 par redirection pour Shine) restent disponibles **en complément et en repli**. |
| BAN-21 | **Mode dégradé universel** : quel que soit l'établissement, à défaut de connexion via l'intégrateur, chargement de l'export **CSV/OFX/QIF** annualisé (BAN-11) et repli par **chargement IA** (BAN-17) — inchangés. |
| BAN-22 | **Retour de consentement SCA** : après consentement chez l'intégrateur, l'utilisateur est redirigé vers l'application via une **URL de retour HTTPS publique** (en mode exposé par tunnel, §6.15) et la connexion bancaire est activée ; expiration et renouvellement suivent BAN-02. |

### 6.6 Facturation électronique — plateforme publique (Priorité 2)

| ID | Exigence fonctionnelle |
|---|---|
| FE-01 | Connexion à la plateforme publique de facturation, **architecture découplée** (couche d'adaptation) pour suivre l'évolution du calendrier et des formats de la réforme. |
| FE-02 | Émission : génération des factures au format attendu, dépôt, suivi du cycle de vie (déposée, rejetée, lue, acceptée). |
| FE-03 | Réception : import des factures fournisseurs électroniques directement dans le flux d'affectation. |
| FE-04 | Tableau de conformité : statut d'envoi par facture, relances sur rejets. |
| FE-05 | Contrôles avant émission : SIREN/SIRET, TVA, mentions obligatoires. |
| FE-06 | Cohérence automatique avec le régime de TVA de la société (voir §6.7). |

### 6.7 TVA activable / désactivable + déclarations (Priorité 2)

| ID | Exigence fonctionnelle |
|---|---|
| TVA-01 | Paramètre société : assujetti / non assujetti / franchise en base. |
| TVA-02 | Mode TVA désactivé : aucune ventilation TVA demandée à la saisie ; factures émises sans TVA avec la mention appropriée (ex. « TVA non applicable, art. 293 B du CGI » pour la franchise en base) ; aucune déclaration TVA générée. |
| TVA-03 | Réactivation possible avec prise d'effet à la date choisie (franchise dépassée, option pour le réel). |
| TVA-04 | Déclarations : CA3 / CA12 selon régime (réel normal / réel simplifié), générées depuis la comptabilité. |
| TVA-05 | Cas particuliers gérés : TVA partiellement déductible, autoliquidation, acomptes. |
| TVA-06 | **Propagation de bout en bout** : le paramétrage TVA s'applique sans ressaisie à la saisie, aux factures, aux déclarations et à l'EDI. |

### 6.8 Configuration (espace transverse — v1.11 : dédoublonnée, clés API et identifiants des services externes uniquement)

| ID | Exigence fonctionnelle |
|---|---|
| CFG-01 | Espace **Configuration** dédié, accessible selon les droits, permettant de saisir et de mettre à jour les **clés API et identifiants** nécessaires aux services externes, **sans qu'aucune clé ne soit codée en dur dans l'application ni dans la documentation**. |
| CFG-02 | Clé API **IA** (obligatoire) : utilisée par l'assistant d'aide à la saisie (§6.2). |
| CFG-03 | Clés API **facturation électronique** : connexion à la plateforme publique / partenaire de dématérialisation (§6.6). |
| CFG-04 | Clés API / identifiants **administration fiscale** : passerelle EDI vers l'espace professionnel des impôts pour la télétransmission de la liasse fiscale et le télépaiement, adaptée au statut de la société (ex. société soumise à l'IS) (§6.9). |
| CFG-05 | Clés API **agrégation bancaire** (open banking) : connecteurs natifs (Qonto/Shine) **et intégrateur universel multi-établissements** — **URL de l'API de l'intégrateur + clé API**, configurables et chiffrées au repos (§6.5, BAN-19/20). |
| CFG-06 | Saisie masquée (type mot de passe), chiffrement au repos, test de validité de la clé, révocation, et journal des connexions (sans jamais journaliser la clé elle-même). |

> **Dédoublonnage (v1.11)** : les ex-exigences **CFG-07** (paramètres société : dénomination, SIREN, forme juridique, régime fiscal, régime de TVA, type de société, date d'ouverture de l'exercice, plan de comptes, guide de comptabilité interne, seuil d'immobilisation), **CFG-08** (type de société « société numérique » / « SCI ») et **CFG-09** (normes comptables applicables) sont **supprimées de cette page** et ne figurent désormais que dans la page **Organisation** (§6.12 : ORG-01 pour les informations société, ORG-04 pour les normes comptables). Le tableau des **droits & rôles** n'apparaît plus non plus ici (ORG-05). La page Configuration ne conserve que les **clés API et identifiants des services externes** (CFG-01…06) et les paramètres de configuration transverses (ex. caractère bloquant/alerte du contrôle de clôture JUS-33, avertissement à la validation JUS-35). Maquette : `maquettes/11-configuration.html`.

### 6.9 Télétransmission EDI des formulaires fiscaux annuels (Priorité 2)

| ID | Exigence fonctionnelle |
|---|---|
| EDI-01 | Formulaires transmis : liasse fiscale (2050 à 2059 en réel normal, 2033 en réel simplifié), déclaration de résultats (2065 pour l'IS, 2035/2042 pour l'IR, **2044 pour une SCI à l'IR**), annexes (2058-A à 2058-G), acomptes et rectificatives (2065-ASR), 2072 le cas échéant (SCI à l'IS). |
| EDI-02 | Génération automatique depuis la comptabilité de l'exercice clôturé (**aucune ressaisie**). |
| EDI-03 | Contrôles de cohérence avant émission : total bilan, résultat, réintégrations/déductions, zones obligatoires, formats de valeurs, nomenclature de l'administration. |
| EDI-04 | Passerelle EDI vers l'administration fiscale (espace professionnel ou partenaire EDI agréé), configurée via l'espace Configuration. |
| EDI-05 | Télédéclaration + télépaiement : datation, accusé de réception, suivi du statut (déposée, acceptée, rejetée), archivage des accusés. |
| EDI-06 | Mode dégradé : export EDI standard et/ou PDF téléversable manuellement. |
| EDI-07 | Calendrier fiscal avec rappels automatiques (déclaration de résultats dans les 3 mois de la clôture, échéances TVA selon régime). |
| EDI-08 | Circuit de validation (expert-comptable) de la liasse avant envoi. |
| EDI-09 | Cohérence avec le mode TVA désactivé : aucun formulaire TVA généré. |
| EDI-10 | **Fichier de balance après inventaire pour télédéclaration manuelle** : depuis l'écran EDI fiscal, export d'un fichier **TXT/CSV** de la balance de l'exercice **clôturé** (écritures `VALIDEE` uniquement, écritures d'inventaire incluses) destiné au portail de télédéclaration de l'administration fiscale (service en ligne de la liasse fiscale sur impots.gouv.fr, ex-TELEDEC), qui **préremplit les tableaux comptables** de la liasse (bilan, compte de résultat, immobilisations-amortissements…) ; colonnes minimales : **numéro de compte, libellé, solde débit, solde crédit** ; séparateur paramétrable (`;` par défaut) ; comptes au solde nul exclus de l'export avec signalement. |
| EDI-11 | **Mapping comptes PCG → rubriques de liasse réalisé par le portail** : l'application exporte la balance telle quelle, **sans table de correspondance à maintenir** ; les formats propriétaires « TELEDEC » des logiciels du marché (Memsoft Oxygène, GTA-Pro) ne sont supportés que si leurs spécifications sont obtenues ou validées par essai sur le portail — le format pivot TXT/CSV reste la cible prioritaire. |
| EDI-12 | **Dépôt manuel sur l'espace dédié du portail** : l'utilisateur téléverse le fichier sur impots.gouv.fr, complète les rubriques non préremplies, valide et envoie la déclaration ; ce mode ne transmet rien automatiquement et ne stocke **aucun identifiant du portail** ; l'export est horodaté et tracé dans la piste d'audit ; l'accusé de réception du portail peut être archivé dans l'application (EDI-05). |
| EDI-13 | **Contrôles avant export** : exercice clôturé requis, équilibre **débit = crédit** de la balance exportée, cohérence balance ↔ états **bilan / compte de résultat** produits par l'application ; export bloqué avec message explicite si un contrôle échoue. |

#### 6.9.1 Parcours « télédéclaration manuelle via fichier de balance » (EDI-10…13)

1. **Clôturer l'exercice** (écritures d'inventaire passées et validées).
2. **Écran EDI fiscal** → bouton « Exporter la balance (TXT/CSV) » : l'API exécute les contrôles EDI-13 puis génère le fichier (même source de données que la balance de la page États).
3. **Téléchargement** du fichier par l'utilisateur ; export horodaté et tracé dans la piste d'audit.
4. **Sur impots.gouv.fr** (espace professionnel → service de télédéclaration de la liasse fiscale) : import du fichier de balance → les tableaux comptables de la liasse sont préremplis par le portail.
5. **Compléter** les rubriques non automatiques, passer les contrôles du portail, **envoyer** la déclaration ; archiver l'accusé de réception dans l'application (EDI-05).

**Points à valider avant développement** : le layout exact attendu par le portail (ordre des colonnes, format des montants, encodage, séparateur) et la liste des tableaux effectivement préremplis ne sont pas publiés dans l'aide officielle — celle-ci cite les formats **TXT/CSV** et les formats « TELEDEC » (Memsoft Oxygène, GTA-Pro) sans détailler leurs layouts ; à confirmer par essai sur le portail ou auprès de l'assistance avant de figer le format pivot. Piste complémentaire à évaluer : l'acceptation d'un **FEC** par certains services du portail — l'export FEC existe déjà (chantier 1) et pourrait servir de source alternative.

### 6.10 Modules transverses

| ID | Exigence fonctionnelle |
|---|---|
| TRV-01 | Facturation clients : devis, factures, avoirs, relances ; factures fournisseurs avec OCR. |
| TRV-02 | Espace expert-comptable : collaboration, partage de pièces, validation à distance. |
| TRV-03 | Multi-sociétés, multi-exercices. |
| TRV-04 | Notes de frais. |
| TRV-05 | Tableaux de bord : trésorerie, créances en retard, dettes, chiffre d'affaires, **bouton « Rafraîchir »**, et **3 graphiques SVG natifs** (livré 12/2026) : courbe mensuelle du solde cumulé du compte 512, donut de la répartition des charges par poste (2 chiffres), barres groupées CA / charges / résultat **N vs N-1** (année passée incluse). |

### 6.11 Accessibilité numérique (RGAA v4.1.2, niveau AA)

| ID | Exigence fonctionnelle |
| --- | --- |
| ACC-01 | Conformité au **RGAA v4.1.2 niveau AA** sur l'ensemble des 13 thématiques applicables au web ; déclaration d'accessibilité publiée et tenue à jour (état de conformité, date d'évaluation, contact pour signaler un problème). |
| ACC-02 | **Contrastes** (thème 3) : texte ≥ 4,5:1, composants d'interface et graphiques porteurs d'information ≥ 3:1 ; palette validée par des mesures (voir §3.4). |
| ACC-03 | **Navigation clavier complète** (thèmes 7/13) : skip link « Aller au contenu principal », focus visible, aucun piège au clavier, contenus additionnels accessibles au clavier et au focus ; puces/boutons IA actionnables au clavier avec libellé explicite. |
| ACC-04 | **Deux systèmes de navigation** (thème 12) : menu principal + fil d'Ariane sur chaque écran + plan du site ; moteur de recherche atteignable depuis chaque page. |
| ACC-05 | **Formulaires** (thème 11) : étiquette associée à chaque champ (`label for`), regroupements `fieldset/legend`, aides à la saisie et contrôle de saisie avec messages d'erreur explicites restitués, finalité des champs (`autocomplete`), confirmation avant toute action destructive ou transmission. |
| ACC-06 | **Tableaux** (thème 5) : en-têtes de lignes/colonnes scopés (`th scope`), titres de tableaux (`caption`), tableaux de mise en forme exclus des tableaux de données. |
| ACC-07 | **Structure** (thèmes 8/9) : doctype, `lang="fr"`, titre de page explicite et unique par écran, un seul h1 par page avec hiérarchie sans saut, listes structurées en listes réelles. |
| ACC-08 | **Robustesse** (thèmes 1/6/7/10) : alternatives textuelles ou éléments décoratifs ignorés, liens à intitulés explicites, scripts compatibles technologies d'assistance avec messages de statut restitués (`aria-live`/`role="status"`), contenu lisible à 200 % de zoom et avec espacement de texte modifié. |

### 6.12 Page « Organisation » (v1.10 : dédoublonnage — une seule famille d'ID ORG-01…06, dénomination « Organisation » retenue)

> **Fusion (v1.7)** : l'ex-« Écran Société » (STE-01…05) et l'ex-section « Organisation » (ORG-01…06, § historique v1.6) ne forment qu'un seul écran, titré **« Organisation »** — maquette `maquettes/15-organisation.html`.
>
> **Dédoublonnage (v1.10)** : les exigences STE-01…05 et ORG-01…06 sont fondues en une seule famille **ORG-01…06** (les ex-STE-xx sont supprimés, leurs deltas sont regroupés dans l'exigence ORG-01 pour l'écran/infos société, ORG-02 pour la récupération SIRET/SIREN et l'utilisateur actif, ORG-06 pour le RGAA). Correspondance : ex-STE-01+03 → ORG-01 ; ex-STE-02+04 → ORG-02 ; ex-STE-05 → ORG-06.
>
> **Précision de numérotation (v1.9)** : la **section 6.14 désigne la justification des écritures** (indicateur « justifiée / non justifiée ») — ne pas confondre avec l'ex-§6.14 « Organisation » (historique, fusionné ici).

| ID | Exigence fonctionnelle |
| --- | --- |
| ORG-01 | **Page « Organisation »** dans le menu principal (titre de l'écran : **Organisation** — dénomination retenue en lieu et place de « Société »), regroupant en un seul écran : les **informations et paramètres société** (dénomination, SIREN, forme juridique, régime fiscal IS/IR, régime de TVA, **type de société** (société numérique / SCI), date d'ouverture de l'exercice, plan de comptes, guide de comptabilité interne, seuil d'immobilisation — **v1.11 : seule page les contenant depuis le dédoublonnage de la page Configuration §6.8**, ex-CFG-07/08/09), la **lecture du guide de comptabilité interne**, les **normes comptables applicables** et le **tableau des droits & rôles**. |
| ORG-02 | **Récupération automatique sur saisie du SIRET ou SIREN** : à la saisie d'un numéro SIRET (14 chiffres) ou SIREN (9 chiffres), l'application interroge un service public d'identification des entreprises (type API Sirene) et **pré-remplit automatiquement** dénomination, forme juridique, adresse du siège et autres informations disponibles. Contrôle de format et de clé de contrôle du numéro (9/14 chiffres + clé). **Mode dégradé** : saisie manuelle de tous les champs si le service est indisponible ou si le numéro est inconnu — la récupération reste **non bloquante**. Aucune clé d'API n'est codée en dur : la connexion au service public est configurée dans l'espace Configuration (CFG-01). **Affichage sur le même écran des informations de l'utilisateur actif** : email, rôle (SAISIE / VALIDATION / CLOTURE / ADMINISTRATEUR) et société rattachée. |
| ORG-03 | Volet **« Guide de comptabilité interne » en lecture seule** : rendu du texte `guideInterne` de la société, avec l'avertissement systématique que les taux et formulaires fiscaux sont à vérifier chaque année auprès des sources officielles. **Chargement manuel par l'utilisateur (livré 12/2026)** : un sélecteur de fichier (HTML, PDF textuel ou TXT — texte extrait automatiquement, 10 Mo max, tronqué à 500 000 caractères stockés) permet au rôle CLÔTURE de charger/remplacer le guide via `POST /api/v1/organisation/guide`, tracé `CHARGEMENT_GUIDE_INTERNE` dans la piste d'audit. La page reste ensuite en lecture seule. |
| ORG-04 | Volet **« Normes comptables applicables »** selon le type de société (ex-CFG-09, déplacé ici depuis la v1.11 : PCG/ANC 2014-03, FEC NF Z 42-020/NF 20306, conservation 10 ans, art. 289 CGI, liasses 2050/2033/2065 ou 2072/2044 selon le type, CA3/CA12, art. 293 B CGI). |
| ORG-05 | Volet **« Droits & rôles »** : liste de **tous les utilisateurs rattachés à la société de l'utilisateur connecté** (email, rôle, dernière connexion), filtrée côté serveur par `societeId` du JWT. Le **dirigeant (rôle CLÔTURE)** peut modifier lui-même le rôle (SAISIE / VALIDATION / CLÔTURE) de chaque utilisateur de sa société via un sélecteur ; la modification est tracée dans la piste d'audit (qui, quand, ancien/nouveau rôle) ; un utilisateur ne peut pas modifier son propre rôle ; contrôle serveur : **403** si l'appelant n'est pas CLÔTURE ou si l'utilisateur visé appartient à une autre société. |
| ORG-06 | La page respecte le RGAA AA (§6.11) : champs étiquetés, tableaux scopés (`caption`, `th scope`), sélecteurs de rôle actionnables au clavier, messages de confirmation et de récupération automatique restitués (`role="status"`). |

### 6.13 Authentification et habilitations (Priorité 4)

| ID | Exigence fonctionnelle |
| --- | --- |
| AUT-01 | **Auto-enregistrement** : depuis l'écran de connexion, un nouvel utilisateur peut s'enregistrer en saisissant son **login, son mot de passe et son email**. Le compte est créé avec le statut **EN_ATTENTE** ; il ne peut **pas se connecter** tant que l'administrateur ne l'a pas validé. Un accusé d'enregistrement est affiché (« votre compte est en attente de validation par l'administrateur »). |
| AUT-02 | **Notification administrateur** : une **cloche en haut à droite** de l'application affiche un badge avec le nombre de demandes d'habilitation en attente (visible uniquement pour un utilisateur avec le rôle ADMINISTRATEUR). |
| AUT-03 | **Validation / refus** : depuis la cloche, l'administrateur ouvre la liste des demandes (login, email, date de demande) et peut **valider ou refuser** chaque demande. La décision est tracée (qui, quand, motif éventuel) ; l'utilisateur concerné en est informé. Une fois validé, l'utilisateur peut se connecter ; en cas de refus, le compte est désactivé (ou supprimé) avec trace. |
| AUT-04 | **Mot de passe oublié** : l'utilisateur saisit son **adresse email** ; si cette adresse correspond bien à un utilisateur existant (et validé), un **email contenant un lien de réinitialisation** lui est envoyé. Réponse générique identique que l'email existe ou non, pour ne pas divulguer la liste des utilisateurs. |
| AUT-05 | Le lien de réinitialisation embarque un **jeton à usage unique et à durée limitée** ; à l'ouverture, l'utilisateur définit un nouveau mot de passe (règles de complexité identiques à la création). Le jeton est invalidé après usage. |
| AUT-06 | Sécurité : mots de passe **hachés** (Argon2id), jetons signés et expirables, aucune information sensible (mot de passe, jeton) jamais journalisée ni transmise en clair ; conformité RGPD (minimisation, information de l'utilisateur). Les nouveaux écrans (connexion, enregistrement, cloche) respectent le RGAA AA (§6.11) : cloche actionnable au clavier avec libellé explicite, badge complété d'un texte alternatif, formulaires étiquetés, messages restitués (`role="status"`/`role="alert"`). |

### 6.14 Justification des écritures — indicateur « justifiée / non justifiée » (Priorité 1)

> Reprend et détaille le CDC §2.12. Toute écriture comptable s'appuie sur une **pièce justificative** (art. L.123-12 C. com. ; règlement ANC n° 2014-03, art. 321-1 et suivants). La présente section définit l'**indicateur d'état de justification** porté par chaque écriture et sa propagation sur tous les écrans.

#### 6.14.1 Cadre réglementaire et périmètre

| ID | Exigence fonctionnelle |
| --- | --- |
| JUS-01 | **Principe de justification** : toute écriture s'appuie sur une pièce justificative **datée**, portant une **référence unique**, permettant de reconstituer l'opération (date, montant, tiers, objet). Deux familles de pièces : **externes** (factures, relevés bancaires, avis d'opération, quittances, contrats, fiches de paie) et **internes** (bordereaux de calcul, tableaux d'amortissement, états de rapprochement) — toutes deux rattachables à une écriture. |
| JUS-02 | **Périmètre de l'obligation** : seules les écritures du **compte 512 (journal banque, code BQ)** sont soumises à l'obligation de justificatif. Les écritures des **autres journaux** (OD, achats, ventes, caisse) sont **exonérées** : l'indicateur affiche « exonérée ». **Exception (v1.11, JUS-26/27)** : une écriture bancaire correspondant à un **versement d'associé** qui in fine intégrera le **compte courant d'associé (455)** est également **exonérée** (voir JUS-26 à JUS-28). |
| JUS-03 | **Conservation 10 ans** (art. L.123-22 C. com.) : la pièce est conservée avec l'exercice auquel elle se rapporte, y compris après clôture. **Origine tracée** (bancaire automatique, dépôt manuel, photo mobile, OCR) dans la piste d'audit. |
| JUS-04 | **Intégrité et unicité** : empreinte **SHA-256** calculée à l'enregistrement (anti-doublon → 409 `DOUBLON`), valeur probante de la dématérialisation (art. A.123-1 et suivants du PCG). Une pièce déposée n'est jamais modifiée ; une nouvelle version constitue une **nouvelle pièce**. |
| JUS-05 | **Export FEC** : la référence de la pièce (**PieceRef**) et sa date (**PieceDate**) figurent dans le fichier FEC pour chaque écriture (art. L.47 A LPF ; NF Z 42-020 / NF 20306). |

#### 6.14.2 Indicateur d'état par écriture

| ID | Exigence fonctionnelle |
| --- | --- |
| JUS-10 | **État de justification** : chaque écriture porte un attribut `statutJustification` à trois valeurs : **`JUSTIFIEE`** si au moins une pièce est rattachée à l'écriture (ou à l'une de ses lignes, ou via un flux bancaire lié), **`NON_JUSTIFIEE`** sinon, **`EXONEREE`** si le journal de l'écriture n'est pas le journal banque (512) **ou** si l'écriture est un versement d'associé vers le compte courant d'associé (455) — détection automatique (JUS-26) ou dérogation manuelle (JUS-27). |
| JUS-11 | **Calcul** : l'état est recalculé à chaque rattachement / détachement / suppression d'une pièce (sur l'écriture ou sur le flux bancaire lié). Pour une écriture bancaire, la pièce peut être rattachée au **flux** (`fluxId`) ou directement à l'**écriture** (`ecritureId`) — dans les deux cas l'écriture passe `JUSTIFIEE`. |
| JUS-12 | **Affichage** : l'indicateur est affiché sous forme de **badge** sur tous les écrans concernés : liste et détail des **Écritures**, **brouillard**, **affectation bancaire**, **grand livre**, **journaux**, **OD**. Le badge comporte un libellé explicite (l'information n'est jamais véhiculée par la seule couleur — RGAA 10.9) : vert « Justifiée », rouge « Non justifiée », gris « Exonérée » (et gris « Exonérée (versement associé → 455) » pour les versements d'associés, JUS-28). |
| JUS-13 | **Filtre « non justifiées »** : sur les écrans Écritures, brouillard et affectation, un filtre permet de n'afficher que les écritures `NON_JUSTIFIEE`, paramétrable par société, exercice/année, journal, période (date de début / fin), et tiers (fournisseur/client — auxiliaire ou libellé). Les OD exonérées sont exclues de ce filtre. |
| JUS-14 | **Pièce a posteriori sur écriture validée** : une écriture `VALIDEE` (immutable) peut recevoir une pièce justificative a posteriori. Le rattachement **ne modifie pas l'écriture** (lignes, montants, empreinte inchangés) : il met à jour uniquement `statutJustification` et la piste d'audit (`RATTACHEMENT_PIECE` avec empreinte de la pièce). |
| JUS-15 | **Cohérence avec le rapprochement à 3 temps** (BAN-06) : une écriture bancaire rapprochée de sa pièce (flux + pièce + écriture) passe automatiquement `JUSTIFIEE`. |
| JUS-26 | **Détection automatique du versement d'associé (v1.11)** : une écriture du journal banque (512/BQ) dont **au moins une ligne impute un compte de la subdivision 455 (compte courant d'associé)** — typiquement un versement en banque `D 512 / C 455…` — est considérée comme un **versement d'associé in fine destiné au compte courant** : elle passe **`EXONEREE`** automatiquement, sans pièce justificative requise. Le recalcul suit RG9 (à la création/modification des lignes de l'écriture). |
| JUS-27 | **Dérogation manuelle par écriture (v1.11)** : si la détection automatique JUS-26 ne s'applique pas (versement d'associé non identifiable par le seul compte 455), l'utilisateur peut **désactiver l'obligation de justificatif pour l'écriture concernée** via une case à cocher « Exonérer cette écriture (versement d'associé) » sur l'écran **Affectation** (maquette `02-affectation-bancaire.html`). Cette dérogation positionne l'attribut **`exonerationJustificatif = vrai`** sur l'écriture : `statutJustification` passe `EXONEREE` (la dérogation est **tracée dans la piste d'audit** — qui, quand, écriture concernée). La case est décochable : l'écriture repasse `NON_JUSTIFIEE` si aucune pièce n'est rattachée. |
| JUS-28 | **Affichage (v1.11)** : le badge des écritures exonérées au titre d'un versement d'associé porte le libellé explicite **« Exonérée (versement associé → 455) »** (gris, distinct du simple « Exonérée » des autres journaux) — que l'exonération soit automatique (JUS-26) ou manuelle (JUS-27). L'information n'est jamais véhiculée par la seule couleur (RGAA 10.9). Ces écritures sont **exclues** du filtre « non justifiées » (JUS-13) et du contrôle de clôture (JUS-33) / de validation (JUS-35), au même titre que les OD exonérées. |
| JUS-16 | **Lien bidirectionnel pièce ↔ écritures (v1.12, reprend CDC §2.12)** : le lien pièce ↔ écriture(s) est consultable **dans les deux sens** — depuis l'écriture, la liste de ses pièces (rattachement principal `ecritureId` + table de liaison `PIECE_ECRITURE`) ; depuis une pièce, la liste des écritures rattachées (une ou N, justificatif commun inclus). API cible : `GET /api/v1/pieces/{id}/ecritures`. **Classement** : les pièces sont classées **par exercice et par ordre chronologique** dans le bac de pièces (`GET /api/v1/pieces?tri=exercice,date`). |
| JUS-17 | **Pièce volontaire sur écriture exonérée (v1.12, reprend CDC §2.12)** : une pièce peut être rattachée **volontairement** à une écriture exonérée (journal OD, ou versement d'associé 455) — l'état `EXONEREE` est **inchangé** ; la pièce est conservée 10 ans, son empreinte SHA-256 enregistrée et le rattachement tracé dans la piste d'audit. |
| JUS-36 | **Justification en masse (v1.14, livrée)** : sur l'écran Écritures, l'utilisateur sélectionne plusieurs écritures, dépose une pièce justificative via le bouton **« Justifier la sélection (N) »**, et la pièce est rattachée à **toutes les écritures sélectionnées** en un seul acte (`POST /api/v1/ecritures/justifier-selection` — contrôles : ids non vide, pièce de la société, écritures de la société, 403 sinon) ; chaque écriture passe `JUSTIFIEE` et l'acte est tracé `JUSTIFICATION_SELECTION` dans la piste d'audit. |

#### 6.14.3 Justificatif commun par échéancier

| ID | Exigence fonctionnelle |
| --- | --- |
| JUS-20 | **Justificatif commun** : un document unique (ex. **tableau d'amortissement d'un crédit**, **contrat d'assurance emprunteur**) peut être rattaché à **plusieurs écritures** (lien one-to-many pièce → écritures). Chaque échéance (remboursement, prime) est justifiée par ce même document. |
| JUS-21 | Dès le rattachement du document commun à une écriture concernée, celle-ci passe **`JUSTIFIEE`**. Le mécanisme s'applique aux écritures du **compte 512** ; les OD restent `EXONEREE`. |
| JUS-22 | **Échéancier associé** : liste des échéances prévues (date, montant, ventilation intérêts/principal pour un crédit, ou prime pour une assurance) rapprochée des écritures constatées ; **alerte en cas d'écart** de montant/date ou d'échéance prévue non constatée. |
| JUS-23 | Le document commun est conservé **10 ans**, empreinte SHA-256 à l'enregistrement ; un avenant constitue une **nouvelle pièce**, rattachable aux échéances restantes. |
| JUS-24 | **Identification d'une pièce one-to-many** : une pièce est marquée `categorie = 'JUSTIFICATIF_COMMUN'` (tableau d'amortissement de crédit, contrat d'assurance emprunteur, échéancier récurrent). Elle est listée dans un **sélecteur dédié** sur l'écran Affectation (« Rattacher un justificatif commun existant »), filtré par société et par tiers/compte 512 concerné, avec aperçu des échéances déjà rattachées (date, montant, écriture liée). |
| JUS-25 | **Sélection pour de nouvelles écritures** : lors de l'intégration de nouveaux flux bancaires (ex. mensualités de prêt nouvellement importées), l'utilisateur sélectionne la pièce `JUSTIFICATIF_COMMUN` existante dans le sélecteur JUS-24 : une ligne `PieceEcriture` est créée pour chaque nouvelle écriture, `statutJustification` passe `JUSTIFIEE`, et la piste d'audit trace `RATTACHEMENT_PIECE_COMMUNE` (pièce + écriture + utilisateur). Aucune ressaisie ni re-dépôt du document. |

#### 6.14.4 Suivi des justificatifs à transmettre et contrôle à la clôture

| ID | Exigence fonctionnelle |
| --- | --- |
| JUS-30 | **Lot de transmission** : regroupement d'écritures/pièces à transmettre (ex. à l'expert-comptable, ou lors d'un contrôle fiscal) avec un **statut par lot** : `A_TRANSMETTRE` / `TRANSMIS` / `ACCUSE_RECEPTION_RECU`. |
| JUS-31 | **Échéancier paramétrable par société** (mensuel, trimestriel, à la clôture) avec rappels et alertes sur les pièces en attente de transmission. |
| JUS-32 | **Tableau de bord** : compteurs « écritures non justifiées » et « pièces en attente de transmission », par société et par exercice (carte dédiée écran 01). |
| JUS-33 | **Contrôle à la clôture** : liste des écritures du **compte 512** `NON_JUSTIFIEE` de l'exercice ; la clôture déclenche un **avertissement tracé** (paramétrable par société : bloquant ou simple alerte) tant que des écritures bancaires restent non justifiées (OD exonérées exclues). |
| JUS-34 | **Traçabilité de la transmission** : date, utilisateur et empreinte SHA-256 des pièces transmises ; accusé de réception archivé avec l'exercice clôturé. |
| JUS-35 | **Contrôle à la validation** (paramétrable par société) : avertissement si une écriture du **compte 512** est validée sans pièce justificative (OD exonérées exclues). |

#### 6.14.5 Impacts sur le modèle de données (MCD/MLD/MPD)

| Niveau | Impact |
| --- | --- |
| **MCD** | Nouvel attribut `statutJustification` (JUSTIFIEE / NON_JUSTIFIEE / EXONEREE) sur l'entité **ECRITURE** ; nouvelle règle de gestion **RG9** (recalcul à chaque rattachement de pièce) ; association PIECE — ECRITURE étendue en **0,n — 0,n** (justificatif commun multi-écritures, JUS-20). **v1.11** : second attribut **`exonerationJustificatif`** (booléen, dérogation manuelle versement d'associé, JUS-27) sur **ECRITURE** ; **RG9 étendu** : `EXONEREE` si journal ≠ banque (512) **ou** si une ligne de l'écriture impute le compte **455** (versement d'associé, JUS-26) **ou** si `exonerationJustificatif = vrai`. |
| **MLD** | Colonne `statutJustification` TEXT NOT NULL DEFAULT 'NON_JUSTIFIEE' sur `ECRITURE` ; table de liaison `PIECE_ECRITURE` (piece_id, ecriture_id) pour le rattachement multiple, ou champ `ecritureId` nullable conservé + table d'association pour le one-to-many. **v1.11** : colonne `exonerationJustificatif` BOOLEAN NOT NULL DEFAULT false sur `ECRITURE` ; RG9 porté au niveau logique avec les trois conditions d'exonération. |
| **MPD** | Colonne ajoutée dans `CREATE TABLE "Ecriture"` ; index sur `statutJustification` pour le filtre « non justifiées » ; migration Prisma. **v1.11** : colonne `"exonerationJustificatif" BOOLEAN NOT NULL DEFAULT false` ajoutée dans `CREATE TABLE "Ecriture"` ; migration Prisma. |

### 6.15 Mode de déploiement local et exposition par tunnel HTTPS (premier déploiement)

| ID | Exigence fonctionnelle |
|---|---|
| DEP-01 | **Deux modes de déploiement, mêmes fonctionnalités** : **local mono-utilisateur** (serveur local + base **SQLite**) en premier déploiement ; **SaaS multi-sociétés** (hébergement UE, PostgreSQL) en cible. Le mode de déploiement est un **paramètre d'installation**, pas une branche de code. |
| DEP-02 | **Exposition web par tunnel HTTPS** (ex. Cloudflare Tunnel, ngrok ou équivalent) pointant sur le serveur local : **HTTPS obligatoire de bout en bout**, certificat géré par le tunnel ; indispensable notamment pour les **URL de retour OAuth2/SCA** des connecteurs bancaires (BAN-22, Shine). |
| DEP-03 | **Sécurité identique en local et en exposé** : authentification JWT + **2FA TOTP obligatoire** en mode exposé, mots de passe **Argon2id**, cookies **HttpOnly**, clés API **chiffrées au repos** (AES-256-GCM), **aucun secret commité**. |
| DEP-04 | **Sauvegardes chiffrées de la base** SQLite sur disque externe, périodicité définie à l'installation. |
| DEP-05 | **Portail « accueil » conservé** : en accès local/VPN le service reste derrière le portail (filtrage VPN) ; le tunnel HTTPS est une exposition **complémentaire optionnelle**. |

---

## 7. Exigences non fonctionnelles

| Exigence | Détail |
|---|---|
| Conformité FEC | Export FEC conforme, piste d'audit fiable (référentiels NF Z 42-020 / NF 20306). |
| Conservation | Pièces et écritures conservées 10 ans. |
| Sécurité | Chiffrement (au repos et en transit), hébergement UE, authentification forte, clés API jamais stockées en clair ni journalisées. |
| RGPD | Conformité complète, gestion des consentements. |
| Accessibilité | Conformité **RGAA v4.1.2 niveau AA** (13 thématiques web), déclaration d'accessibilité publiée, tests clavier / lecteurs d'écran / contrastes / zoom 200 % réalisés et tracés (§6.11). |
| Disponibilité | SaaS web + mobile, sauvegarde automatique. |
| Déploiement | Mode **local mono-utilisateur** (serveur local, SQLite) avec exposition web optionnelle via **tunnel HTTPS** sécurisé ; mode SaaS (hébergement UE, PostgreSQL) en cible (§6.15). |
| Traçabilité | Toute écriture validée non modifiable ; correction par OD inverse. |
| Dégradé | Mode manuel prévu partout où une API externe peut manquer (banque, facturation, EDI). |

---

## 8. Priorisation

| Priorité | Modules | Justification |
|---|---|---|
| **P1 — MVP** | Socle comptable (§6.1), affectation bancaire + aide IA + rapprochement multi-lignes (§6.2), OD (§6.3), historique exercices (§6.4), connexion bancaire + justificatifs (§6.5, **dont intégrateur universel BAN-19…22**), **justification des écritures — indicateur justifiée / non justifiée (§6.14)**, Configuration de base avec clé API IA (§6.8), accessibilité RGAA AA (§6.11), **déploiement local mono-utilisateur + tunnel HTTPS (§6.15)** | Cœur du métier, usage quotidien ; l'accessibilité est une exigence réglementaire transversale ; premier déploiement **local mono-utilisateur exposé par tunnel HTTPS**. |
| **P2** | Facturation électronique (§6.6), TVA activable/désactivable (§6.7), EDI fiscal annuel (§6.9), clés API associées en Configuration | Conformité réglementaire, différenciation forte. |
| **P3** | Notes de frais, tableaux de bord avancés, espace collaboratif étendu | Montée en gamme. |
| **P4** | Page « Organisation » (§6.12 fusionnée : récupération auto SIRET/SIREN, infos société + guide interne + normes, droits & rôles éditables par le dirigeant, utilisateur actif), volet authentification / habilitations (§6.13 : auto-enregistrement avec validation administrateur par cloche en haut à droite, mot de passe oublié par email) | Ouverture du SaaS à plusieurs utilisateurs avec circuit d'habilitation sécurisé. |

---

## 9. Points d'attention et risques

- **Disponibilité des API bancaires** : toutes les banques ne proposent pas la récupération des justificatifs → mode dégradé systématique (dépôt manuel avec détection de doublon).
- **Calendrier de la facturation électronique** : la plateforme publique évolue → couche d'adaptation découplée.
- **Renouvellement SCA (90 jours)** : rappels et reconnexion simplifiée pour ne pas rompre le flux bancaire.
- **Cohérence TVA** : le paramétrage société doit se propager de bout en bout (saisie, factures, déclarations, EDI) sans ressaisie.
- **Guide interne** : le guide de comptabilité interne propre à chaque société est un document de travail ; l'application doit rappeler que taux et formulaires fiscaux sont à vérifier chaque année auprès des sources officielles, et que la validation finale relève de l'expert-comptable de l'entité.
- **Clés API** : aucune clé n'est embarquée dans le code ni la documentation ; toute clé est saisie par l'utilisateur dans l'espace Configuration et reste confidentielle.
- **Dépendance à l'intégrateur bancaire tiers** : disponibilité, tarifs, évolutions d'API, couverture des établissements → couche d'adaptation isolée (BAN-20), modes dégradés systématiques (BAN-21), connecteurs natifs conservés en repli.
- **Exposition par tunnel HTTPS en mode local** : accès Internet ⇒ HTTPS obligatoire, 2FA TOTP obligatoire (DEP-03), filtrage IP optionnel, aucune clé exposée côté client, sauvegardes chiffrées (DEP-04) ; les failles à instruire avant exposition sont listées dans `docs/mise-en-production-mvp-local.md`.
