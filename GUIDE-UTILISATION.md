# Guide d'utilisation — Application Gestion Comptable

**Application comptable SaaS pour TPE/PME françaises — Vision expert-comptable**

| | |
|---|---|
| **Version du guide** | 1.0 |
| **Public** | Dirigeants, comptables internes de TPE/PME, experts-comptables externes |
| **Types de société pris en charge** | Société numérique (commerciale / prestations de services) et SCI |

---

## 1. Présentation de l'application

L'application **Gestion Comptable** est une solution SaaS complète destinée aux TPE/PME françaises. Elle permet de tenir la comptabilité complète selon le Plan Comptable Général (PCG), de piloter la conformité fiscale de bout en bout et de gérer les connexions bancaires avec récupération automatique des justificatifs.

### Principes directeurs

- **Vision expert-comptable** : l'utilisateur maîtrise la technique comptable (affectation des comptes, opérations diverses, états financiers).
- **Piste d'audit complète** : chaque écriture est tracée (origine, horodatage, empreinte SHA-256 chaînée).
- **Écriture validée = non modifiable** : la seule correction possible est une écriture d'OD inverse.
- **Aide à la saisie IA à la demande** : l'IA ne pré-remplit jamais automatiquement ; elle est déclenchée par une puce « IA ».
- **Accessibilité RGAA v4.1.2 niveau AA** : navigation clavier complète, contrastes conformes, compatibilité lecteurs d'écran.
- **4 visuels saisonniers** : Hiver « Iceberg » (défaut), Printemps, Été, Automne — bascule automatique selon la date du jour, avec sélecteur manuel en haut à droite de chaque page.

---

## 2. Prérequis et démarrage

### 2.1 Prérequis techniques

| Composant | Version / détail |
|---|---|
| Node.js | 26+ |
| Base de données | SQLite (démo local) — compatible PostgreSQL en production |
| Navigateur | Récent, compatible WCAG 2.1 |

### 2.2 Installation et lancement

```bash
# 1. API (terminal 1)
cd app/api
npm install
npx prisma generate
npx prisma db push
npm run prisma:seed      # crée la société démo, l'exercice 2026, le PCG 2026
npm run dev              # démarre l'API sur http://127.0.0.1:5060

# 2. Front (terminal 2)
cd app/web
npm install
npx ng serve --proxy-config proxy.conf.json   # http://localhost:4200 (proxy /api → 5060)
```

### 2.3 Compte de démonstration

| Champ | Valeur |
|---|---|
| E-mail | `demo@compta.local` |
| Mot de passe | `demo1234` |

> En production, chaque utilisateur dispose de son propre compte avec des droits définis (saisie / validation / clôture) et éventuellement une authentification à deux facteurs (2FA TOTP).

---

## 3. Connexion et sécurité

### 3.1 Connexion

1. Ouvrez l'application dans votre navigateur (`http://localhost:4200` en local).
2. Saisissez votre **e-mail** et votre **mot de passe**.
3. Si la 2FA est activée sur votre compte, saisissez le code TOTP généré par votre application d'authentification.

### 3.2 Rôles et droits

| Rôle | Droits |
|---|---|
| **Saisie** | Saisir des écritures, déposer des pièces — ne peut pas valider ses propres écritures |
| **Validation** | Valider les écritures saisies par d'autres utilisateurs |
| **Clôture** | Clôturer un exercice, verrouiller, exporter les états définitifs |

### 3.3 Sécurité

- Mots de passe chiffrés (Argon2id), authentification JWT.
- Chiffrement AES-256-GCM au repos pour les clés API stockées dans la Configuration.
- **Aucune clé API n'est codée en dur** dans l'application ni dans la documentation : elles sont saisies par l'utilisateur dans l'espace Configuration.

---

## 4. Navigation générale

L'interface est organisée autour d'une **barre latérale de navigation fixe** (fond blanc, icônes fines) donnant accès aux 13 écrans principaux :

```text
├── Tableau de bord
├── Écritures (liste)
├── Saisie d'écriture (formulaire)
├── Affectation bancaire
├── Balance
├── Opérations diverses (OD)
├── États comptables
├── Banque (connexion & synchronisation)
├── Factures clients
├── Facturation électronique (FE)
├── TVA
├── EDI fiscal
├── Configuration
└── Accessibilité (déclaration)
```

**Éléments transverses :**

- **Fil d'Ariane** en haut de chaque écran pour vous situer.
- **Sélecteur de thème** en haut à droite : Auto (saison du jour), Hiver, Printemps, Été, Automne.
- **Skip link** « Aller au contenu principal » pour la navigation clavier.
- Badges visuels : pastille ambrée « Débit », pastille vert d'eau « Crédit », codes comptables en police monospace dans une puce bleu pâle.

