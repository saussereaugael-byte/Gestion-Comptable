# Gestion-Comptable

Application comptable SaaS destinée aux **TPE/PME françaises**, conçue selon une **vision expert-comptable** : l'utilisateur maîtrise la technique comptable (affectation des comptes, opérations diverses, états financiers) et pilote la conformité fiscale de bout en bout.

Le cahier des charges complet est dans [`cahier-des-charges.md`](cahier-des-charges.md).

## Public cible

- **Utilisateur principal** : dirigeant ou comptable interne de TPE/PME, avec des compétences comptables
- **Utilisateur secondaire** : expert-comptable externe collaborant sur les dossiers
- **Autres profils** : collaborateurs à droits restreints (saisie, lecture)

Deux **types de société** sont pris en charge et pilotent les formulaires, états et contrôles proposés :

- **Société numérique** (commerciale / prestations de services) : liasse 2050-2059 (réel normal) ou 2033 (simplifié), déclarations 2065 (IS) ou 2035/2042 (IR), TVA CA3/CA12, compte de résultat par nature avec SIG
- **SCI** : liasse 2072 à l'IS ou déclaration 2044 à l'IR, TVA selon le type de location, comptes spécifiques et inventaire des biens détenus

## Fonctionnalités

### Socle comptable (P1 — MVP)

- Plan comptable PCG modifiable, comptes auxiliaires clients/fournisseurs
- Journaux banque, caisse, achats, ventes, OD ; états : balance, grand livre, journaux, brouillard
- Piste d'audit : origine de chaque écriture tracée (saisie, règle automatique, flux bancaire, OD, EDI), horodatage, empreinte
- Droits et rôles saisie / validation / clôture (auto-validation autorisée et tracée) ; écran Écritures : compte affecté + sens D/C, filtres fournisseur/compte/année, sélection multiple + **validation en masse**, dévalidation unitaire, **correction d'une écriture** (brouillard modifiable, validée corrigée par OD inverse) ; filtres conservés à l'édition d'une écriture

### Affectation des écritures bancaires (P1)

- Vue saisie expert : affectation compte par compte, auxiliaire tiers, ventilation TVA, pièce justificative rattachable sur la ligne (jusqu'à **25 Mo** par fichier)
- **Affectation manuelle libre** : éditeur de répartition ligne à ligne avec contrepartie 512 automatique, et **sélecteur de compte en pop-up** filtrable au clavier (texte, ↑/↓, Entrée)
- **Validation groupée** : plusieurs flux d'un même fournisseur/client affectés en une fois ; **correction d'affectation** possible (OD inverse si validée, retour en brouillard sinon)
- Règles d'affectation automatique (libellé, montant, tiers, fréquence) avec validation manuelle possible
- Aide à la saisie par IA **à la demande uniquement** (bouton « IA », pré-remplissage non bloquant, **hors chemin critique**)
- Brouillon, filtres (statut, fournisseur/client, **année**), lettrage bancaire, saisie rapide (favoris, raccourcis clavier, contrepartie automatique 512)

### Banque et pièces justificatives (P1)

- Connexion PSD2 sécurisée (type Powens/Bridge) : authentification forte (SCA), renouvellement du consentement tous les 90 jours, multi-comptes et multi-banques, rafraîchissement quotidien
- Rapatriement automatique des justificatifs déposés sur l'espace bancaire (avis d'opération, SWIFT, prélèvements, talons de chèques, RIB, contrats de crédit) et rattachement automatique à l'écriture correspondante
- Rapprochement à trois temps : flux bancaire + pièce + écriture, avec alerte en cas d'écart
- Mode dégradé : import CSV annuel ou dépôt manuel (glisser-déposer, photo mobile), détection de doublons par empreinte, indexation OCR

### Opérations diverses (P1)

- OD libres multi-lignes avec contrôle d'équilibre, OD récurrentes générées périodiquement, OD de régularisation (CCA/PCA, FNP/FEC, TVA)
- **PCA** : produits courants pré-remplis en **7611** ; encaissements de janvier de PCA N-1 : **D 512 / C 487** ; constatation à la clôture N-1 : **D 487 / C 7611**

### Historique des exercices (P1)

