import { Injectable } from "@angular/core";
import { HttpClient, HttpHeaders } from "@angular/common/http";
import { Observable, tap } from "rxjs";

@Injectable({ providedIn: "root" })
export class ApiService {
  // URL relative : résolue via <base href> (fonctionne en direct sur :4200
  // comme derrière le portail sous /app/compta/)
  private base = "api/v1";
  // Revue sécurité point 2 : le JWT n'est PLUS persisté dans localStorage (vol possible par XSS).
  // L'API pose un cookie HttpOnly à la connexion (joint via withCredentials, SessionInterceptor).
  // Le token n'est conservé qu'en mémoire (header Authorization de transition) ; au rechargement,
  // la session est restaurée depuis le cookie via restaurerSession() (appel à /moi).
  private token: string | null = null;
  private sessionActive = false;

  constructor(private http: HttpClient) {}

  get isLoggedIn(): boolean {
    return this.sessionActive;
  }

  /** Email du dernier compte connecté (conservé après déconnexion pour pré-remplir le formulaire). */
  get emailUtilisateur(): string | null {
    return localStorage.getItem("compta_email");
  }

  private headers(): HttpHeaders {
    // Revue sécurité point 2 : header Authorization de transition (token en mémoire).
    // Après rechargement le token mémoire est vide : c'est le cookie HttpOnly (withCredentials)
    // qui authentifie. Le backend accepte les deux (authMiddleware).
    return this.token ? new HttpHeaders({ Authorization: `Bearer ${this.token}` }) : new HttpHeaders();
  }

  login(email: string, password: string): Observable<any> {
    return this.http
      .post(`${this.base}/auth/login`, { email, password })
      .pipe(tap((r: any) => {
        this.token = r.token ?? null;
        this.sessionActive = true;
        // Seul l'email (non sensible) est persisté, pour pré-remplir le formulaire.
        localStorage.setItem("compta_email", r.user?.email ?? email);
      }));
  }

  /**
   * Revue sécurité point 2 : restaure la session après rechargement en interrogeant /moi —
   * le cookie HttpOnly (withCredentials) authentifie la requête. À appeler au démarrage.
   */
  restaurerSession(): Observable<any> {
    return this.http.get(`${this.base}/moi`).pipe(
      tap({
        next: () => { this.sessionActive = true; },
        error: () => { this.sessionActive = false; this.token = null; },
      }),
    );
  }

  logout(): void {
    // Efface le cookie de session côté API puis l'état local.
    this.http.post(`${this.base}/auth/logout`, {}).subscribe({ next: () => {}, error: () => {} });
    this.token = null;
    this.sessionActive = false;
  }