---

## 5. Modules fonctionnels détaillés

### 5.1 Tableau de bord

Vue d'ensemble de la société : indicateurs clés (trésorerie, créances en retard, dettes, chiffre d'affaires), raccourcis vers les actions fréquentes, alertes (rappels fiscaux, consentements bancaires à renouveler, écarts de rapprochement).

### 5.2 Écritures et saisie d'écriture

- **Liste des écritures** : filtrez par journal (banque, caisse, achats, ventes, OD), par date, par statut (brouillon / validée), par montant.
- **Saisie d'une écriture** : choisissez le journal, la date, le libellé, puis ajoutez les lignes (compte PCG, auxiliaire tiers éventuel, débit, crédit, ventilation TVA). L'écriture doit être **équilibrée** (total débit = total crédit) avant validation.
- **Piste d'audit** : chaque écriture validée reçoit une empreinte SHA-256 chaînée et devient non modifiable.
- **Correction** : pour corriger une écriture validée, créez une **OD inverse**.

### 5.3 Affectation des écritures bancaires (écran expert)

Écran central pour le traitement quotidien des flux bancaires :

1. **Liste des flux importés** (non encore affectés), avec filtres (date, montant, tiers, statut).
2. Pour chaque ligne : sélectionnez le **compte PCG**, l'**auxiliaire tiers** (client 41x / fournisseur 40x), la **ventilation TVA** ligne à ligne.
3. **Pièce justificative** : rattachable directement sur la ligne (si déjà rapatriée automatiquement, elle est proposée).
4. **Puce « IA »** (à la demande) : propose compte, auxiliaire et ventilation TVA, appuyée sur le **guide de comptabilité interne** de la société et l'historique des affectations similaires. Le pré-remplissage est non bloquant.
5. **Saisie rapide** : favoris de comptes, raccourcis clavier, contrepartie automatique sur le compte banque (512).
6. **Brouillard / en attente** : les écritures non validées restent en zone brouillon avec filtres et lettrage bancaire.

**Affectation groupée multi-lignes :**

