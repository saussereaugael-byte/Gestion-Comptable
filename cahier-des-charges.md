# Cahier des charges — Application comptable TPE/PME (vision expert-comptable)

## 1. Présentation du projet

### 1.1 Objet

Développer une application comptable SaaS destinée aux TPE/PME françaises, conçue selon une **vision expert-comptable** : l'utilisateur maîtrise la technique comptable (affectation des comptes, OD, états financiers) et pilote la conformité fiscale de bout en bout.

### 1.2 Cibles utilisateurs

- **Utilisateur unique en déploiement local** (premier usage) : l'application tourne sur son propre serveur local avec base de données locale, exposée sur le web via un tunnel HTTPS sécurisé (voir §1.5).
- **Utilisateur principal** : dirigeant ou comptable interne de TPE/PME ayant des compétences comptables
- **Utilisateur secondaire** : expert-comptable externe collaborant sur les dossiers
- **Administrateur** : valide (ou refuse) les demandes d'habilitation des nouveaux utilisateurs, en étant notifié des demandes en attente
- **Autres profils** : collaborateurs avec droits restreints (saisie, lecture)

### 1.3 Périmètre général

Tenue comptable complète, connexions bancaires avec récupération automatique des justificatifs, facturation électronique (plateforme de l'État), télétransmission EDI des formulaires fiscaux annuels, gestion TVA activable/désactivable par société.

### 1.4 Normes applicables et type de société

L'application se conforme aux **normes comptables françaises** : PCG (règlement ANC n° 2014-03 modifié), piste d'audit et export FEC (art. L.47 A LPF ; NF Z 42-020 / NF 20306), conservation 10 ans (art. L.123-22 C. com.), facturation électronique (art. 289 CGI, réforme 2026-2027), TVA (CGI, dont art. 293 B pour la franchise en base), et au **RGAA v4.1.2 niveau AA** pour l'accessibilité numérique (déclaration d'accessibilité publiée, contrastes, navigation clavier, compatibilité lecteurs d'écran).

Un paramètre **type de société** est sélectionnable par société :

- **Société numérique** (commerciale / prestations de services) : liasse 2050-2059 (réel normal IS) ou 2033 (simplifié), déclaration 2065 (IS) ou 2035/2042 (IR), TVA CA3/CA12, compte de résultat par nature avec SIG.
- **SCI** : à l'IS, liasse 2072 (+ 2050-SD) ; à l'IR (transparence), déclaration 2044 des revenus fonciers ; TVA selon le type de location (nue : non assujettie ; meublée : assujettie) ; comptes spécifiques 26/27 (titres de SCI), 61/70 (loyers), inventaire des biens détenus.

Le type de société pilote les formulaires EDI proposés, les états et les contrôles de cohérence.

### 1.5 Modes de déploiement

Deux modes, **mêmes fonctionnalités** ; le mode de déploiement est un paramètre d'installation, pas une branche de code.

- **Local mono-utilisateur (premier déploiement)** : serveur local, base de données **SQLite locale**, service derrière le portail « accueil » (filtrage VPN) **et/ou** exposition sur le web par **tunnel HTTPS** (ex. Cloudflare Tunnel, ngrok ou équivalent) pointant sur le serveur local — HTTPS obligatoire de bout en bout, certificat géré par le tunnel.
- **Sécurité identique en local et en exposé** : authentification JWT + **2FA TOTP obligatoires**, mots de passe Argon2id, cookies HttpOnly, clés API chiffrées au repos (AES-256-GCM), **aucun secret commité**, **sauvegardes chiffrées de la base** sur disque externe.
- **SaaS multi-sociétés (cible)** : hébergement UE, PostgreSQL, multi-sociétés, tel que décrit au reste du présent cahier des charges.

---

## 2. Exigences fonctionnelles

### 2.1 Socle comptable

- Plan comptable PCG modifiable, comptes auxiliaires clients/fournisseurs
- Journaux : banque, caisse, achats, ventes, OD
- États comptables : balance, grand livre, journaux, brouillard
- Piste d'audit : origine de chaque écriture tracée (saisie manuelle, règle automatique, flux bancaire, OD, EDI), horodatage, empreinte
- Droits et rôles : saisie / validation / clôture

### 2.2 Affectation comptable des écritures bancaires

**Priorité 1**

- Vue saisie expert : liste des flux bancaires importés, affectation compte par compte, auxiliaire tiers, ventilation TVA
- Règles d'affectation automatique : par libellé, montant, tiers, fréquence, avec validation manuelle possible
- Aide à la saisie : analyse sémantique (IA) du libellé, historique des affectations similaires — **déclenchée uniquement par une puce « IA » à la demande, jamais automatiquement** (pré-remplissage non bloquant)
- Latitude utilisateur : sur chaque écriture, corriger, modifier ou créer l'affectation (compte, auxiliaire, ventilation TVA) et déposer une pièce jointe quand celle-ci n'est pas déjà présente
- **Affectation manuelle libre** : éditeur de répartition ligne à ligne (compte, libellé, débit/crédit) avec contrepartie banque (512) automatique ; **sélecteur de compte en pop-up** filtrable au clavier (saisie texte, ↑/↓ pour naviguer, Entrée pour choisir l'occurrence unique ou présélectionnée)
- **Validation groupée** : sélection de plusieurs flux d'un même fournisseur/client et affectation comptable en une seule fois
- **Correction d'affectation après validation** : l'écriture validée est corrigée par OD inverse (annulation tracée) ; une écriture encore en brouillard repasse modifiable sans OD
- Zone brouillard / en attente avant validation, filtres (statut, fournisseur/client, année), lettrage banque
- Saisie rapide : favoris de comptes, comptes fréquents, raccourcis clavier, contrepartie automatique (512)
- Rattachement d'une pièce justificative directement sur la ligne bancaire (**jusqu'à 25 Mo par fichier**)

### 2.3 Opérations diverses (OD)

**Priorité 1**

- Saisie d'OD libre : journal OD, multi-lignes, équilibrage débit/crédit contrôlé
- OD récurrentes : modèles (abonnements, salaires, amortissements), génération périodique
- OD de régularisation : charges et produits constatés d'avance, FNP/FEC, régularisation TVA
- **Extourne guidé depuis l'écran Écritures** : une ou plusieurs écritures sélectionnées + clic sur « + Nouvelle écriture » → le formulaire d'OD s'ouvre vierge et affiche à droite, en lecture seule, le tableau de chaque écriture à extourner (structure identique) pour guider la régularisation d'une CCA/PCA/FNP/FEC (486/487/4181/4187…) vers la charge ou le produit de l'année concernée — une seule OD multi-lignes peut extourner plusieurs écritures
- **Produits constatés d'avance (PCA)** : produits courants pré-remplis au compte **7611** ; encaissements de janvier correspondant à des PCA de l'exercice passé : **D 512 / C 487** ; constatation à la clôture N-1 : **D 487 / C 7611**
- Écriture validée non modifiable ; annulation uniquement par OD inverse (traçabilité)
- Affectation analytique éventuelle par ligne

### 2.4 Historique des états financiers

**Priorité 1**

- Archivage des exercices clôturés : bilan, compte de résultat, balance, grand livre consultables à tout moment
- **Filtre par année** sur les états et les écrans Écritures / Affectation : les années passées constatées dans les écritures (ex. 2022) sont proposées même sans exercice formel dédié ; la comptabilisation d'un exercice (balance, compte de résultat, bilan, SIG) est **limitée par défaut à l'année de l'exercice** — une écriture datée d'une année passée n'est pas comptabilisée dans l'exercice en cours, elle reste consultable via le filtre année
- **Drill-down** : clic sur un montant du compte de résultat → écran Écritures préfiltré (compte + année)
- Comparaison pluriannuelle : page de comparaison dédiée affichant par défaut l'année en cours (N) et permettant de comparer avec un ou N exercices passés sélectionnés (N-1, N-2…, y compris les années passées sans exercice formel), postes du bilan, du compte de résultat et SIG, avec variations calculées
- Report à nouveau et à-nouveaux automatiques à la clôture
- Verrouillage d'exercice avec dérogation tracée
- Export par exercice : FEC, PDF, tableur

### 2.5 Connexion bancaire et récupération des justificatifs

**Priorité 1**

#### Connexion des comptes

- Connexion de **n'importe quel compte bancaire, quel que soit l'établissement hébergeur**, via un **intégrateur bancaire universel multi-établissements** (ex. **EnableBanking**, ou équivalent Powens/Bridge/Tink) : catalogue des banques supportées par l'intégrateur (tous les établissements PSD2 français et européens), sélection de la banque puis **consentement SCA standardisé** ; couche d'adaptation **provider-agnostic** — URL de l'API de l'intégrateur et clé API **configurables et chiffrées au repos**, aucune valeur codée en dur. Les connecteurs **natifs Qonto/Shine** (clés API, ou OAuth2 par redirection pour Shine) restent disponibles en complément.
- Authentification forte (SCA) : consentement, renouvellement tous les 90 jours, rappels avant expiration
- Multi-comptes et multi-banques par société, rafraîchissement automatique quotidien
- Historique à l'import : jusqu'à 90 jours (PSD2), plus profond via flux PFP selon la banque
- Gestion des doublons et mises à jour de statut

#### Synchronisation du compte bancaire

- Écran dédié : l'utilisateur **sélectionne le compte bancaire à synchroniser** et déclenche la synchronisation manuellement (en complément du rafraîchissement automatique quotidien)
- Mode dégradé : à défaut de connexion PSD2, chargement des **exports comptables annualisés au format CSV** (date, libellé, débit, crédit, référence) avec contrôle de doublons
- **Mode dégradé universel** : quel que soit l'établissement, à défaut de connexion via l'intégrateur, chargement de l'export CSV/OFX/QIF annualisé et repli par chargement IA — inchangés.
- **Repli par chargement IA** : si la connexion directe vers Shine n'est pas opérationnelle, chargement IA via le **connecteur Shine présent sur Mistral Studio**, capable de rapatrier toutes les écritures bancaires d'une année
- **Sélection d'une année** sur l'écran de connexion bancaire : si une année est sélectionnée, seules les écritures bancaires relatives à cette année sont chargées
- **Encart glisser-déposer de documents** sur l'écran bancaire : dépôt manuel de justificatifs (PDF, images, photo mobile), détection de doublon par empreinte, indexation OCR

#### Récupération automatique des pièces justificatives

- Rapatriement automatique des justificatifs déposés sur l'espace client de la banque : avis d'opération, SWIFT/virements internationaux, avis de prélèvement, talons de chèques, RIB, contrats de crédit
- Rattachement automatique de chaque pièce à l'écriture bancaire correspondante (référence, date, montant)
- Bac de classement des pièces entrantes, avec rattachement manuel assisté et indexation OCR (montant, tiers, date)
- Rapprochement à trois temps : flux bancaire + pièce justificative + écriture comptable, alerte en cas d'écart — ce rapprochement alimente l'indicateur « justifiée / non justifiée » de l'écriture (voir §2.12)
- Virements internes : rattachement automatique entre comptes de la même société
- Mode dégradé : si la banque ne propose pas l'API de justificatifs, dépôt manuel (glisser-déposer, photo mobile) avec détection de doublon par empreinte
- Conservation des pièces avec l'exercice clôturé (10 ans), origine tracée

### 2.6 Facturation électronique (plateforme de l'État)

**Priorité 2**

- Connexion au portail public de facturation (PPF/PDP), adaptable à l'évolution du calendrier de la réforme
- Émission : génération des factures au format attendu, dépôt, suivi du cycle de vie (déposée, rejetée, lue, acceptée)
- Réception : import direct des factures fournisseurs électroniques dans le flux d'affectation
- Tableau de conformité : statut d'envoi par facture, relances sur rejets
- Contrôles avant émission : SIREN/SIRET, TVA, mentions obligatoires
- Lien avec le volet TVA : cohérence automatique avec le régime de la société

### 2.7 Fiscalité TVA activable / désactivable

**Priorité 2**

- Paramètre société : assujetti / non assujetti / franchise en base
- Mode TVA désactivé : pas de ventilation TVA demandée à la saisie, factures sans TVA avec mention appropriée (ex. « TVA non applicable, art. 293 B du CGI » pour la franchise), pas de déclarations générées
- Réactivation : bascule possible (franchise dépassée, option) avec prise d'effet à la date choisie
- Déclarations : CA3 / CA12 selon régime réel simplifié ou normal
- Cas particuliers : TVA partiellement déductible, autoliquidation, acomptes

### 2.8 Télétransmission EDI des formulaires fiscaux annuels

**Priorité 2**

#### Formulaires transmis

- Liasse fiscale : 2050 à 2059 (réel normal) ou 2033 (réel simplifié)
- Déclaration de résultats : 2065 (IS) ou 2035 (BNC), 2042 (IR)
- Annexes fiscales : 2058-A à 2058-G
- Acomptes et rectificatives : 2065-ASR, dépôt de corrections a posteriori
- Structures à fiscalité propre : 2072 le cas échéant

#### Fonctionnalités

- Génération automatique depuis la comptabilité de l'exercice archivé (pas de ressaisie)
- Contrôles de cohérence avant émission : total bilan, résultat, réintégrations/déductions
- Contrôles de conformité EDI : zones obligatoires, formats de valeurs, nomenclature de l'administration
- Passerelle EDI vers impots.gouv (espace professionnel ou partenaire EDI agréé)
- Télédéclaration + télépaiement : datation, accusé de réception, suivi du statut (déposée, acceptée, rejetée)
- Archivage des dépôts avec accusés de réception conservés
- Mode dégradé : export EDI standard et/ou PDF téléversable manuellement, **et fichier de balance après inventaire pour préremplissage de la liasse sur le portail de l'administration fiscale** (voir subsection « Fichier de balance pour télédéclaration manuelle » ci-dessous)
- Calendrier fiscal : rappels automatiques (déclaration de résultats dans les 3 mois de la clôture, TVA selon régime)
- Circuit de validation expert-comptable de la liasse avant envoi
- Cohérence avec le mode TVA désactivé : pas de génération des formulaires TVA

#### Fichier de balance pour télédéclaration manuelle (portail de l'administration fiscale)

- **Principe** : l'application génère, depuis la **balance après inventaire** de l'exercice clôturé (écritures validées, écritures d'inventaire incluses), un **fichier de balance exportable** destiné au portail de télédéclaration de l'administration fiscale (service en ligne de la liasse fiscale sur impots.gouv.fr, ex-**TELEDEC**) ; le portail **préremplit automatiquement les tableaux comptables** de la liasse (bilan, compte de résultat, immobilisations-amortissements, etc.) à partir de ce fichier — **sans ressaisie**.
- **Formats visés** (aide officielle du portail) : formats de fichier « TELEDEC » des principaux logiciels du marché (Memsoft Oxygène, GTA-Pro) **ou formats TXT / CSV** ; cible prioritaire : un **format pivot TXT/CSV documenté** (séparateur paramétrable, colonnes minimales : numéro de compte, libellé, solde débit, solde crédit), le **mapping comptes PCG → rubriques de liasse étant réalisé par le portail** (pas de table de correspondance à maintenir dans l'application).
- **Dépôt manuel** : l'utilisateur téléverse lui-même le fichier sur l'**espace dédié** du portail, y complète les rubriques non préremplies, valide et envoie la déclaration ; ce mode **ne transmet rien automatiquement** et ne stocke **aucun identifiant du portail**.
- **Contrôles avant export** : exercice clôturé, équilibre débit = crédit de la balance, cohérence avec les états bilan / compte de résultat produits par l'application.
- **Traçabilité** : export horodaté, tracé dans la piste d'audit.
- **Articulation avec l'EDI** : ce mode manuel concrétise le **mode dégradé** (export téléversable) et complète la passerelle EDI-TDFC ; la norme cible pour la transmission par partenaire agréé reste le message **EDIFACT INFENT-DF** du cahier des charges **EDI-TDFC** (volumes I à IV, impots.gouv.fr, rubrique « Partenaire EDI »).
- **Point à valider avant développement** : le layout exact attendu par le portail (ordre des colonnes, format des montants, encodage) et la liste des tableaux effectivement préremplis ne sont pas publiés dans l'aide officielle — à confirmer par essai sur le portail ou auprès de l'assistance avant de figer le format pivot.

### 2.9 Fonctionnalités transverses conservées

- Facturation clients (devis, factures, relances, avoirs) et factures fournisseurs avec OCR
- Espace expert-comptable : collaboration, partage des pièces, validation à distance
- Multi-sociétés, multi-exercices
- Notes de frais
- Tableaux de bord : trésorerie, créances en retard, dettes, CA, **bouton de rafraîchissement** et **graphiques intégrés** (courbe mensuelle de la trésorerie compte 512, répartition des charges par poste, comparaison N / N-1 en barres)

### 2.10 Organisation de la société et droits des utilisateurs

- **Regroupement des informations de l'organisation** : les informations et paramètres de la société, la **consultation du guide de comptabilité interne**, les **normes comptables applicables** et les **droits & rôles** des utilisateurs sont réunis en un seul espace (pas de doublon avec l'espace de configuration des services externes).
- **Récupération automatique sur saisie du SIRET ou SIREN** : à la saisie d'un numéro SIRET (14 chiffres) ou SIREN (9 chiffres), l'application interroge un service public d'identification des entreprises (type API Sirene) et **pré-remplit automatiquement** la dénomination, la forme juridique, l'adresse du siège et les autres informations disponibles ; contrôle de format et de clé du numéro ; **mode dégradé** : saisie manuelle si le service est indisponible.
- **Paramètres de la société** : dénomination, SIREN, forme juridique, régime fiscal (IS/IR), régime de TVA, **type de société** (société numérique / SCI), date d'ouverture de l'exercice, plan de comptes, guide de comptabilité interne, seuil d'immobilisation ; les **normes comptables applicables** correspondantes sont présentées avec ces paramètres.
- **Informations de l'utilisateur actif** : email, rôle (saisie / validation / clôture / administrateur) et société rattachée sont consultables.
- **Accès aux services externes** : les clés API et identifiants des services externes (banque, facturation, EDI, IA) sont configurés via leurs propres paramètres, distincts des informations de l'organisation ; aucune clé n'est codée en dur dans l'application.

### 2.11 Volet authentification et habilitations (P4)

- **Auto-enregistrement** : un nouvel utilisateur peut s'enregistrer lui-même en saisissant son **login, son mot de passe et son email** ; le compte est créé en statut **« en attente de validation »** et l'utilisateur **ne peut pas se connecter** tant que l'administrateur ne l'a pas validé.
- **Validation par l'administrateur** : l'administrateur est **notifié des demandes en attente** (avec leur nombre) ; il peut **valider ou refuser** chaque demande. Une fois validé, l'utilisateur peut se connecter ; en cas de refus, il en est informé.
- **Mot de passe oublié** : l'utilisateur saisit son **adresse email** ; si cette adresse figure bien dans la liste des utilisateurs, un **email de réinitialisation** lui est envoyé (lien avec jeton à usage unique et expiration) lui permettant de définir un nouveau mot de passe.

- **Droits et rôles** : le **dirigeant (rôle CLÔTURE)** voit **tous les utilisateurs rattachés à sa société** (email, rôle, dernière connexion) et peut **modifier lui-même leur rôle** (SAISIE / VALIDATION / CLÔTURE) ; chaque changement est tracé dans la piste d'audit ; un utilisateur ne peut pas modifier son propre rôle ; contrôle serveur : 403 si l'appelant n'a pas le rôle CLÔTURE ou vise un utilisateur d'une autre société.

### 2.12 Justification des écritures et suivi des pièces justificatives

**Priorité 1**

#### Cadre comptable et réglementaire (pratiques attendues)

- **Principe de justification** : toute écriture comptable s'appuie sur une **pièce justificative** (art. L.123-12 C. com. ; règlement ANC n° 2014-03, art. 321-1 et suivants). La pièce doit être **datée**, porter une **référence unique** et permettre de reconstituer l'opération (date, montant, tiers, objet).
- **Deux familles de pièces** : pièces **externes** (factures clients/fournisseurs, relevés et avis bancaires, quittances, contrats, fiches de paie) et pièces **internes** (bordereaux de calcul, tableaux d'amortissement, états de rapprochement) — les deux sont rattachables à une écriture (les OD étant exonérées de l'obligation de justificatif, voir ci-dessous).
- **Conservation 10 ans** (art. L.123-22 C. com.) : la pièce est conservée avec l'exercice auquel elle se rapporte, y compris après clôture ; **origine tracée** (bancaire automatique, dépôt manuel, photo mobile, OCR).
- **Valeur probante de la dématérialisation** : intégrité, authenticité de l'origine et lisibilité garanties (art. A.123-1 et suivants du PCG) ; **empreinte SHA-256** calculée à l'enregistrement (anti-doublon, piste d'audit) ; une pièce déposée n'est jamais modifiée, une nouvelle version constitue une nouvelle pièce.
- **Export FEC** : la référence de la pièce (**PieceRef**) et sa date (**PieceDate**) figurent dans le fichier FEC pour chaque écriture (art. L.47 A LPF ; NF Z 42-020 / NF 20306).
- **Classement** : pièces classées par exercice et par ordre chronologique ; lien **bidirectionnel** pièce ↔ écriture(s) consultable dans les deux sens (depuis l'écriture, voir ses pièces ; depuis une pièce, voir la ou les écritures rattachées — un justificatif peut couvrir plusieurs écritures, voir échéancier ci-dessous).

#### Indicateur « justifiée / non justifiée » par écriture

- **Périmètre** : seules les **écritures issues du compte 512 (journal banque)** sont soumises à l'obligation de justificatif. Chaque écriture concernée porte un **état de justification** : **justifiée** si au moins une pièce est rattachée à l'écriture (ou à l'une de ses lignes), **non justifiée** sinon.
- **Exonération des OD** : les écritures du **journal OD** (opérations diverses) sont **exonérées** de l'obligation de justificatif — il s'agit principalement d'écritures de rééquilibrage comptable ; l'indicateur affiche « exonérée » (une pièce peut toutefois y être rattachée volontairement, sans changer cet état).
- **Exonération des versements d'associés** : une écriture bancaire correspondant à un **versement d'associé** qui in fine intégrera le **compte courant d'associé (455)** (typiquement `D 512 / C 455…`) est également **exonérée** de l'obligation de justificatif. La détection est **automatique** (dès qu'une ligne de l'écriture impute le compte 455) ; si elle ne s'applique pas, l'utilisateur peut **désactiver manuellement l'obligation de justificatif pour l'écriture concernée** (case « Exonérer cette écriture (versement d'associé) » sur l'écran d'affectation, dérogation tracée dans la piste d'audit). L'indicateur affiche alors « **exonérée (versement associé → 455)** ». Ces écritures sont exclues du filtre « non justifiées » et des contrôles à la validation et à la clôture.
- Affiché sur tous les écrans concernés : Écritures (liste et détail), brouillard, affectation bancaire, grand livre, journaux, OD.
- **Filtre « non justifiées »** : par société, exercice/année, journal, période, tiers (fournisseur/client) — hors OD et versements d'associés exonérés.
- Une écriture **validée peut recevoir une pièce a posteriori** : le rattachement ne modifie pas l'écriture (écriture validée immutable), il met à jour l'indicateur et la piste d'audit.

#### Justificatif commun par échéancier (tableau d'amortissement, assurance)

- Un **justificatif commun** — ex. **tableau d'amortissement d'un crédit** ou **contrat d'assurance de type emprunteur** — peut être rattaché à **plusieurs écritures** : chaque ligne d'échéance (remboursement du crédit, prime d'assurance) est justifiée par ce même document (lien one-to-many pièce → écritures).
- L'indicateur de chaque écriture concernée passe **« justifiée »** dès le rattachement du document commun.
- **Échéancier associé** : liste des échéances prévues (date, montant, ventilation intérêts/principal pour un crédit, ou prime pour une assurance) rapprochée des écritures constatées ; alerte en cas d'écart de montant/date ou d'échéance prévue non constatée.
- Le document commun est conservé **10 ans**, empreinte SHA-256 à l'enregistrement ; une nouvelle version (ex. avenant au contrat) constitue une **nouvelle pièce**, rattachable aux échéances restantes.
- Ce mécanisme s'applique aux **écritures du compte 512** concernées (remboursements de crédit, primes d'assurance) ; les OD restent exonérées.

#### Suivi des justificatifs à transmettre

- **Lot de transmission** : regrouper des écritures/pièces à transmettre (ex. dossier transmis à l'expert-comptable, pièces remises lors d'un contrôle fiscal) avec un statut par lot : **à transmettre / transmis / accusé de réception reçu**.
- **Échéancier paramétrable par société** (mensuel, trimestriel, à la clôture de l'exercice) avec rappels et alertes sur les pièces en attente de transmission.
- **Tableau de bord** : compteurs « écritures non justifiées » et « pièces en attente de transmission », par société et par exercice.
- **Contrôle à la clôture** : liste des écritures **du compte 512** non justifiées de l'exercice ; la clôture déclenche un avertissement tracé (paramétrable : bloquant ou simple alerte) tant que des écritures bancaires restent non justifiées (OD et versements d'associés exonérés).
- **Traçabilité de la transmission** : date, utilisateur et empreinte SHA-256 des pièces transmises ; accusé de réception archivé avec l'exercice clôturé.

#### Cohérence avec le socle existant

- Le rapprochement à trois temps flux bancaire + pièce + écriture (§2.5) alimente l'indicateur : une écriture bancaire rapprochée de sa pièce passe « justifiée ».
- Contrôle à la validation (paramétrable par société) : avertissement si une écriture **du compte 512** est validée sans pièce justificative (OD et versements d'associés exonérés).
- L'indicateur de justification et les PieceRef restent cohérents dans l'export FEC de l'exercice.

---

## 3. Exigences non fonctionnelles

| Exigence | Détail |
| --- | --- |
| Conformité FEC | Export FEC conforme, piste d'audit fiable (NF Z 42-020 / NF 20306) |
| Normes comptables FR | PCG (règlement ANC n° 2014-03 modifié), conservation 10 ans (art. L.123-22 C. com.), facturation électronique (art. 289 CGI), TVA (CGI) selon le type de société (société numérique / SCI) |
| Conservation | Pièces et écritures conservées 10 ans |
| Sécurité | Chiffrement, hébergement UE, authentification forte |
| RGPD | Conformité complète, gestion des consentements |
| Accessibilité | Conformité **RGAA v4.1.2 niveau AA** : contrastes ≥ 4,5:1 (texte) / ≥ 3:1 (composants), navigation clavier complète avec focus visible, deux systèmes de navigation, formulaires étiquetés, déclaration d'accessibilité publiée et maintenue à jour |
| Facturation électronique | Anticipation du calendrier de la réforme (bascule PDP/PPF) |
| Disponibilité | SaaS web + mobile, sauvegarde automatique |
| Déploiement | Mode **local mono-utilisateur** (serveur local, SQLite) avec exposition web optionnelle via **tunnel HTTPS** sécurisé ; mode SaaS (hébergement UE, PostgreSQL) en cible |
| Traçabilité | Toute écriture validée non modifiable, correction par OD inverse |

---

## 4. Priorisation

| Priorité | Modules | Justification |
| --- | --- | --- |
| P1 — MVP | Socle comptable, affectation bancaire, OD, historique des exercices, connexion bancaire + justificatifs (**via intégrateur universel, quel que soit l'établissement hébergé**), **justification des écritures (indicateur justifiée / non justifiée) et suivi des justificatifs à transmettre** | Cœur du métier expert-comptable, utilisé quotidiennement ; **déploiement local mono-utilisateur avec tunnel HTTPS** |
| P2 | Facturation électronique État, TVA activable/désactivable, EDI fiscal annuel | Conformité réglementaire, différenciation forte |
| P3 | Modules complémentaires (notes de frais, tableaux de bord avancés, espace collaboratif étendu) | Montée en gamme |
| P4 | Organisation de la société (récupération auto SIRET/SIREN, infos société + guide interne + normes, droits & rôles éditables par le dirigeant, utilisateur actif), volet authentification/habilitations (auto-enregistrement avec validation administrateur notifiée, mot de passe oublié par email) | Ouverture du SaaS à plusieurs utilisateurs avec circuit d'habilitation sécurisé |

---

## 5. Points d'attention et risques

- **Disponibilité des API bancaires** : toutes les banques ne proposent pas la récupération des justificatifs ; prévoir systématiquement le mode dégradé (dépôt manuel avec détection de doublon)
- **Calendrier de la facturation électronique** : la plateforme de l'État évolue (PDP/PPF) ; l'architecture doit être découplée via une couche d'adaptation
- **Renouvellement SCA 90 jours** : prévoir des rappels et une reconnexion simplifiée pour ne pas rompre le flux
- **Cohérence TVA** : le paramétrage société (TVA activée ou non) doit se propager de bout en bout (saisie, factures, EDI) sans ressaisie
- **Dépendance à l'intégrateur bancaire tiers** (disponibilité, tarifs, évolutions d'API, couverture des établissements) : couche d'adaptation isolée, modes dégradés systématiques (CSV/OFX/QIF, chargement IA), connecteurs natifs conservés en repli.
- **Exposition par tunnel HTTPS en mode local** : accès Internet ⇒ HTTPS obligatoire, 2FA conservée, filtrage IP optionnel, aucune clé exposée côté client, sauvegardes chiffrées.

---

## 6. Annexe : user stories clés

1. En tant qu'utilisateur expert, je veux affecter comptablement une écriture bancaire importée, avec sa pièce justificative bancaire déjà rattachée, en moins de 30 secondes.
2. En tant qu'utilisateur expert, je veux saisir une OD récurrente (ex. salaires) générée automatiquement chaque mois et modifiable avant validation.
3. En tant qu'utilisateur expert, je veux consulter le bilan et le compte de résultat des 3 derniers exercices clôturés et comparer les postes N / N-1.
4. En tant qu'utilisateur expert, je veux émettre une facture au format électronique via la plateforme de l'État et suivre son statut jusqu'à acceptation.
5. En tant qu'utilisateur expert, je veux désactiver la TVA pour une société en franchise en base et que la saisie, les factures et les déclarations s'adaptent automatiquement.
6. En tant qu'utilisateur expert, je veux générer et transmettre la liasse fiscale annuelle par EDI depuis l'exercice clôturé, avec accusé de réception archivé.
7. En tant qu'utilisateur expert, je veux connecter le compte bancaire professionnel de la société et récupérer automatiquement les justificatifs déposés sur l'espace bancaire.
8. En tant qu'utilisateur expert, je veux que l'IA, à la lecture du tableau d'amortissement d'un prêt (PDF ou photo), récupère la ventilation de chaque échéance mensuelle (12 mois = une année, une ventilation distincte par mois : la part d'intérêts diminue, celle du remboursement du principal augmente) et propose pour chaque ligne bancaire sélectionnée sa propre ventilation, modifiable mois par mois avant validation groupée.
9. En tant qu'utilisateur expert, je veux que, depuis l'écran Écritures, la sélection d'une ou plusieurs écritures de CCA/PCA/FNP/FEC puis le clic sur « + Nouvelle écriture » m'ouvre une OD vierge avec, affichée(s) à droite, le(s) tableau(x) de l'écriture à extourner — afin de régulariser en une seule OD le(s) compte(s) d'attente (486/487/4181/4187…) vers la charge ou le produit de l'année concernée.
10. En tant qu'utilisateur expert, je veux voir sur chaque écriture bancaire (compte 512) si elle est justifiée par une pièce jointe (indicateur « justifiée / non justifiée » — les OD et les versements d'associés vers le compte courant 455 étant exonérés) et filtrer les écritures non justifiées par journal, période et tiers.
11. En tant qu'utilisateur expert, je veux constituer un lot de justificatifs à transmettre à mon expert-comptable, suivre son statut (à transmettre / transmis / accusé de réception) et être alerté à la clôture s'il reste des écritures non justifiées.
12. En tant qu'utilisateur expert, je veux déposer un seul justificatif commun (tableau d'amortissement d'un crédit, contrat d'assurance emprunteur) et le rattacher à toutes les écritures d'échéances concernées, afin que chaque ligne de remboursement ou prime du compte 512 soit justifiée par ce même document, avec le rapprochement échéancier prévu/constaté.
13. En tant qu'utilisateur, je veux connecter le compte bancaire de **n'importe quel établissement** (néobanque, banque régionale, banque en ligne) via l'intégrateur universel, sans me soucier de l'hébergeur du compte.
14. En tant qu'utilisateur, je veux héberger l'application **en local** (serveur + base locale) et y accéder depuis le web via un **tunnel HTTPS** sécurisé, en conservant mon authentification forte.
15. En tant qu'utilisateur expert, je veux exporter ma **balance après inventaire** dans un format accepté par le portail de télédéclaration de l'administration fiscale (TXT/CSV ou format « TELEDEC »), la **déposer manuellement** sur l'espace dédié et y faire **préremplir les tableaux comptables de ma liasse fiscale** (bilan, compte de résultat, immobilisations-amortissements…) sans ressaisie.

---

## 7. Avancement livré (MVP, décembre 2026)

- **Affectation bancaire** : saisie manuelle libre (répartition ligne à ligne, contrepartie 512 automatique), pop-up de choix de compte filtrable au clavier (texte, ↑/↓, Entrée), sélection multi-flux d'un même tiers + validation groupée, filtres statut / fournisseur / année, colonnes débit-crédit avec n° et libellé des comptes, correction d'affectation (OD inverse si validée, retour en brouillard sinon), dépôt de pièces jusqu'à **25 Mo**, IA **hors chemin critique** (puce à la demande, repli mock).
- **Écritures** : colonne compte affecté + sens (D/C), filtre fournisseur/client, filtre compte, filtre année, sélection multiple + validation en masse, dévalidation unitaire, édition d'une écriture en brouillard avec **conservation des filtres** au retour ; bouton « + Nouvelle écriture » qui, avec une écriture sélectionnée, ouvre l'OD vierge avec **l'écriture à extourner affichée à droite** (panneau lecture seule).
- **Affectation** : le filtre **année** est alimenté par les années réellement constatées dans les **flux bancaires** (y compris non affectés), et non plus seulement dans les écritures comptables.
- **OD** : OD libres, modèles récurrents, régularisations guidées (dont PCA : 7611 produits courants, D 512 / C 487 en janvier, D 487 / C 7611 à la clôture), puce IA à la demande, **extourne guidé** depuis l'écran Écritures (panneau latéral « Écriture à extourner »).
- **États** : balance, grand livre, compte de résultat, bilan, SIG, comparaison N / N-k (exercices et années passées) — **comptabilisation limitée par défaut à l'année de l'exercice**, filtre année partout, drill-down CR → Écritures (compte + année).
- **Tableau de bord** : cartes trésorerie / CA / créances / dettes + 3 graphiques SVG natifs (courbe mensuelle 512, donut des charges par poste, barres N vs N-1), bouton « Rafraîchir ».
- **Socle** : auto-validation autorisée (créateur = validateur, tracée), piste d'audit, rôles, clôture guidée avec report à nouveau et déverrouillage tracé, exports FEC/CSV/PDF, 218 tests API au vert.