  moi() { return this.http.get(`${this.base}/moi`, { headers: this.headers() }); }
  societe() { return this.http.get(`${this.base}/societe`, { headers: this.headers() }); }
  updateSociete(body: any) { return this.http.put(`${this.base}/societe`, body, { headers: this.headers() }); }
  exercices() { return this.http.get(`${this.base}/exercices`, { headers: this.headers() }); }
  journaux() { return this.http.get(`${this.base}/journaux`, { headers: this.headers() }); }
  comptes(exerciceId: number) { return this.http.get(`${this.base}/comptes?exerciceId=${exerciceId}`, { headers: this.headers() }); }
  ecritures(exerciceId: number, statut?: string, compte?: string, annee?: number) {
    const q = new URLSearchParams({ exerciceId: String(exerciceId) });
    if (statut) q.set("statut", statut);
    if (compte) q.set("compte", compte);
    if (annee) q.set("annee", String(annee));
    return this.http.get(`${this.base}/ecritures?${q.toString()}`, { headers: this.headers() });
  }
  getEcriture(id: number) { return this.http.get(`${this.base}/ecritures/${id}`, { headers: this.headers() }); }
  creerEcriture(body: any) { return this.http.post(`${this.base}/ecritures`, body, { headers: this.headers() }); }
  modifierEcriture(id: number, body: any) { return this.http.put(`${this.base}/ecritures/${id}`, body, { headers: this.headers() }); }
  validerEcriture(id: number) { return this.http.post(`${this.base}/ecritures/${id}/valider`, {}, { headers: this.headers() }); }
  validerMasse(ids: number[]) { return this.http.post(`${this.base}/ecritures/valider-masse`, { ids }, { headers: this.headers() }); }
  devaliderEcriture(id: number) { return this.http.post(`${this.base}/ecritures/${id}/devalider`, {}, { headers: this.headers() }); }
  balance(exerciceId: number, annee?: number) { return this.http.get(`${this.base}/etats/balance?exerciceId=${exerciceId}${annee ? `&annee=${annee}` : ""}`, { headers: this.headers() }); }
  grandLivre(exerciceId: number, compte?: string, annee?: number) { return this.http.get(`${this.base}/etats/grand-livre?exerciceId=${exerciceId}${compte ? `&compte=${compte}` : ""}${annee ? `&annee=${annee}` : ""}`, { headers: this.headers() }); }
  cles() { return this.http.get(`${this.base}/configuration/cles`, { headers: this.headers() }); }
  setCle(service: string, valeur: string) { return this.http.put(`${this.base}/configuration/cles/${service}`, { valeur }, { headers: this.headers() }); }
  flux(statut?: string, annee?: number) {
    const q = new URLSearchParams();
    if (statut) q.set("statut", statut);
    if (annee) q.set("annee", String(annee));
    const qs = q.toString();
    return this.http.get(`${this.base}/flux${qs ? "?" + qs : ""}`, { headers: this.headers() });
  }
  suggestionFlux(id: number) { return this.http.post(`${this.base}/flux/${id}/suggestion`, {}, { headers: this.headers() }); }
  corrigerFlux(id: number) { return this.http.post(`${this.base}/flux/${id}/corriger`, {}, { headers: this.headers() }); }
  validerSelection(exerciceId: number, ids: number[], lignesParFlux?: Record<number, any[]>) {
    return this.http.post(`${this.base}/flux/valider-selection`, { exerciceId, ids, ...(lignesParFlux ? { lignesParFlux } : {}) }, { headers: this.headers() });
  }
  uploadPiece(file: File, fluxId?: number, ecritureId?: number, categorie?: string, datePiece?: string) {
    const q = new URLSearchParams({ nom: file.name });
    if (fluxId) q.set("fluxId", String(fluxId));
    if (ecritureId) q.set("ecritureId", String(ecritureId));
    if (categorie) q.set("categorie", categorie);
    // Chantier 1 FEC : date métier du document (JJ/MM/AAAA) → colonne FEC PieceDate.
    if (datePiece) q.set("datePiece", datePiece);
    return this.http.post(`${this.base}/pieces?${q.toString()}`, file, { headers: this.headers() });
  }
  /** JUS-36 : justification en masse — une PJ rattachée à toutes les écritures sélectionnées. */
  justifierSelection(ids: number[], pieceId: number) {
    return this.http.post(`${this.base}/ecritures/justifier-selection`, { ids, pieceId }, { headers: this.headers() });
  }
  pieces(fluxId?: number, ecritureId?: number) {
    const q = new URLSearchParams();
    if (fluxId) q.set("fluxId", String(fluxId));
    if (ecritureId) q.set("ecritureId", String(ecritureId));
    const qs = q.toString();
    return this.http.get(`${this.base}/pieces${qs ? "?" + qs : ""}`, { headers: this.headers() });
  }
  piece(id: number) { return this.http.get(`${this.base}/pieces/${id}`, { headers: this.headers() }); }
  supprimerPiece(id: number) { return this.http.delete(`${this.base}/pieces/${id}`, { headers: this.headers() }); }
  telechargerPiece(id: number) {
    return this.http.get(`${this.base}/pieces/${id}/fichier`, { headers: this.headers(), responseType: "blob" });
  }
  memesTiers(fluxId: number) { return this.http.get(`${this.base}/flux/memes-tiers?fluxId=${fluxId}`, { headers: this.headers() }); }
  suggestionDocument(fluxIds: number[], pieceIds?: number[], opts?: any) {
    return this.http.post(`${this.base}/flux/suggestion-document`, { fluxIds, pieceIds, ...(opts ?? {}) }, { headers: this.headers() });
  }
  odModeles() { return this.http.get(`${this.base}/od-modeles`, { headers: this.headers() }); }
  creerModele(body: any) { return this.http.post(`${this.base}/od-modeles`, body, { headers: this.headers() }); }
  supprimerModele(id: number) { return this.http.delete(`${this.base}/od-modeles/${id}`, { headers: this.headers() }); }
  genererModele(id: number, exerciceId: number, date?: string) {
    return this.http.post(`${this.base}/od-modeles/${id}/generer`, { exerciceId, ...(date ? { date } : {}) }, { headers: this.headers() });
  }
  executerModeles(exerciceId: number) { return this.http.post(`${this.base}/od-modeles/executer`, { exerciceId }, { headers: this.headers() }); }
  odRegularisations() { return this.http.get(`${this.base}/od/regularisations`, { headers: this.headers() }); }
  odRegularisation(exerciceId: number, type: string, lignes: any[]) {
    return this.http.post(`${this.base}/od/regularisation`, { exerciceId, type, lignes }, { headers: this.headers() });
  }
  odSuggestion(libelle: string, montant?: number) {
    return this.http.post(`${this.base}/od/suggestion`, { libelle, ...(montant ? { montant } : {}) }, { headers: this.headers() });
  }
  profilsRegularisation() { return this.http.get(`${this.base}/profils-regularisation`, { headers: this.headers() }); }
  creerProfilRegularisation(body: any) { return this.http.post(`${this.base}/profils-regularisation`, body, { headers: this.headers() }); }
  supprimerProfilRegularisation(id: number) { return this.http.delete(`${this.base}/profils-regularisation/${id}`, { headers: this.headers() }); }
  compteDeResultat(exerciceId: number, annee?: number) { return this.http.get(`${this.base}/etats/compte-de-resultat?exerciceId=${exerciceId}${annee ? `&annee=${annee}` : ""}`, { headers: this.headers() }); }
  bilan(exerciceId: number, annee?: number) { return this.http.get(`${this.base}/etats/bilan?exerciceId=${exerciceId}${annee ? `&annee=${annee}` : ""}`, { headers: this.headers() }); }
  sig(exerciceId: number, annee?: number) { return this.http.get(`${this.base}/etats/sig?exerciceId=${exerciceId}${annee ? `&annee=${annee}` : ""}`, { headers: this.headers() }); }
  comparaison(exerciceIds: number[], annees?: number[]) {
    const q = new URLSearchParams({ exerciceIds: exerciceIds.join(",") });
    if (annees?.length) q.set("annees", annees.join(","));
    return this.http.get(`${this.base}/etats/comparaison?${q.toString()}`, { headers: this.headers() });
  }
  /** HIS-10 : clôture manuelle (rattrapage) d'une année passée — aucun nouvel exercice ouvert. */
  cloturerAnnee(exerciceId: number, annee: number, dateCloture?: string) {
    return this.http.post(`${this.base}/exercices/${exerciceId}/cloturer-annee`, { annee, ...(dateCloture ? { dateCloture } : {}) }, { headers: this.headers() });
  }
  cloturerExercice(id: number, dateCloture: string) {
    return this.http.post(`${this.base}/exercices/${id}/cloturer`, { dateCloture }, { headers: this.headers() });
  }
  deverrouillerExercice(id: number, motif: string) {
    return this.http.post(`${this.base}/exercices/${id}/deverrouiller`, { motif }, { headers: this.headers() });
  }
  /** Barème IS paramétrable (paramètre légal national, HIS-11) : tranches effectives d'une année d'application. */
  getBaremeIS(annee: number) {
    return this.http.get(`${this.base}/bareme-is?annee=${annee}`, { headers: this.headers() });
  }
  /** Remplace les tranches d'une année d'application (réservé ADMINISTRATEUR). */
  putBaremeIS(anneeApplication: number, tranches: any[]) {
    return this.http.put(`${this.base}/bareme-is`, { anneeApplication, tranches }, { headers: this.headers() });
  }