- Bouton **« IA — Même fournisseur, créancier ou client »** : sélectionne en une fois toutes les écritures d'un même tiers.
- Bouton **« Suggérer l'affectation »** : à partir d'un document déposé (tableau d'amortissement, échéancier), l'IA propose la ventilation propre à chaque ligne (ex. principal vs intérêts mois par mois).
- Validation en **un seul acte** pour toutes les lignes sélectionnées.

> **Temps cible** : affecter une écriture bancaire avec sa pièce rattachée en moins de 30 secondes.

### 5.4 Banque — Connexion et synchronisation

- **Connexion PSD2** : liaison sécurisée du compte professionnel via un agrégateur open banking (authentification forte SCA, consentement renouvelable tous les 90 jours avec rappels, multi-comptes et multi-banques).
- **Synchronisation manuelle** : sélectionnez le compte à synchroniser et déclenchez la synchronisation (en complément du rafraîchissement quotidien automatique).
- **Sélection d'année** : seules les écritures de l'année choisie sont chargées.
- **Mode dégradé** : à défaut de connexion PSD2, déposez l'**export comptable annualisé** de votre banque (CSV, OFX ou QIF) dans l'encart glisser-déposer dédié. Contrôle anti-doublon renforcé (comparaison avec les flux et les écritures déjà en base).
- **Justificatifs** : encarts glisser-déposer pour déposer manuellement relevés bancaires, factures extraites et autres justificatifs (PDF, images, photo mobile), avec détection de doublon par empreinte et indexation OCR.
- **Rapprochement à trois temps** : flux bancaire + pièce justificative + écriture comptable, avec alerte en cas d'écart.

### 5.5 Opérations diverses (OD)

- **OD libre** : saisie multi-lignes dans le journal OD, équilibrage débit/crédit contrôlé en temps réel.
- **OD récurrentes** : modèles (abonnements, salaires, amortissements, dotations) générés périodiquement, modifiables avant validation.
- **OD de régularisation guidées** : charges/produits constatés d'avance (486/487), factures non parvenues / à établir (4181/4187, 4481/4487), régularisation TVA (4458).
- **Puce IA** disponible sur le formulaire OD (pré-remplissage non bloquant).

### 5.6 Balance et états comptables

- **Balance générale** et **balance auxiliaire** (clients, fournisseurs).
- **Grand livre**, **livre-journal**, **brouillard**.
- **Compte de résultat**, **bilan**, **SIG** (Soldes Intermédiaires de Gestion).
- **Comparaison pluriannuelle** : comparez l'exercice en cours (N) avec un ou plusieurs exercices passés (N-1, N-2…) sur les postes du bilan, du compte de résultat et les SIG, avec variations calculées.
- **Exports** : FEC conforme (NF Z 42-020 / NF 20306), CSV, PDF.

### 5.7 Clôture et historique des exercices

- **Clôture guidée** : rapprochement bancaire final, inventaire, écritures d'inventaire, constatation de l'impôt sur les sociétés (ex. D 695 / C 444), états financiers, affectation du résultat, report à nouveau automatique.
- **Verrouillage d'exercice** : avec dérogation tracée (qui, quand, pourquoi).
- **Historique** : tous les exercices clôturés restent consultables à tout moment (bilan, compte de résultat, balance, grand livre).
- **Export par exercice** : FEC, PDF, tableur.

### 5.8 Facturation clients

- Devis, factures, avoirs, relances.
- Factures fournisseurs avec OCR.
- Si la TVA est activée pour la société, les factures intègrent automatiquement la TVA et les mentions obligatoires.

### 5.9 Facturation électronique (FE)

- Connexion à la **plateforme publique de facturation** (PPF/PDP).
- **Émission** : génération des factures au format attendu, dépôt, suivi du cycle de vie (déposée → rejetée / lue / acceptée).
- **Réception** : import des factures fournisseurs électroniques directement dans le flux d'affectation.
- **Tableau de conformité** : statut d'envoi par facture, relances sur rejets.
- Contrôles avant émission : SIREN/SIRET, TVA, mentions obligatoires.

### 5.10 TVA

- **Paramètre société** : assujetti / non assujetti / franchise en base (art. 293 B CGI).
- **Mode TVA désactivé** : aucune ventilation TVA demandée à la saisie, factures sans TVA avec mention appropriée, aucune déclaration générée. La désactivation se propage de bout en bout (saisie, factures, déclarations, EDI).
- **Réactivation** possible avec prise d'effet à la date choisie.
- **Déclarations** : CA3 / CA12 selon le régime (réel normal / réel simplifié), générées depuis la comptabilité.
- Cas particuliers gérés : TVA partiellement déductible, autoliquidation, acomptes.

### 5.11 EDI fiscal (télétransmission annuelle)

- **Formulaires transmis** selon le type de société :
  - Société numérique : liasse 2050-2059 (réel normal) ou 2033 (simplifié), déclaration 2065 (IS) ou 2035/2042 (IR), annexes 2058-A à 2058-G, acomptes/rectificatives 2065-ASR.
  - SCI : liasse 2072 (+ 2050-SD) à l'IS, ou déclaration 2044 à l'IR.
- **Génération automatique** depuis la comptabilité de l'exercice clôturé (aucune ressaisie).
- **Contrôles de cohérence** avant émission : total bilan, résultat, réintégrations/déductions, zones obligatoires.
- **Télédéclaration + télépaiement** : accusé de réception, suivi du statut (déposée, acceptée, rejetée), archivage des accusés.
- **Mode dégradé** : export EDI standard et/ou PDF téléversable manuellement.
- **Calendrier fiscal** : rappels automatiques (déclaration de résultats dans les 3 mois de la clôture, échéances TVA).
- **Circuit de validation** expert-comptable avant envoi.

### 5.12 Configuration

Espace central pour le paramétrage de la société et des services externes :

- **Paramètres société** : dénomination, SIREN, forme juridique, régime fiscal (IS/IR), régime de TVA, **type de société** (société numérique / SCI), date d'ouverture de l'exercice, plan de comptes, guide de comptabilité interne, seuil d'immobilisation.
- **Clés API** (saisie masquée, chiffrées au repos, jamais journalisées en clair) :
  - Clé API **IA** (obligatoire pour l'assistant de saisie).
  - Clés API **facturation électronique** (PPF/PDP).
  - Identifiants **administration fiscale** (passerelle EDI).
  - Clés API **agrégation bancaire** (open banking).
- **Normes applicables affichées** selon le type de société (PCG, FEC, conservation 10 ans, liasses, CA3/CA12, art. 293 B CGI).

### 5.13 Accessibilité

- **Déclaration d'accessibilité** publiée et tenue à jour (état de conformité RGAA v4.1.2 niveau AA, date d'évaluation, contact pour signaler un problème).
- Rappel des engagements : contrastes ≥ 4,5:1 (texte) / ≥ 3:1 (composants), navigation clavier complète avec focus visible, deux systèmes de navigation (menu + fil d'Ariane), formulaires étiquetés, tableaux scopés, compatibilité lecteurs d'écran, zoom 200 % sans perte de contenu.

---

## 6. Parcours utilisateur type

### 6.1 Onboarding (première utilisation)

1. Créez la société : dénomination, SIREN, forme juridique, régime fiscal (IS ou IR), régime de TVA.
2. Choisissez le type de société (**numérique** ou **SCI**).
3. Sélectionnez l'exercice de travail.
4. Importez ou paramétrez le plan de comptes et le guide de comptabilité interne.
5. Dans **Configuration**, saisissez les clés API nécessaires (IA obligatoire, banque, FE, EDI selon vos besoins).

### 6.2 Journée type

1. **Synchronisez le compte bancaire** (écran Banque) ou vérifiez le rafraîchissement automatique.
2. Rendez-vous dans **Affectation bancaire** : traitez les flux un par un (ou en groupe avec les boutons IA).
3. Utilisez la **puce IA** si besoin pour pré-remplir compte, auxiliaire, TVA.
4. Validez les écritures générées.
5. Saisissez les **OD** du jour (récurrentes ou libres) dans le module OD.
6. Consultez le **tableau de bord** pour suivre la trésorerie et les alertes.

### 6.3 Clôture d'exercice

1. Lancez la **clôture guidée** (écritures d'inventaire, constatation de l'IS, états financiers).
2. Vérifiez le rapprochement bancaire final et traitez les écarts.
3. Validez les états (bilan, compte de résultat, balance).
4. Verrouillez l'exercice (report à nouveau automatique).
5. Exportez le **FEC**, le PDF et le tableur pour archivage (conservation 10 ans).
6. Générez et télétransmettez la **liasse fiscale** par EDI, archivez l'accusé de réception.

---

## 7. Bonnes pratiques

| Bonne pratique | Pourquoi |
|---|---|
| Validez vos écritures régulièrement | Une écriture validée est non modifiable ; corriger tôt évite les OD inverses |
| Rattachez systématiquement les pièces justificatives | Conservation 10 ans, rapprochement à trois temps, piste d'audit |
| Renouvelez le consentement bancaire avant 90 jours | Évite la rupture du flux automatique |
| Utilisez le guide de comptabilité interne | L'IA s'appuie dessus pour des suggestions conformes à votre société |
| Vérifiez les taux et formulaires fiscaux chaque année | Le guide interne est un document de travail ; la validation finale relève de l'expert-comptable |
| Activez la 2FA sur votre compte | Sécurité renforcée (RGPD, authentification forte) |
| Exportez le FEC à chaque clôture | Conformité art. L.47 A LPF, NF Z 42-020 / NF 20306 |

---

## 8. Dépannage et mode dégradé

| Situation | Solution |
|---|---|
| La connexion bancaire PSD2 échoue | Utilisez le mode dégradé : déposez l'export CSV/OFX/QIF de votre banque dans l'encart dédié |
| Un justificatif n'est pas rapatrié automatiquement | Déposez-le manuellement (glisser-déposer ou photo mobile) ; détection de doublon par empreinte |
| La plateforme de facturation électronique est indisponible | Exportez la facture en PDF et téléversez-la manuellement sur le portail |
| L'EDI fiscal n'est pas joignable | Exportez l'EDI standard ou le PDF et téléversez manuellement sur l'espace professionnel des impôts |
| Le consentement SCA a expiré (> 90 jours) | Reconnectez le compte bancaire depuis l'écran Banque (reconnexion simplifiée) |
| Une écriture validée contient une erreur | Créez une OD inverse (seule correction autorisée, traçabilité complète) |
| L'IA ne suggère rien | Vérifiez que la clé API IA est renseignée dans Configuration ; l'IA reste une aide à la demande, jamais bloquante |

---

## 9. Raccourcis et astuces

- **Navigation clavier complète** : utilisez `Tab` pour parcourir, `Entrée` pour activer, le skip link pour aller directement au contenu principal.
- **Focus visible** : anneau de 3 px autour de l'élément actif.
- **Zoom 200 %** : l'interface reste utilisable sans perte de contenu.
- **Thème saisonnier** : laissez « Auto » ou forcez un visuel via le sélecteur en haut à droite (choix persisté).
- **Contrepartie automatique 512** : en saisie rapide bancaire, la contrepartie sur le compte banque est proposée par défaut.

---

## 10. Support et conformité

- **Déclaration d'accessibilité** : consultez l'écran Accessibilité pour l'état de conformité RGAA v4.1.2 AA et le contact en cas de problème.
- **Conservation** : écritures et pièces conservées 10 ans (art. L.123-22 C. com.).
- **RGPD** : données chiffrées, hébergement UE, gestion des consentements.
- **Normes** : PCG (ANC n° 2014-03 modifié), FEC (NF Z 42-020 / NF 20306), facturation électronique (art. 289 CGI), TVA (CGI).

---

*Guide rédigé à partir du cahier des charges, des spécifications fonctionnelles détaillées (v1.1) et du README du projet. Pour toute question, référez-vous à la documentation du dépôt ou à l'espace Configuration de l'application.*
