# Spécifications Techniques Détaillées — Application Comptable TPE/PME

| | |
|---|---|
| **Version** | **2.11** (12/2026 : chantier 4 étape 1 (suite) — routeur `src/routes/edi.ts` extrait (7 routes EDI-01…09, monté sur `/api/v1/edi`, comportement strictement inchangé ; tests de caractérisation `tests/caracterisation-edi.test.ts` écrits AVANT le déplacement, 380/380 tests avant et après) ; **2.10** (12/2026 : **chantier 4 — découpage de `server.ts`** (refactoring structurel à comportement strictement inchangé, validé à chaque incrément par `tsc --noEmit` + suite complète sur base vierge + CI verte ; plan : `docs/plan-decoupage-server.md`) — socle `src/http/` créé : `prisma.ts` (client Prisma singleton), `helpers.ts` (constantes référentielles + helpers partagés), `middlewares.ts` (chaîne globale : `ORIGINES_AUTORISEES`, CORS credentials, anti-CSRF, `EST_UPLOAD_BINAIRE`, `parseurJson` `express.json` 100 Ko) ; `server.ts` devient la **racine de composition** (1 912 → 1 806 lignes) qui monte les middlewares dans l'ordre contractuel (helmet → cors → anti-CSRF → express.json → routeurs) et exporte toujours `app` par défaut (contrat tests) ; extraction des routes par domaine vers `src/routes/` (pattern `banque-oauth.ts`), **un domaine par PR avec tests de caractérisation AVANT déplacement** — premier routeur livré : `src/routes/tva.ts` (TVA-01…06, monté sur `/api/v1/tva`, 374/374 tests) ; **2.9** (12/2026 : **revue sécurité `review.md` points 1-4 corrigés** — (1) `POST /api/v1/ecritures` : validation `exerciceId` en entrée (400 `BAD_REQUEST` si non numérique), 404 `NOT_FOUND` si exercice inexistant, 403 `FORBIDDEN` si autre société — plus de 422 générique ni de contrôle court-circuité `if (ex && …)` ; (2) session par **cookie HttpOnly** `compta_token` (`SameSite=Strict`, `Secure` en prod, 8 h) posé à la connexion (`res.cookie`) et effacé via `POST /api/v1/auth/logout` ; `authMiddleware` lit le cookie en priorité (repli header `Authorization` conservé pour rétrocompatibilité) ; CORS passé à `credentials: true` avec origins explicites via `ORIGINES_AUTORISEES` + middleware **anti-CSRF** vérifiant l'origine des mutations ; front : `SessionInterceptor` (`withCredentials`), token **retiré de `localStorage`** (mémoire + restauration de session par `APP_INITIALIZER` → `/moi`), `banque.component.ts` en `credentials: "include"` ; (3) **suppression du JWT en query param `?token=`** sur `GET .../SHINE/oauth/autoriser` (`authHeaderOuQuery` supprimée, `authMiddleware` seul — le front utilisait déjà le header) ; (4) `chiffrement.ts` : **fail-fast en production** si `CLE_CHIFFREMENT_HEX` absent, **clé locale persistée** en dev (`.cle-chiffrement-dev.key` gitignoré) au lieu de dériver d'un secret éphémère, erreur de déchiffrement **explicite** si la clé a changé ; `.env.example` + `docs/hebergement-serveur-accueil.md` documentés ; tests : `tests/revue-securite.test.ts` (13 tests) + `tests/socle-comptable.test.ts` mis à jour (404)) ; **2.8** (12/2026 : SFD v1.21 — (1) `cloturerAnnee` recrée le RAN au 01/01/N+1 (libellé marqué « clôture manuelle de l'année ») : `balance()` sans filtre, `grandLivre()` sans filtre et `soldesBilanCumules` excluent ce RAN (constante `MARQUEUR_RAN_CLOTURE_ANNEE` dans compta.service.ts) → solde non doublé au 01/01/N+1 dans le graphe de trésorerie mensuelle, cumulé bilan non doublé, vue filtrée N+1 avec solde d'ouverture (le FEC conserve toutes les écritures) ; (2) front `dashboard.component.ts` : `calculerCourbeTresorerie` démarre du dernier solde du 512 antérieur à l'année affichée (grand-livre 512 appelé sans filtre) et lissage Catmull-Rom→Bézier (`lisser`) ; tests API `tests/cloture-annee.test.ts` + front `dashboard.component.spec.ts` (3 tests, 11/11 front)) ; **2.7** (12/2026 : HIS-12 états clôturés valorisés (SFD v1.20) — colonne `Exercice.etatCloture` (JSON `{ [annee]: { dateCloture, soldes67 } }`), écrite à la clôture (`cloturerExercice`/`cloturerAnnee` → `snapshotEcrire`, soldes 6/7 hors soldation) ; `balance(..., horsCloture)` exclut désormais les deux préfixes de soldation (« Clôture de l'exercice » + « Clôture de l'année », constantes dans compta.service.ts) ; `compteDeResultat`/`sig` passent par `soldes67` (snapshot prioritaire, sinon horsCloture si exercice verrouillé ou filtre année) ; `crComparatif` N/N-1 lit le snapshot via `soldesParCompteSmart` ; `bilan`/`bilanComparatif` inchangés (soldation conservée, 120 au passif) ; 5 tests `tests/etat-cloture.test.ts`) ; **2.6** (12/2026 : correctifs exports PDF États — (1) CR comparatif N/N-1 : la colonne N-1 restitue désormais les écritures datées de l'année N-1 sur l'exercice support (fusionnées à celles de l'exercice formel N-1 s'il existe), et non plus des 0 quand toutes les écritures sont rattachées à un unique exercice ; `anneeN1 = anneeN - 1` ; (2) `genererPdfSections` (pdf.service.ts) : repli des libellés longs sur 2 lignes max avant la colonne « % » (pagination par lignes rendues, fonds de ligne sur toute la hauteur) — plus de chevauchement (ex. compte 6511) ; tests : `tests/etats-fec.test.ts` (N-1 sur même exercice) + `tests/pdf.test.ts` (repli 2 lignes + non-chevauchement)) ; **2.5** (12/2026 : HIS-11 barème IS paramétrable par année d'application (SFD v1.18) — modèle `TrancheIS` (anneeApplication, ordre, seuilCaHtMax?, taux, plafondBenefice?, UNIQUE(anneeApplication, ordre), **sans societeId** — paramètre légal national), service `parametres-legaux.service.ts` (`TRANCHES_IS_DEFAUT` = 15 % jusqu'à 42 500 € si CA HT < 10 695 000 € puis 25 % illimité, `tranchesISPourAnnee`, `definirTranchesIS`, `calculIS(resultat, caHT, tranches)` : 1ʳᵉ tranche dont le seuil CA est respecté, taux jusqu'au plafond, reliquat à la suivante), routes `GET /api/v1/bareme-is?annee=` (tranches effectives + `parDefaut`) et `PUT /api/v1/bareme-is` (rôle ADMINISTRATEUR, remplace les tranches d'une année, audit `MODIFICATION_BAREME_IS`), `cloture.service.ts` calcule l'IS via `tranchesISPourAnnee(annee)` + `caHTDeAnnee` (comptes 70x) pour la clôture d'exercice ET le rattrapage d'année, front : section « Barème IS » page Configuration (ADMINISTRATEUR) + `ApiService.getBaremeIS/putBaremeIS`, 10 tests `tests/bareme-is.test.ts`, MCD/MLD/MPD màj) ; **2.4** (12/2026 : HIS-10 clôture manuelle d'année (SFD v1.17) — `cloturerAnnee` dans `cloture.service.ts` + route `POST /api/v1/exercices/{id}/cloturer-annee` (rôle CLÔTURE) : IS 25 % + soldation 6/7→120 (31/12/N) + RAN classes 1-5→119 (01/01/N+1), aucun nouvel exercice ni verrouillage, idempotent 409, 422 si année sans écriture ; garde-fou `dateCloture` dans l'année de l'exercice (422 `DATE_CLOTURE_HORS_EXERCICE`) sur la clôture classique ; front : bouton contextuel selon le filtre année (année en cours = clôture complète, année passée = rattrapage) ; 5 tests `tests/cloture-annee.test.ts` + test garde-fou date dans `tests/cloture.test.ts`) ; **2.3** (12/2026 : ORG-03 chargement manuel du guide — route `POST /api/v1/organisation/guide` (rôle CLÔTURE, express.raw 10 Mo, extraction via `extraireTexte` de `pieces.service`, stockage `societe.guideInterne` tronqué à 500 000 car., audit `CHARGEMENT_GUIDE_INTERNE`, 422 `TEXTE_NON_EXTRACTIBLE` si aucun texte) ; front : sélecteur de fichier sur la page Organisation + `ApiService.chargerGuide` ; 5 tests `tests/organisation.test.ts`) ; **2.2** (12/2026 : exports États élargis (maquette 17, SFD v1.15 HIS-08/09) — `bilanComparatif` (classes 1–5 cumulées au 31/12 de chaque année demandée, résultat 120 en passif si exercice ouvert) ; routes `GET /api/v1/exports/bilan` et `GET /api/v1/exports/bilan-complet` (PDF/CSV, `annees=` multi-bilans, défaut année page + N-1) ; **paramètre `theme=` sur tous les PDF de la page États** (`/exports/compte-de-resultat` inclus) : palettes saisonnières `PALETTES` dans `pdf.service.ts` (hiver/printemps/été/automne, défaut hiver), rendu multi-sections `genererPdfSections` (Bilan + CR dans un seul PDF), colonnes d'années dynamiques ; front : volet Bilan détaillé par compte + liens d'export, `ThemeService.saisonActive()`, `ApiService.exportBilan/exportBilanComplet` ; tests `tests/exports-bilan.test.ts` (12) + maquette 17 (4 tests) ; maquette `maquettes/17-etats-bilan-complet.html`) ; **2.1** (12/2026 : balance par défaut — comptes patrimoniaux classes 1–5 **cumulés** sur toutes les années de l'exercice (actif/passif des années passées visibles : 261, 164…), comptes de gestion 6/7 toujours limités à l'année de l'exercice ; filtre `annee=…` inchangé (s'applique à toutes les classes) ; impacts : bilan, reports à nouveau de clôture, carte trésorerie du tableau de bord ; 3 tests ajoutés à `tests/etats-fec.test.ts`) ; **2.0** (12/2026 : **backlog §9 livré** — §9.1 JUS (routes justificatifs livrées, RG9 en `services/justification.service.ts`), §9.2 Organisation + AUT (routes + `Utilisateur.statut` + `JetonReinitialisation` + `LotTransmission`), §9.3 front (écrans 13/15/16, badges JUS, case JUS-27, cloche, Configuration dédoublonnée — build OK), §9.4 écarts DOC-06/07 corrigés + BAN-05 vérifié, §9.5 TRV-05 avancé (`GET /api/v1/tableaux-de-bord/aging` + alertes + compteurs JUS-32, section aging au tableau de bord) ; §9 conservée comme archive des cibles livrées) ; **1.9** (12/2026 : SFD v1.12 — §6.14 complétée (JUS-16 lien bidirectionnel pièce↔écritures + classement chrono, JUS-17 pièce volontaire sur écriture exonérée) ; §9.1 màj : `GET /api/v1/pieces/{id}/ecritures` et `GET /api/v1/pieces?tri=exercice,date` ajoutés aux cibles, aucun changement de schéma) ; **1.8** (12/2026 : **analyse croisée CDC / SFD v1.11 / maquettes / MCD-MLD-MPD** — §2 aligné sur les modèles : `statut_justification` + `exoneration_justificatif` (JUS-27, v1.11) sur `ecritures`, `categorie` (incl. `JUSTIFICATIF_COMMUN`, JUS-24) et table de liaison `piece_ecriture` (JUS-20) sur `pieces`, table `profil_regularisation` (OD-08), `adresse` / `tva_date_effet` / `duree_conservation_an` sur `societes`, `statut` EN_ATTENTE (AUT-01) sur `utilisateurs` précisé en §9.2 ; écarts tracés dans le plan de tests v1.6 : DOC-10 (CDC §2.12 sans l'exonération versement associé 455), DOC-11 (lien bidirectionnel pièce↔écritures du CDC non repris en SFD), ECART-SCHEMA-JUS27 (modèles en avance sur `schema.prisma`, migration prévue §9.1)) ; **1.7** (12/2026 : nouvelle **§9 « Feuille de route technique — reste à développer »** couvrant (1) §6.14 justification des écritures JUS-01…35 + v1.11 exonération versement associé 455 (JUS-26/27/28), (2) page Organisation ORG-01…06 + habilitations AUT-01…06 (P4), (4) écrans front manquants (maquettes 13/15/16, badges §6.14, dédoublonnage Configuration v1.11), (3) écarts DOC-06/07/09 + OCR images BAN-05, (5) TRV-05 tableaux de bord avancés ; correction DOC-09 : `POST /api/v1/flux/import-csv` et `GET /api/v1/health` documentés comme livrés, 2FA TOTP marquée livrée) ; 1.6 (12/2026 : fusion SFD §6.12 + §6.14 — page unique « Organisation » (STE-01…05 + ORG-01…06), maquette 15, titre écran **Organisation**) ; 1.5 (12/2026 : page **Organisation** spécifiée — maquette `maquettes/15-organisation.html` + SFD §6.14 ORG-01…06 ; routes cibles documentées ci-dessous, **non livrées**) ; 1.4 (12/2026 : correction d'affectation, validation en masse, filtres année + comptabilisation limitée à l'année de l'exercice, drill-down CR→Écritures, graphiques SVG du tableau de bord, pièces 25 Mo) — P2 : TVA CA3/CA12, facturation électronique, EDI fiscal, 2FA TOTP, OCR, BAN-04/09 — OD récurrentes/régularisation, états financiers, clôture guidée, comparaison d'exercices, exports CSV/PDF) |
| **Complète** | Les spécifications fonctionnelles détaillées (SFD) et le cahier des charges (CDC) du dépôt |
| **Périmètre** | Architecture, stack, modèle de données, API, sécurité, déploiement, CI/CD, conformité |

> Documents génériques : aucune adresse locale, donnée personnelle ou clé n'y figure. Les secrets sont saisis dans l'espace **Configuration** de l'application ou injectés par variables d'environnement.

---

## 1. Architecture globale

```text
Navigateur / mobile (PWA Angular)
        │  HTTPS (TLS 1.3)
        ▼
Reverse proxy (Caddy) ── option hébergement local : portail « accueil » (proxy /app/<id>/ + filtrage VPN)
        │
        ▼
API Node.js / TypeScript — Express 4 + Prisma 5  ── tâches planifiées (OD récurrentes, rappels SCA/fiscaux)
        │
        ├── PostgreSQL 16 (données + piste d'audit)
        ├── Object Storage S3-compatible (pièces justificatives, chiffrées au repos)
        └── Services externes (clés saisies en Configuration) :
             banque PSD2 (agrégateur), plateforme facturation électronique,
             EDI administration fiscale, API IA (assistant de saisie)
```

- **Front** : Angular 18+ (TypeScript, standalone), composants accessibles (skip link, focus visible, labels, `caption`/`th scope`, `aria-live`), PWA installable, **13 écrans livrés** + page **Organisation** (maquette 15) spécifiée SFD §6.12 fusionnée (STE+ORG), non livrée (tableau de bord, écritures, saisie, balance, affectation, OD, états/clôture, banque, factures, FE, TVA, EDI, configuration, déclaration d'accessibilité), **4 visuels saisonniers** (Hiver Iceberg / Printemps / Été / Automne — sélection auto selon la date du jour + switch persisté en localStorage, `ThemeService` + attribut `data-theme`), conforme RGAA 4.1.2 AA. **Tableau de bord** : 3 graphiques **SVG natifs sans dépendance** (courbe mensuelle du solde cumulé 512 via `grand-livre?compte=512`, donut des charges par poste depuis le CR, barres N vs N-1 via `comparaison` + `annees`), bouton « ↻ Rafraîchir » ; les couleurs des boutons d'action de la page OD sont **épinglées** (fond `#14648A`, texte `#FFFFFF`) pour garantir le contraste quel que soit le thème.
- **Back** : Node.js/TypeScript, API REST (Express 4 + Prisma 5), authentification JWT (hachage Argon2id) ; **2FA TOTP livrée** (`POST /api/v1/auth/totp/init|activer|desactiver`) ; rôles (saisie / validation / clôture). **Organisation du code (chantier 4, 12/2026)** : `src/server.ts` = racine de composition (bootstrap, montage des middlewares globaux et des routeurs, `export default app` — contrat tests) ; socle partagé `src/http/` (`prisma.ts` singleton, `helpers.ts`, `middlewares.ts`) ; routeurs métier dans `src/routes/` montés sur `/api/v1` (déjà extraits : `banque-oauth.ts`, `tva.ts`, `edi.ts` ; extraction en cours, un domaine par PR — voir `docs/plan-decoupage-server.md`). Reste à développer (P4) : auto-enregistrement + validation admin + mot de passe oublié (voir §9.2).
- **Base** : PostgreSQL 16 en production (schéma dédié par société possible) ; **SQLite en local/démo MVP** (même schéma Prisma, provider à switch) ; accès concurrent multi-utilisateurs.
- **Conteneurisation** : Docker Compose (api, postgres, caddy, optionnellement worker).

---

## 2. Modèle de données (PostgreSQL, extrait)

| Table | Rôle | Colonnes clés |
| --- | --- | --- |
| `societes` | Multi-sociétés | id, denomination, siren, **adresse**, forme_juridique, regime_fiscal (IS/IR), regime_tva, **tva_date_effet** (TVA-03), type_societe, date_ouverture_exercice, seuil_immobilisation, guide_interne (document), **duree_conservation_an** (BAN-09, défaut 10) |
| `utilisateurs` | Comptes | id, email, password_hash (Argon2id), totp_secret, role, societe_id, **statut (EN_ATTENTE/ACTIF/REFUSE — cible P4 AUT-01, migration prévue §9.2)** |
| `exercices` | Exercices | id, societe_id, annee, date_ouverture, date_cloture, verrouille, plan_comptable_version |
| `comptes` | Plan de comptes (PCG + perso) | id, exercice_id, code, libelle, classe, sens_usuel |
| `journaux` | Banque, caisse, achats, ventes, OD | id, societe_id, code, libelle |
| `ecritures` | Écritures | id, exercice_id, journal_id, numero (**séquence par journal** — ECART-NUM corrigé), date, libelle, origine (manuelle/regle/banque/OD/EDI), statut (brouillard/validee/annulee), hash_empreinte, **statut_justification (JUS-10 : JUSTIFIEE/NON_JUSTIFIEE/EXONEREE — RG9)**, **exoneration_justificatif (v1.11, JUS-27 — colonne documentée dans MCD/MLD/MPD, migration Prisma prévue §9.1, ECART-SCHEMA-JUS27)** |
| `lignes_ecriture` | Lignes d'écriture | id, ecriture_id, compte_id, auxiliaire, libelle, debit, credit, analytique, lettrage, date_lettrage (AFF-04) |
| `pieces` | Justificatifs | id, ecriture_id (optionnel, rattachement principal), flux_id (rattachement ligne bancaire), societe_id, nom, type, stockage (LOCAL MVP / S3 cible), chemin, empreinte (anti-doublon SHA-256), texte_extrait (indexation), **categorie (FACTURE/RELEVE BAN-13/14 ; JUSTIFICATIF_COMMUN JUS-24)**, date |
| `piece_ecriture` | Liaison pièce ↔ écritures (one-to-many) | piece_id + ecriture_id (PK composée) — justificatif commun rattaché à N écritures (JUS-20) |
| `regles_affectation` | Règles auto banque | id, societe_id, nom, critere (libelle/montant/tiers/frequence), valeur, compte, actif |
| `modele_od` | OD récurrentes (OD-02) | id, societe_id, nom, frequence, prochaine_date, journal_code, lignes (JSON), actif |
| `profil_regularisation` | Profils de régularisation prédéfinis (OD-08) | id, societe_id, nom (unique par société), description, lignes (JSON), actif |
| `flux_bancaires` | Flux bancaires importés | id, societe_id, compte_iban, date, libelle, montant, devise, reference, piece_nom, statut (A_AFFECTER/AFFECTE), ecriture_id, suggestion (JSON), tiers (AFF-09), lien_interne_id (BAN-07), created_at |
| `connexion_banque` | Connexions PSD2 (BAN-01/02) | id, societe_id, banque, compte_iban, consentement_du, consentement_expire_le (J+90 SCA), statut, dernier_rafraichissement, actif |
| `factures / lignes_facture` | Facturation clients + FE | client, SIREN, totaux HT/TVA/TTC, mention TVA, cycle de vie (BROUILLON→DEPOSEE→REJETEE→LUE→ACCEPTEE), envoi/AR |
| `declarations_tva` | Déclarations TVA | CA3/CA12 calculées depuis la compta (44571/44566/44551/4451/44552) |
| `liasses_edi` | Liasse fiscale EDI | 2050/2065/2035/2044/2072 depuis exercice clôturé, contrôles, statut, accusé |
| `cles_api` | Clés chiffrées | id, societe_id, service (ia/banque/facturation/edi), valeur_chiffree (AES-256-GCM), date_expiration |
| `audit_log` | Piste d'audit | id, date, utilisateur_id, action, entite, empreinte_precedente (chaînage) |

- Écriture validée **non modifiable** : correction par OD inverse uniquement.
- Piste d'audit : hash chaîné (SHA-256 de l'enregistrement précédent), conforme NF Z 42-020 / NF 20306 ; export FEC par exercice (18 colonnes, Lettrage/DateLettrage renseignés).
- MVP livré : modèles Prisma en camelCase ; la cible production reste PostgreSQL.

---

## 3. API REST (conventions)

- Base : `/api/v1/...` ; JSON ; erreurs `{ code, message, details }` (400/401/403/404/409/422/500).
- Authentification : `POST /api/v1/auth/login` → JWT (MVP ; refresh + 2FA TOTP prévus en P2). En-tête `Authorization: Bearer <jwt>`.
- Routes livrées : déclarées dans `app/api/src/server.ts` (racine de composition) et extraites au fil du chantier 4 vers des routeurs `app/api/src/routes/<domaine>.ts` montés sur `/api/v1` (déjà extraits : `banque-oauth.ts` → `/api/v1/connexions-bancaires`, `tva.ts` → `/api/v1/tva`, `edi.ts` → `/api/v1/edi`) ; helpers et middlewares partagés dans `app/api/src/http/` :
  - `POST /api/v1/auth/login`, `GET /api/v1/moi`
  - `GET /api/v1/societe`, `GET /api/v1/exercices` (renvoie aussi `anneesEcritures` : années constatées dans les dates d'écriture — HIS-07), `GET /api/v1/comptes`, `GET /api/v1/journaux`
  - `GET/POST /api/v1/ecritures` (`?statut=&compte=<préfixe>&annee=<AAAA>`), `GET /api/v1/ecritures/{id}`, `PUT /api/v1/ecritures/{id}` (brouillard seul — SOC-08), `POST /api/v1/ecritures/{id}/valider`, `POST /api/v1/ecritures/{id}/devalider` (retour en brouillard — SOC-08), `POST /api/v1/ecritures/valider-masse`, `POST /api/v1/ecritures/{id}/annuler`, `POST /api/v1/ecritures/lettrer`, `GET /api/v1/lettrage?code=` (AFF-04)
  - `GET /api/v1/etats/balance?exerciceId=&annee=`, `GET /api/v1/etats/grand-livre?exerciceId=&compte=`, `GET /api/v1/etats/compte-de-resultat`, `GET /api/v1/etats/bilan`, `GET /api/v1/etats/sig` (tous avec `?annee=` optionnel — **par défaut limités à l'année de l'exercice**, HIS-07), `GET /api/v1/etats/comparaison?exerciceIds=&annees=` (HIS-01/02)
  - `GET /api/v1/exports/fec?exerciceId=`, `GET /api/v1/exports/compte-de-resultat?exerciceId=&format=csv|pdf` (HIS-05)
  - `POST /api/v1/exercices/{id}/cloturer`, `POST /api/v1/exercices/{id}/deverrouiller` (HIS-03/04/06, rôle CLOTURE)
  - Affectation bancaire : `GET /api/v1/flux?statut=&annee=` (AFF-17, BAN-18) — renvoie aussi **`anneesFlux`** : années constatées dans les dates des flux bancaires eux-mêmes (`anneesFlux()` dans `services/csv-bancaire.service.ts`, distinct sur `date`, tri desc), pour alimenter le filtre « Année » de l'écran Affectation même quand un flux non affecté n'a encore généré aucune écriture ; `POST /api/v1/flux/import`, `POST /api/v1/flux/import-csv` (BAN-11 — DOC-09 : documenté ici comme livré), `GET /api/v1/health` (sonde de supervision — DOC-09 : documentée ici comme livrée), `POST /api/v1/flux/{id}/suggestion` (IA à la demande, hors chemin critique, `ia:false` + repli mock), `POST /api/v1/flux/{id}/affecter`, `POST /api/v1/flux/valider-selection` (+ `lignesParFlux`, validation groupée AFF-15), `POST /api/v1/flux/{id}/corriger` (AFF-16/SOC-08 : brouillard → retour modifiable sans OD ; validée → OD inverse + ANNULEE), `GET /api/v1/flux/memes-tiers?fluxId=` (AFF-09), `POST /api/v1/flux/suggestion-document` (AFF-10/12, UC-RAP-01/02), `GET /api/v1/flux/rapprochement` (BAN-06)
  - `GET/POST /api/v1/regles`, `DELETE /api/v1/regles/{id}`
  - Pièces justificatives : `POST /api/v1/pieces?nom=&fluxId=|ecritureId=` (binaire ≤ **25 Mo** — `TAILLE_MAX_PIECE`, 413 `TROP_GROS` au-delà ; les routes d'upload exactes `/api/v1/pieces` et `/api/v1/banque/import-export` sont exclues du parseur JSON global qui tronquait auparavant les corps > 100 Ko, cause de 413 à ~700 Ko — AFF-11), `GET /api/v1/pieces`, `GET /api/v1/pieces/{id}`, `GET /api/v1/pieces/{id}/fichier`, `POST /api/v1/pieces/{id}/rattacher`, `DELETE /api/v1/pieces/{id}`
  - OD : `GET/POST /api/v1/od-modeles`, `DELETE /api/v1/od-modeles/{id}`, `POST /api/v1/od-modeles/{id}/generer`, `POST /api/v1/od-modeles/executer`, `GET /api/v1/od/regularisations`, `POST /api/v1/od/regularisation`, `POST /api/v1/od/suggestion` (OD-02/03/05)
  - TVA (TVA-01…06) : `GET/PUT /api/v1/tva/parametre`, `POST /api/v1/tva/declarations/calculer`, `GET /api/v1/tva/declarations`, `POST /api/v1/tva/declarations/:id/valider`
- Facturation électronique + clients (FE-01…06, TRV-01) : `GET/POST /api/v1/factures`, `POST /api/v1/factures/:id/emettre|cycle|relancer|comptabiliser`, `POST /api/v1/fe/reception`, `GET /api/v1/fe/conformite`
- EDI fiscal (EDI-01…09) : `POST /api/v1/edi/liasses/generer`, `GET /api/v1/edi/liasses`, `POST /api/v1/edi/liasses/:id/valider|envoyer|statut`, `GET /api/v1/edi/liasses/:id/export?format=edi|pdf`, `GET /api/v1/edi/calendrier`
- 2FA TOTP : `POST /api/v1/auth/totp/init|activer|desactiver` (login exige le code si `totpSecret` actif) ; BAN-04/09 : `POST /api/v1/banque/connexions/:id/pieces`, `GET /api/v1/configuration/conservation`
- Banque : connecteurs natifs **Qonto** (API 2.0) et **Shine** (OAuth2) : `GET /api/v1/connexions-bancaires`, `PUT/DELETE /api/v1/connexions-bancaires/:fournisseur` (identifiants chiffrés AES-256-GCM, clé `BANQUE_<FOURNISSEUR>`, rôle CLOTURE), `POST .../tester`, `POST .../synchroniser` (multi-comptes, anti-doublon, 90 j, `annee` optionnel en body — BAN-18 ; pour SHINE, repli **IA_CONNECTEUR** via le connecteur Studio Shine `CONNECTEUR_STUDIO_SHINE`/`STUDIO_CONNECTORS_URL`, outil `bank_list_bank_lines` borné à l'année — BAN-17) ; connexions déclaratives PSD2 : `GET/POST /api/v1/banque/connexions`, `DELETE /api/v1/banque/connexions/{id}`, `POST /api/v1/banque/connexions/{id}/synchroniser` (BAN-10), `POST .../renouveler-sca`, `GET /api/v1/banque/rappels-sca` (BAN-02), `POST /api/v1/banque/import-csv` (BAN-11), `POST /api/v1/banque/import-export?nom=<fichier>` (BAN-11/15 : fichier brut CSV/OFX/QIF, détection de format, encodage UTF-8 ou Windows-1252 converti côté serveur, séparateur `;` canonique), `GET/PUT/DELETE /api/v1/connexions-bancaires/:fournisseur`, `POST /api/v1/connexions-bancaires/:fournisseur/tester|synchroniser` (Qonto/Shine natifs, BAN-01/02/03/10) ; **Shine par redirection OAuth2 (authorization_code)** : `GET /api/v1/connexions-bancaires/SHINE/oauth/autoriser` (JWT, rôle CLOTURE, renvoie l'URL `https://api.shine.fr/oauth/authorize` avec `state` chiffré 10 min, clé `BANQUE_SHINE_OAUTH`) et `GET /api/v1/connexions-bancaires/SHINE/oauth/callback?code&state` (échange du code, `accessToken`/`refreshToken`/`expireLe` stockés chiffrés AES-256-GCM clé `BANQUE_SHINE`, puis redirection `/banque?oauth=SHINE_OK`) — routeur `src/routes/banque-oauth.ts` ; résolution du token : access token valide, sinon `refresh_token`, sinon repli `client_credentials` ; env `SHINE_CLIENT_ID`, `SHINE_CLIENT_SECRET`, `SHINE_OAUTH_REDIRECT_URI`, `FRONT_URL`
  - `GET /api/v1/configuration/cles`, `PUT /api/v1/configuration/cles/{service}`, `GET /api/v1/configuration/cles/statut` (DOC-07 : clé IA requise)
- Cibles non livrées : webhooks signés (HMAC), upload S3 chiffré (stockage local MVP), appel IA réel (mock déterministe sans clé). La **feuille de route complète du reste à développer** (justification des écritures §6.14, page Organisation + habilitations, écrans front manquants, écarts, TRV-05 avancé) est documentée en **§9** — dont les routes Organisation (SFD §6.12 v1.10 : ORG-01…06, non livrées) : `GET /api/v1/organisation` (infos société + récupération SIRET/SIREN ORG-02 + guide interne `societes.guide_interne` + normes selon `type_societe`), `GET /api/v1/utilisateurs` (liste filtrée par `societeId` du JWT — ORG-05), `PUT /api/v1/utilisateurs/{id}/role` (rôle CLÔTURE requis + même `societeId`, 403 sinon, tracé dans `audit_log` — ORG-05).

---

## 4. Sécurité

- TLS 1.3 (Caddy, Let's Encrypt en cloud, `mkcert` en local), HSTS, `Cache-Control: no-store` sur les données sensibles.
- Mots de passe : **Argon2id** ; **2FA TOTP livrée** (RFC 6238, `totpSecret` en schéma, login exige le code si activé) ; sessions JWT 8 h.
- **Session et middlewares globaux** (définitions dans `src/http/middlewares.ts`, montage dans `src/server.ts` selon l'ordre contractuel helmet → cors → anti-CSRF → express.json → routeurs) : session par **cookie HttpOnly** `compta_token` (`SameSite=Strict`, `Secure` en prod, 8 h) posé à la connexion et effacé via `POST /api/v1/auth/logout` (repli header `Authorization` conservé) ; `helmet` ; CORS `credentials: true` avec origins explicites via `ORIGINES_AUTORISEES` (dev local non configuré : origine reflétée) ; **anti-CSRF** sur les mutations POST/PUT/PATCH/DELETE (403 `CSRF_ORIGIN_REFUSED` si l'origine n'est pas autorisée — contrôle désactivé en dev sans `ORIGINES_AUTORISEES`) ; `express.json` limité à **100 Ko** excluant les uploads binaires (`EST_UPLOAD_BINAIRE` : `/api/v1/pieces`, `/api/v1/banque/import-export`, `/api/v1/organisation/guide`, parsés en `express.raw` avec leurs limites propres).
- Clés API : chiffrées au repos **AES-256-GCM** (`v1:iv:tag:ct`, clé via `CLE_CHIFFREMENT_HEX` ou dérivée de `JWT_SECRET`), jamais journalisées ni renvoyées, saisies uniquement via Configuration (CFG-01…07). `JWT_SECRET` obligatoire en production.
- RGPD : hébergement UE, minimisation, droit d'accès/effacement.
- Piste d'audit immuable (hash chaîné) + conservation **10 ans**.
- Synchronisation PSD2 : consentement SCA tracé, renouvellement 90 jours avec rappels (BAN-02).

---

## 5. Modules techniques

| Module | Spécificités techniques |
| --- | --- |
| Socle comptable | validation des comptes contre le plan de l'exercice (PCG 2026 embarqué) ; équilibrage D=C en transaction ; **numérotation par journal** (ECART-NUM corrigé) ; lettrage bancaire (AFF-04) avec export dans le FEC |
| Banque | **Livré** : connexions PSD2 déclaratives + SCA 90 j (BAN-01/02), synchro manuelle du compte sélectionné (BAN-10), `GET /api/v1/flux?annee=<AAAA>` filtre les écritures bancaires par année (BAN-18). **import fichier export annualisé CSV/OFX/QIF avec contrôle de doublons renforcé** (BAN-11/16 : anti-doublon par référence/empreinte sur les flux **et** appariement date+montant sur les lignes au compte 512 des écritures existantes — lignes déjà présentes conservées, seules les nouvelles ajoutées, message de résultat renvoyé), virements internes détectés à l'import (BAN-07), rapprochement 3 temps avec alertes (BAN-06), dépôt manuel de pièces (BAN-08/12). Appel réel à l'agrégateur via clé API BANQUE (`AGRAGATEUR_API_URL`) ; sinon mode dégradé CSV |
| Pièces justificatives | dépôt manuel multi-fichiers, empreinte SHA-256 anti-doublon (409), stockage local `data/pieces`, indexation texte (txt/csv + PDF textuel via zlib ; **images → OCR IA non livré (BAN-05), voir §9.4**). Cible : S3 chiffré |
| Justification des écritures | `statutJustification` présent en schéma mais **non calculé ni exposé par l'API** — module §6.14 JUS-01…35 + v1.11 (JUS-26/27/28) à développer, voir **§9.1** |
| Assistant IA | suggestions **jamais auto-appliquées** (puce IA à la demande) ; mock déterministe par mots-clés + parsing de documents (UC-RAP-01/02) ; appel réel via clé API IA en Configuration (indicateur `ia` = `mock` ou `api` sur les réponses, statut `cles/statut` — DOC-07) |
| OD | modèles récurrents (génération brouillard modifiable, exécution des dus), régularisations guidées (486/487/4181/4187/4458), puce IA formulaire OD (OD-02/03/05). **OD-09 (livré 12/2026)** : `ecriture-form` lit le query param `source` (id séparés par des virgules, transmis par le bouton « + Nouvelle écriture » de l'écran Écritures quand une ou plusieurs écritures sont sélectionnées, SOC-10) → `forkJoin` de `GET /api/v1/ecritures/{id}` → un panneau latéral « Écriture à extourner » en lecture seule **par écriture** (layout 2 colonnes ≥ 1100 px, `.layout.avec-source` 3fr/2fr) ; le formulaire reste vierge ; `source` exclu des `retourParams` au retour. Filtre année Affectation : le front (`affectation.component.ts`) alimente son select depuis `anneesFlux` de `GET /api/v1/flux` (et non plus `anneesEcritures`). Aucun changement de schéma (MCD/MLD/MPD inchangés) |
| Sélecteur de compte (pop-up) | Composant partagé `ecriture-form` / `affectation` (AFF-14/OD-07) : modale de recherche sur le plan de l'exercice (`GET /api/v1/comptes`), filtre texte n° ou libellé (max 50), navigation **↑/↓**, **Entrée** valide la présélection, Échap ferme. **Ergonomie 12/2026** : correspondance **exacte** du n° saisi (ex. « 616 ») → le compte est présélectionné sans clic (`onRecherche()` pose `presel` sur l'index du code exact) et Entrée le choisit directement ; un seul résultat = auto-sélection. |
| États & clôture | compte de résultat par nature (liasse 2052 simplifiée), bilan, SIG, comparaison N/N-k **et années passées sans exercice formel** avec variations (HIS-02/07), clôture guidée (IS 695/444, soldation 6/7 → 120, verrouillage, report à nouveau → 119, HIS-03/04/06), exports FEC/CSV/PDF (HIS-05). **HIS-07 (livré 12/2026)** : `balance(exerciceId, annee?)` filtre par `date LIKE '%/<annee>'` et **vaut par défaut l'année de l'exercice** — une écriture datée hors exercice (ex. 2022) n'est plus comptabilisée dans les états de l'exercice en cours ; `?annee=` permet de la consulter. Le front propage compte + année dans le drill-down CR → Écritures (`?compte=62&annee=2022`) et conserve les filtres (aux/compte/annee) à l'édition d'une écriture (query params aller-retour). |
| Facturation électronique | couche d'adaptation découplée (PDP/PPF) — P2 |
| TVA | paramètre société propagé bout en bout — P2 |
| EDI fiscal | génération liasse depuis exercice clôturé — P2 |
| Organisation | page unique : infos société, lecture du guide interne, normes applicables, droits & rôles — **spécifiée SFD §6.12 v1.10 (ORG-01…06), non livrée — voir §9.2** |
| Tableau de bord (TRV-05) | livré : 3 graphiques SVG natifs (courbe solde cumulé 512, donut charges par poste, barres CA/charges/résultat N vs N-1) + bouton « Rafraîchir » ; **avancé (aging créances/dettes, alertes) : voir §9.5** |

---

## 6. Déploiement

### 6.1 Local (serveur « accueil » + VPN)

Voir `docs/hebergement-serveur-accueil.md` : conteneur derrière le proxy `/app/<id>/` du portail, filtrage VPN existant, PostgreSQL local, Caddy/mkcert pour TLS, WireGuard pour l'accès téléphone.

### 6.2 Cloud UE

- Hébergeur UE (Scaleway / OVHcloud / Hetzner) ; conteneur API + PostgreSQL managé + Object Storage S3 + Caddy (Let's Encrypt).
- Variables d'environnement pour tous les secrets ; aucune clé en dur.
- Sauvegardes : PITR PostgreSQL + snapshots stockage ; restauration testée mensuellement.

### 6.3 CI/CD

- GitHub Actions (`.github/workflows/ci.yml`), sur `main` et chaque PR : `markdownlint`, `api-tests` (Prisma generate + `db push` SQLite + seed + vitest), `web-build` (`ng build --configuration production`).
- Branchement : `main` protégée, PR obligatoire avec review + CI verte (convention appliquée sur ce dépôt).

---

## 7. Performance, exploitation

- Temps cible : affectation d'une écriture bancaire < 30 s (SFD AFF-07) ; API p95 < 500 ms.
- Tâches planifiées : OD récurrentes (`POST /od-modeles/executer`), rappels SCA (90 j), calendrier fiscal, rafraîchissement bancaire quotidien.
- Supervision : logs structurés sans données sensibles, métriques, alertes.

---

## 8. Conformité et limites

- RGAA v4.1.2 AA : déclaration d'accessibilité publiée, 4 visuels saisonniers conformes, tests clavier/lecteurs d'écran/zoom 200 %.
- FEC conforme NF Z 42-020 (18 colonnes, AAAAMMJJ, lettrage), piste d'audit NF Z 42-020 / NF 20306, conservation 10 ans.
- Limites : travail préparatoire à valider par l'expert-comptable de l'entité ; taux/formulaires fiscaux à vérifier chaque année (impots.gouv.fr).
- Écarts résiduels tracés dans `docs/plan-de-tests.md` §3.2 (ECART-NUM corrigé ; reste : multi-versions du plan PCG DOC-06, clé IA obligatoire DOC-07 — statut exposé, contrôle à renforcer — voir §9.4).

---

## 9. Feuille de route technique — reste à développer (SFD v1.11)

Ordre conseillé : 9.1 → 9.2 → 9.3 → 9.4 → 9.5. Chaque lot doit être livré avec ses tests vitest (API) / build Angular (front) et mis à jour dans le plan de tests.

### 9.1 Justification des écritures — SFD §6.14 (JUS-01…35) + v1.11 (JUS-26/27/28) — P1, non livré

État actuel : `Ecriture.statutJustification` et la table `PieceEcriture` existent dans `schema.prisma`, mais **aucune route ne calcule, n'expose ni ne filtre** l'indicateur.

- **Schéma** : migration Prisma ajoutant `exonerationJustificatif BOOLEAN NOT NULL DEFAULT false` sur `Ecriture` (v1.11, JUS-27) ; index `statutJustification` déjà prévu (MPD).
- **API à livrer** :
  - recalcul **RG9** à chaque rattachement/détachement/suppression de pièce (`POST/DELETE /api/v1/pieces…`, `POST /api/v1/pieces/{id}/rattacher`) **et** à chaque création/modification des lignes d'une écriture (JUS-26) : `JUSTIFIEE` si ≥ 1 pièce, `NON_JUSTIFIEE` sinon, `EXONEREE` si journal ≠ BQ **ou** ligne au compte **455** (détection auto, JUS-26) **ou** `exonerationJustificatif = vrai` (JUS-27) ;
  - `GET /api/v1/ecritures?justification=NON_JUSTIFIEE` (filtre JUS-13, exclut EXONEREE), `statutJustification` exposé dans toutes les réponses écriture (JUS-10/12) ;
  - `PUT /api/v1/ecritures/{id}/exoneration` (body `{ exoneration: bool }`) — case « Exonérer cette écriture (versement d'associé) » de l'écran Affectation, tracée `audit_log` (JUS-27) ;
  - lien bidirectionnel + classement (JUS-16, SFD v1.12) : `GET /api/v1/pieces/{id}/ecritures` (écritures rattachées à une pièce, les deux sens du lien) et `GET /api/v1/pieces?tri=exercice,date` (classement par exercice et ordre chronologique) — **aucun changement de schéma** (relations existantes) ; pièce volontaire sur écriture exonérée (JUS-17) : état `EXONEREE` inchangé, conservation + empreinte + audit ;
  - justificatif commun : `GET /api/v1/pieces?categorie=JUSTIFICATIF_COMMUN` (sélecteur JUS-24), rattachement one-to-many via `PieceEcriture` (JUS-25, audit `RATTACHEMENT_PIECE_COMMUNE`), échéancier + alertes d'écart (JUS-22) ;
  - lots de transmission `GET/POST /api/v1/justificatifs/lots`, `POST .../:id/transmettre` (statuts A_TRANSMETTRE/TRANSMIS/ACCUSE_RECEPTION_RECU, JUS-30/34), échéancier de transmission paramétrable (JUS-31), compteurs `GET /api/v1/justificatifs/compteurs` (JUS-32, carte tableau de bord) ;
  - contrôles : avertissement à la validation d'une écriture 512 sans pièce (JUS-35, paramétrable bloquant/alerte) et à la clôture (JUS-33) — OD et versements d'associés 455 exclus.
- **Front** : badge « Justifiée / Non justifiée / Exonérée » (+ « Exonérée (versement associé → 455) », JUS-28) sur Écritures, brouillard, Affectation, grand livre, journaux, OD ; filtre « Non justifiées » ; case JUS-27 sur l'écran Affectation (maquette 02).

### 9.2 Page Organisation + habilitations — SFD §6.12 (ORG-01…06) et §6.13 (AUT-01…06) — P4, non livré

- **Schéma** : migration Prisma ajoutant `statut` sur `Utilisateur` (`EN_ATTENTE` / `ACTIF` / `REFUSE`, défaut `ACTIF` pour les comptes existants — AUT-01) ; `Piece.categorie` recevra la valeur `JUSTIFICATIF_COMMUN` (JUS-24, champ existant).
- **API à livrer** :
  - `GET /api/v1/organisation` (infos société + guide interne `guideInterne` + normes selon `typeSociete` — ORG-01/03/04) ; `GET /api/v1/utilisateurs` (filtré par `societeId` du JWT — ORG-05) ; `PUT /api/v1/utilisateurs/{id}/role` (rôle CLOTURE requis + même société, **403** sinon, tracé `audit_log`) ;
  - récupération auto SIRET/SIREN (ORG-02) : appel au service public (type API Sirene) via clé configurée en Configuration, **mode dégradé non bloquant** (saisie manuelle) ;
  - habilitations (AUT-01…05) : `POST /api/v1/auth/register` (compte `EN_ATTENTE`, non connectable), `GET /api/v1/admin/demandes`, `PUT /api/v1/admin/demandes/{id}` (valider/refuser, tracé), `POST /api/v1/auth/mot-de-passe-oublie` (réponse générique, email avec lien à **jeton usage unique + durée limitée** si l'adresse existe), `POST /api/v1/auth/reinitialiser` (jeton consommé après usage).
- **Front** : composant **Organisation** (maquette `15-organisation.html` : 4 volets, tableau des rôles éditable par le dirigeant, badge « vous ») ; écran de connexion étendu (auto-enregistrement + mot de passe oublié) ; **cloche** en haut à droite avec badge du nombre de demandes en attente (rôle ADMINISTRATEUR, AUT-02/03).

### 9.3 Front — écrans manquants — maquettes 13 / 15 / 16 + §6.14 + v1.11

- **13 comparaison d'exercices** : composant + route Angular, alimenté par `GET /api/v1/etats/comparaison?annees=` (déjà livré côté API) — maquette `13-comparaison-exercices.html`.
- **15 Organisation** : voir §9.2 (maquette `15-organisation.html`).
- **16 export PDF « Compte de résultats »** : écran de restitution + téléchargement, alimenté par `GET /api/v1/exports/compte-de-resultat?format=pdf` (livré) — maquette `16-compte-de-resultats-export.html`.
- **§6.14** : badges justification + filtre « non justifiées » + case JUS-27 sur les écrans existants (voir §9.1).
- **v1.11 dédoublonnage** : simplifier l'écran **Configuration** (clés API et identifiants uniquement — ex-CFG-07/08/09 supprimés, renvoi vers Organisation) et créer l'écran **Organisation** comme source unique des informations société/organisation, normes comptables et droits & rôles (maquettes `11-configuration.html` et `15-organisation.html` déjà mises à jour côté maquettes statiques).

### 9.4 Écarts à corriger — DOC-06 / DOC-07 / BAN-05 (DOC-09 corrigé en v1.7)

- **DOC-06 — multi-versions du plan PCG** : le seed ne contient que le plan 2026. À livrer : plans PCG 2023–2026 embarqués, sélection automatique selon `Exercice.dateOuverture` / `planVersion` (champ déjà présent en schéma), validation des comptes contre le plan de l'exercice concerné (SOC-01, SFD §2.1).
- **DOC-07 — clé IA obligatoire (CFG-02)** : le statut est exposé (`GET /api/v1/configuration/cles/statut`) mais aucun contrôle bloquant. À livrer : contrôle renforcé (refus ou avertissement bloquant de la puce IA quand la clé IA est absente/invalide, conforme CFG-02).
- **BAN-05 — OCR images** : `services/ocr.service.ts` traite txt/csv/PDF textuel ; l'OCR des images via clé IA reste à livrer (mode dégradé tracé sinon).
- **DOC-09 — corrigé en v1.7** : `POST /api/v1/flux/import-csv` et `GET /api/v1/health` documentés comme livrés (§3) ; la 2FA TOTP documentée est bien `init|activer|desactiver`.

### 9.5 TRV-05 — tableaux de bord avancés — P3, partiel

- **Livré** : 3 graphiques SVG natifs sans dépendance (courbe mensuelle du solde cumulé du compte 512 via `grand-livre?compte=512`, donut de la répartition des charges par poste depuis le CR, barres groupées CA / charges / résultat N vs N-1 via `comparaison`) + bouton « ↻ Rafraîchir » + compteurs de base (trésorerie, créances en retard, dettes, CA).
- **Reste à développer** : tableaux de bord avancés — aging des créances/dettes par ancienneté, seuils et alertes personnalisables, et les **compteurs « écritures non justifiées » / « pièces en attente de transmission »** (JUS-32, dépend de §9.1) par société et par exercice.