  // ---------- P2 : banque (BAN), TVA, FE, EDI, TOTP, configuration ----------
  connexionsBancaires() { return this.http.get(`${this.base}/connexions-bancaires`, { headers: this.headers() }); }
  enregistrerIdentifiantsBanque(fournisseur: string, identifiants: any) {
    return this.http.put(`${this.base}/connexions-bancaires/${fournisseur}`, { identifiants }, { headers: this.headers() });
  }
  supprimerConnexionBancaire(fournisseur: string) { return this.http.delete(`${this.base}/connexions-bancaires/${fournisseur}`, { headers: this.headers() }); }
  testerConnexionBanque(fournisseur: string) { return this.http.post(`${this.base}/connexions-bancaires/${fournisseur}/tester`, {}, { headers: this.headers() }); }
  synchroniserBanque(fournisseur: string, annee?: number) { return this.http.post(`${this.base}/connexions-bancaires/${fournisseur}/synchroniser`, annee ? { annee } : {}, { headers: this.headers() }); }
  // ---------- P1 intégrateur bancaire universel (BAN-19…22, STD §9.6 lots 2–3) ----------
  integrateurBanques() { return this.http.get(`${this.base}/connexions-bancaires/integrateur/banques`, { headers: this.headers() }); }
  integrateurSession(banqueId: string, iban?: string) {
    return this.http.post(`${this.base}/connexions-bancaires/integrateur/sessions`, iban ? { banqueId, iban } : { banqueId }, { headers: this.headers() });
  }
  /** Retour SCA public (protégé par le state token) — appelé par l'écran intégrateur au retour
   *  de la redirection de la banque (finition SCA, incrément 2). */
  integrateurRetour(code: string, session: string) {
    return this.http.get(`${this.base}/connexions-bancaires/integrateur/retour?code=${encodeURIComponent(code)}&session=${encodeURIComponent(session)}`, { headers: this.headers() });
  }
  integrateurSynchroniser(connexionId: number, annee?: number) {
    return this.http.post(`${this.base}/connexions-bancaires/integrateur/synchroniser`, annee ? { connexionId, annee } : { connexionId }, { headers: this.headers() });
  }
  banqueConnexions() { return this.http.get(`${this.base}/banque/connexions`, { headers: this.headers() }); }
  creerBanqueConnexion(body: any) { return this.http.post(`${this.base}/banque/connexions`, body, { headers: this.headers() }); }
  synchroniserConnexion(id: number, annee?: number) { return this.http.post(`${this.base}/banque/connexions/${id}/synchroniser`, annee ? { annee } : {}, { headers: this.headers() }); }
  renouvelerSCA(id: number) { return this.http.post(`${this.base}/banque/connexions/${id}/renouveler-sca`, {}, { headers: this.headers() }); }
  rappelsSCA() { return this.http.get(`${this.base}/banque/rappels-sca`, { headers: this.headers() }); }
  importCsvBanque(csv: string, compteIban?: string) { return this.http.post(`${this.base}/banque/import-csv`, { csv, compteIban }, { headers: this.headers() }); }
  importExportBanque(file: File) {
    const q = new URLSearchParams({ nom: file.name });
    return this.http.post(`${this.base}/banque/import-export?${q.toString()}`, file, { headers: this.headers() });
  }
  deposerDocumentBanque(file: File, categorie: "FACTURE" | "RELEVE") {
    const q = new URLSearchParams({ nom: file.name, categorie });
    return this.http.post(`${this.base}/pieces?${q.toString()}`, file, { headers: this.headers() });
  }
  importCsvFlux(contenu: string) {
    return this.http.post(`${this.base}/flux/import-csv`, { contenu }, { headers: this.headers() });
  }
  rapprochement() { return this.http.get(`${this.base}/flux/rapprochement`, { headers: this.headers() }); }
  recupererPieces(id: number) { return this.http.post(`${this.base}/banque/connexions/${id}/pieces`, {}, { headers: this.headers() }); }
  lettrage(code?: string) { return this.http.get(`${this.base}/lettrage${code ? `?code=${code}` : ""}`, { headers: this.headers() }); }
  lettrer(body: any) { return this.http.post(`${this.base}/ecritures/lettrer`, body, { headers: this.headers() }); }