- Exercices clôturés archivés et consultables à tout moment (bilan, compte de résultat, balance, grand livre)
- **Filtre par année** sur les états et les écrans Écritures / Affectation (années passées proposées même sans exercice formel) ; la comptabilisation d'un exercice est **limitée par défaut à son année** — les écritures d'années passées (ex. 2022) restent consultables via le filtre année ; **drill-down** clic sur un montant du CR → Écritures préfiltrées (compte + année)
- Comparaison pluriannuelle N / N-1 / N-2… (exercices et années passées) avec variations calculées (bilan, compte de résultat, SIG)
- Clôture guidée : report à nouveau, verrouillage d'exercice, exports FEC / PDF / tableur par exercice

### Tableau de bord (P1)

- Cartes trésorerie (512), CA, créances 411, dettes 401/421, flux en attente, alertes SCA, bouton **« ↻ Rafraîchir »**
- **3 graphiques SVG natifs** (sans dépendance) : courbe mensuelle du solde cumulé du 512, donut de la répartition des charges par poste, barres groupées CA / charges / résultat **N vs N-1**

### Conformité fiscale (P2)

- **Facturation électronique** via la plateforme de l'État (PPF/PDP) : émission, réception, suivi du cycle de vie, tableau de conformité
- **TVA activable / désactivable** par société (assujetti, non assujetti, franchise en base — art. 293 B CGI) : saisie, factures et déclarations s'adaptent automatiquement ; CA3/CA12
- **Télétransmission EDI** des formulaires fiscaux annuels (liasse 2050-2059 ou 2033, 2065, 2035/2042, annexes 2058-A à 2058-G, 2072) générés depuis l'exercice clôturé, avec contrôles de cohérence, accusés de réception archivés et rappels de calendrier

## Conformité et normes

- **PCG** (règlement ANC n° 2014-03 modifié) et export **FEC** conforme (art. L.47 A LPF ; NF Z 42-020 / NF 20306)
- **Conservation 10 ans** des écritures et pièces (art. L.123-22 C. com.)
- **Facturation électronique** (art. 289 CGI, réforme 2026-2027) et **TVA** (CGI)
- **RGPD**, chiffrement, hébergement UE, authentification forte
- **Accessibilité RGAA v4.1.2 niveau AA** : contrastes, navigation clavier complète, compatibilité lecteurs d'écran, déclaration d'accessibilité publiée

## Architecture

- **API** — Node.js + TypeScript + Express + Prisma (`app/api/`) : auth JWT (Argon2id) avec 2FA TOTP optionnelle, rôles SAISIE/VALIDATION/CLOTURE, écritures multi-lignes à empreinte SHA-256 chaînée, exports FEC/CSV/PDF, connecteurs bancaires, TVA, facturation électronique, EDI ; tests Vitest + Supertest
- **Front** — Angular 18 standalone (`app/web/`) : 21 écrans (routes), thème clair/sombre et visuels saisonniers, conforme RGAA (cf. `docs/indicateurs.md`)
- **Base de données** — SQLite en local (démo), schéma compatible PostgreSQL pour la production
- **Déploiement** — `docker-compose.yml` (API sur `127.0.0.1:5060` derrière le portail « accueil », voir `docs/hebergement-serveur-accueil.md`) et CI GitHub Actions (`.github/workflows/ci.yml`)

## Organisation du dépôt

```text
├── cahier-des-charges.md                         # CDC — vision, exigences, priorités
├── specifications-fonctionnelles-detaillees.md  # spécifications fonctionnelles (SFD)
├── app/                                          # application
│   ├── api/                                      # API Node.js / Express / Prisma
│   ├── web/                                      # front Angular 18
│   └── docker-compose.yml                        # déploiement local
├── docs/                                         # STD, plan de tests, hébergement
├── maquettes/                                    # 18 maquettes HTML (17 numérotées + index)
└── .github/workflows/ci.yml                      # CI
```

## Démarrage rapide

Le détail (variables d'environnement, seed, tests) est dans [`app/README.md`](app/README.md). En résumé :

```bash
# API
cd app/api
npm install
npx prisma generate
npx prisma db push
npm run prisma:seed   # société démo, exercice 2026, PCG 2026, demo@compta.local / demo1234
npm test
npm run dev           # http://127.0.0.1:5060

# Front (dans un autre terminal)
cd app/web
npm install
npx ng serve --proxy-config proxy.conf.json   # http://localhost:4200, proxy /api -> 5060
```

## Feuille de route

| Priorité | Modules |
| --- | --- |
| P1 — MVP | Socle comptable, affectation bancaire, OD, historique des exercices, connexion bancaire + justificatifs |
| P2 | Facturation électronique (plateforme de l'État), TVA activable/désactivable, EDI fiscal annuel |
| P3 | Notes de frais, tableaux de bord avancés, espace collaboratif étendu |
