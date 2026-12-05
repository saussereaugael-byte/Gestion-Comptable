import { Injectable } from "@angular/core";
import { HttpClient, HttpHeaders } from "@angular/common/http";
import { Observable, tap } from "rxjs";

@Injectable({ providedIn: "root" })
export class ApiService {
  private base = "/api/v1";
  private token: string | null = localStorage.getItem("compta_token");

  constructor(private http: HttpClient) {}

  get isLoggedIn(): boolean {
    return !!this.token;
  }

  private headers(): HttpHeaders {
    return new HttpHeaders({ Authorization: `Bearer ${this.token}` });
  }

  login(email: string, password: string): Observable<any> {
    return this.http
      .post(`${this.base}/auth/login`, { email, password })
      .pipe(tap((r: any) => {
        this.token = r.token;
        localStorage.setItem("compta_token", r.token);
      }));
  }

  logout(): void {
    this.token = null;
    localStorage.removeItem("compta_token");
  }

  moi() { return this.http.get(`${this.base}/moi`, { headers: this.headers() }); }
  exercices() { return this.http.get(`${this.base}/exercices`, { headers: this.headers() }); }
  journaux() { return this.http.get(`${this.base}/journaux`, { headers: this.headers() }); }
  comptes(exerciceId: number) { return this.http.get(`${this.base}/comptes?exerciceId=${exerciceId}`, { headers: this.headers() }); }
  ecritures(exerciceId: number, statut?: string) {
    return this.http.get(`${this.base}/ecritures?exerciceId=${exerciceId}${statut ? `&statut=${statut}` : ""}`, { headers: this.headers() });
  }
  creerEcriture(body: any) { return this.http.post(`${this.base}/ecritures`, body, { headers: this.headers() }); }
  validerEcriture(id: number) { return this.http.post(`${this.base}/ecritures/${id}/valider`, {}, { headers: this.headers() }); }
  balance(exerciceId: number) { return this.http.get(`${this.base}/etats/balance?exerciceId=${exerciceId}`, { headers: this.headers() }); }
  grandLivre(exerciceId: number) { return this.http.get(`${this.base}/etats/grand-livre?exerciceId=${exerciceId}`, { headers: this.headers() }); }
  cles() { return this.http.get(`${this.base}/configuration/cles`, { headers: this.headers() }); }
  setCle(service: string, valeur: string) { return this.http.put(`${this.base}/configuration/cles/${service}`, { valeur }, { headers: this.headers() }); }
  flux(statut?: string) { return this.http.get(`${this.base}/flux${statut ? `?statut=${statut}` : ""}`, { headers: this.headers() }); }
  suggestionFlux(id: number) { return this.http.post(`${this.base}/flux/${id}/suggestion`, {}, { headers: this.headers() }); }
  validerSelection(exerciceId: number, ids: number[], lignesParFlux?: Record<number, any[]>) {
    return this.http.post(`${this.base}/flux/valider-selection`, { exerciceId, ids, ...(lignesParFlux ? { lignesParFlux } : {}) }, { headers: this.headers() });
  }
  uploadPiece(file: File, fluxId?: number, ecritureId?: number) {
    const q = new URLSearchParams({ nom: file.name });
    if (fluxId) q.set("fluxId", String(fluxId));
    if (ecritureId) q.set("ecritureId", String(ecritureId));
    return this.http.post(`${this.base}/pieces?${q.toString()}`, file, { headers: this.headers() });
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
  compteDeResultat(exerciceId: number) { return this.http.get(`${this.base}/etats/compte-de-resultat?exerciceId=${exerciceId}`, { headers: this.headers() }); }
  bilan(exerciceId: number) { return this.http.get(`${this.base}/etats/bilan?exerciceId=${exerciceId}`, { headers: this.headers() }); }
  sig(exerciceId: number) { return this.http.get(`${this.base}/etats/sig?exerciceId=${exerciceId}`, { headers: this.headers() }); }
  comparaison(exerciceIds: number[]) {
    return this.http.get(`${this.base}/etats/comparaison?exerciceIds=${exerciceIds.join(",")}`, { headers: this.headers() });
  }
  cloturerExercice(id: number, dateCloture: string) {
    return this.http.post(`${this.base}/exercices/${id}/cloturer`, { dateCloture }, { headers: this.headers() });
  }
  deverrouillerExercice(id: number, motif: string) {
    return this.http.post(`${this.base}/exercices/${id}/deverrouiller`, { motif }, { headers: this.headers() });
  }
}