  tvaParametre() { return this.http.get(`${this.base}/tva/parametre`, { headers: this.headers() }); }
  setTvaParametre(regime: string, dateEffet: string) { return this.http.put(`${this.base}/tva/parametre`, { regime, dateEffet }, { headers: this.headers() }); }
  tvaDeclarations(exerciceId?: number) { return this.http.get(`${this.base}/tva/declarations${exerciceId ? `?exerciceId=${exerciceId}` : ""}`, { headers: this.headers() }); }
  tvaCalculer(exerciceId: number, periode: string) { return this.http.post(`${this.base}/tva/declarations/calculer`, { exerciceId, periode }, { headers: this.headers() }); }
  tvaValider(id: number) { return this.http.post(`${this.base}/tva/declarations/${id}/valider`, {}, { headers: this.headers() }); }

  factures() { return this.http.get(`${this.base}/factures`, { headers: this.headers() }); }
  creerFacture(body: any) { return this.http.post(`${this.base}/factures`, body, { headers: this.headers() }); }
  emettreFacture(id: number) { return this.http.post(`${this.base}/factures/${id}/emettre`, {}, { headers: this.headers() }); }
  cycleFacture(id: number, statut: string) { return this.http.post(`${this.base}/factures/${id}/cycle`, { statut }, { headers: this.headers() }); }
  relancerFacture(id: number) { return this.http.post(`${this.base}/factures/${id}/relancer`, {}, { headers: this.headers() }); }
  comptabiliserFacture(id: number) { return this.http.post(`${this.base}/factures/${id}/comptabiliser`, {}, { headers: this.headers() }); }
  feReception(body: any) { return this.http.post(`${this.base}/fe/reception`, body, { headers: this.headers() }); }
  feConformite() { return this.http.get(`${this.base}/fe/conformite`, { headers: this.headers() }); }

  ediLiasses(exerciceId?: number) { return this.http.get(`${this.base}/edi/liasses${exerciceId ? `?exerciceId=${exerciceId}` : ""}`, { headers: this.headers() }); }
  ediGenerer(exerciceId: number, type: string) { return this.http.post(`${this.base}/edi/liasses/generer`, { exerciceId, type }, { headers: this.headers() }); }
  ediValider(id: number) { return this.http.post(`${this.base}/edi/liasses/${id}/valider`, {}, { headers: this.headers() }); }
  ediEnvoyer(id: number) { return this.http.post(`${this.base}/edi/liasses/${id}/envoyer`, {}, { headers: this.headers() }); }
  ediStatut(id: number, statut: string) { return this.http.post(`${this.base}/edi/liasses/${id}/statut`, { statut }, { headers: this.headers() }); }
  ediExport(id: number, format: "edi" | "pdf") {
    if (format === "pdf") {
      return this.http.get(`${this.base}/edi/liasses/${id}/export?format=pdf`, { headers: this.headers(), responseType: "blob" });
    }
    return this.http.get(`${this.base}/edi/liasses/${id}/export?format=edi`, { headers: this.headers(), responseType: "text" });
  }
  ediCalendrier() { return this.http.get(`${this.base}/edi/calendrier`, { headers: this.headers() }); }

  // Exports états : via HttpClient (header Authorization) + responseType adapté — jamais en lien <a href> direct
  // `annee` = filtre « Année » de la page États (année passée sélectionnée) : l'export ne retient que les écritures de cette année
  exportFec(exerciceId: number, annee?: number) {
    return this.http.get(`${this.base}/exports/fec?exerciceId=${exerciceId}${annee ? `&annee=${annee}` : ""}`, { headers: this.headers(), responseType: "text" });
  }
  exportCRCsv(exerciceId: number, annee?: number) {
    return this.http.get(`${this.base}/exports/compte-de-resultat?exerciceId=${exerciceId}${annee ? `&annee=${annee}` : ""}&format=csv`, { headers: this.headers(), responseType: "text" });
  }
  exportCRPdf(exerciceId: number, annee?: number, theme?: string) {
    return this.http.get(`${this.base}/exports/compte-de-resultat?exerciceId=${exerciceId}${annee ? `&annee=${annee}` : ""}&format=pdf${theme ? `&theme=${theme}` : ""}`, { headers: this.headers(), responseType: "blob" });
  }
  // Maquette 17 : exports Bilan détaillé et Bilan + Résultat — `theme` = saison active reproduite sur le PDF
  exportBilan(exerciceId: number, format: "pdf" | "csv", annee?: number, theme?: string, annees?: number[]): Observable<any> {
    const q = new URLSearchParams({ exerciceId: String(exerciceId), format });
    if (annee) q.set("annee", String(annee));
    if (annees?.length) q.set("annees", annees.join(","));
    if (theme) q.set("theme", theme);
    const url = `${this.base}/exports/bilan?${q.toString()}`;
    return format === "pdf"
      ? this.http.get(url, { headers: this.headers(), responseType: "blob" })
      : this.http.get(url, { headers: this.headers(), responseType: "text" });
  }
  exportBilanComplet(exerciceId: number, format: "pdf" | "csv", annee?: number, theme?: string, annees?: number[]): Observable<any> {
    const q = new URLSearchParams({ exerciceId: String(exerciceId), format });
    if (annee) q.set("annee", String(annee));
    if (annees?.length) q.set("annees", annees.join(","));
    if (theme) q.set("theme", theme);
    const url = `${this.base}/exports/bilan-complet?${q.toString()}`;
    return format === "pdf"
      ? this.http.get(url, { headers: this.headers(), responseType: "blob" })
      : this.http.get(url, { headers: this.headers(), responseType: "text" });
  }

  clesStatut() { return this.http.get(`${this.base}/configuration/cles/statut`, { headers: this.headers() }); }
  conservation() { return this.http.get(`${this.base}/configuration/conservation`, { headers: this.headers() }); }
  totpInit() { return this.http.post(`${this.base}/auth/totp/init`, {}, { headers: this.headers() }); }
  totpActiver(secret: string, code: string) { return this.http.post(`${this.base}/auth/totp/activer`, { secret, code }, { headers: this.headers() }); }
  totpDesactiver(code: string) { return this.http.post(`${this.base}/auth/totp/desactiver`, { code }, { headers: this.headers() }); }
  chargerIaBanque(fournisseur: string, annee?: number) {
    return this.http.post(`${this.base}/connexions-bancaires/${fournisseur}/charger-ia`, annee ? { annee } : {}, { headers: this.headers() });
  }
  /** BAN-18 : années réellement disponibles chez le connecteur Studio (peuple le filtre « Année à charger »). */
  anneesDisponiblesBanque(fournisseur: string) {
    return this.http.get(`${this.base}/connexions-bancaires/${fournisseur}/annees-disponibles`, { headers: this.headers() });
  }
  changerMotDePasse(ancien: string, nouveau: string) {
    return this.http.post(`${this.base}/auth/changer-mot-de-passe`, { ancien, nouveau }, { headers: this.headers() });
  }

  // ---------- JUS (SFD §6.14) ----------
  ecrituresJustification(exerciceId: number, justification: string) {
    return this.http.get(`${this.base}/ecritures?exerciceId=${exerciceId}&justification=${justification}`, { headers: this.headers() });
  }
  exonerationEcriture(id: number, exoneration: boolean, motif = "") {
    return this.http.put(`${this.base}/ecritures/${id}/exoneration`, { exoneration, motif }, { headers: this.headers() });
  }
  compteursJustification(exerciceId: number) {
    return this.http.get(`${this.base}/justificatifs/compteurs?exerciceId=${exerciceId}`, { headers: this.headers() });
  }
  lotsTransmission() { return this.http.get(`${this.base}/justificatifs/lots`, { headers: this.headers() }); }
  creerLot(nom: string, ecritureIds: number[]) {
    return this.http.post(`${this.base}/justificatifs/lots`, { nom, ecritureIds }, { headers: this.headers() });
  }
  transmettreLot(id: number, accuse?: string) {
    return this.http.post(`${this.base}/justificatifs/lots/${id}/transmettre`, accuse ? { accuse } : {}, { headers: this.headers() });
  }
  pieceEcritures(pieceId: number) { return this.http.get(`${this.base}/pieces/${pieceId}/ecritures`, { headers: this.headers() }); }
  rattacherPieceEcritures(pieceId: number, ecritureIds: number[]) {
    return this.http.post(`${this.base}/pieces/${pieceId}/ecritures`, { ecritureIds }, { headers: this.headers() });
  }

  // ---------- Organisation (SFD §6.12) + habilitations (SFD §6.13) ----------
  organisation() { return this.http.get(`${this.base}/organisation`, { headers: this.headers() }); }
  /** ORG-03 : chargement manuel du guide de comptabilité interne (HTML/PDF textuel/TXT, rôle CLÔTURE). */
  chargerGuide(file: File) {
    return this.http.post(`${this.base}/organisation/guide?nom=${encodeURIComponent(file.name)}`, file, { headers: this.headers() });
  }
  utilisateurs() { return this.http.get(`${this.base}/utilisateurs`, { headers: this.headers() }); }
  setRoleUtilisateur(id: number, role: string) {
    return this.http.put(`${this.base}/utilisateurs/${id}/role`, { role }, { headers: this.headers() });
  }
  register(email: string, password: string) { return this.http.post(`${this.base}/auth/register`, { email, password }); }
  demandesAdmin() { return this.http.get(`${this.base}/admin/demandes`, { headers: this.headers() }); }
  decisionDemande(id: number, decision: "VALIDER" | "REFUSER") {
    return this.http.put(`${this.base}/admin/demandes/${id}`, { decision }, { headers: this.headers() });
  }
  motDePasseOublie(email: string) { return this.http.post(`${this.base}/auth/mot-de-passe-oublie`, { email }); }
  reinitialiserMdp(token: string, nouveau: string) {
    return this.http.post(`${this.base}/auth/reinitialiser`, { token, nouveau });
  }

  // ---------- TRV-05 avancé ----------
  agingTdb(exerciceId: number, annee?: number) {
    return this.http.get(`${this.base}/tableaux-de-bord/aging?exerciceId=${exerciceId}${annee ? `&annee=${annee}` : ""}`, { headers: this.headers() });
  }
  loginTotp(email: string, password: string, totp?: string) {
    return this.http.post(`${this.base}/auth/login`, { email, password, ...(totp ? { totp } : {}) });
  }
}
