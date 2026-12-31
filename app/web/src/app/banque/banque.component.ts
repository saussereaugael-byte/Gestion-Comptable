import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";
import { BanqueAnneesService } from "./banque-annees.service";

/** Maquette 07 — Connexion bancaire : fournisseurs Qonto/Shine, connexions PSD2, import CSV, rapprochement (BAN-01…12). */
@Component({
  selector: "app-banque",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar"><h1>Connexion bancaire</h1></header>

    <p class="muted"><a routerLink="/banque/integrateur">→ Intégrateur universel : connecter n'importe quel établissement via le catalogue PSD2 et le consentement SCA standardisé (BAN-19…22, maquette 18)</a></p>

    <section aria-labelledby="t-fournisseurs">
      <h2 id="t-fournisseurs">Fournisseurs supportés (BAN-01)</h2>
      <label for="annee">Année à charger (BAN-18) — « Toutes les années » récupère depuis la plus ancienne écriture disponible ; sinon, seules les écritures de l'année choisie sont chargées :</label>
      <select id="annee" name="annee" [(ngModel)]="anneeSelectionnee">
        <option [ngValue]="''">Toutes les années</option>
        <option *ngFor="let a of anneesFiltre" [ngValue]="a">{{ a }}</option>
      </select>
      <button type="button" class="btn-ia-icon" (click)="identifierAnneeAncienne()" title="Années disponibles chez Shine (lecture seule, aucune écriture importée) — peuple le filtre et sélectionne la plus ancienne" aria-label="Années disponibles chez Shine, lecture seule, peuple le filtre d'années"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><circle cx="10.5" cy="10.5" r="6.5" fill="none" stroke="#FFC107" stroke-width="2.4"/><path d="M15.5 15.5 L21 21" stroke="#FFC107" stroke-width="2.4" stroke-linecap="round"/></svg></button>
      <table>
        <caption class="sr-only">Fournisseurs de connexion bancaire et leur état</caption>
        <tr><th scope="col">Fournisseur</th><th scope="col">État</th><th scope="col">Identifiants</th><th scope="col">Actions</th></tr>
        <tr *ngFor="let f of fournisseurs">
          <td>{{ f.nom }}</td>
          <td><span class="badge" [class.ok]="f.connecte" [class.ko]="!f.connecte">{{ f.connecte ? "Connecté" : "Non connecté" }}</span></td>
          <td>
            <label class="sr-only" [attr.for]="'id-' + f.id">Identifiants {{ f.nom }} (champs : {{ f.champsRequis.join(', ') }})</label>
            <input [id]="'id-' + f.id" type="password" [placeholder]="f.champsRequis.join(' + ')" [(ngModel)]="identifiants[f.id]" autocomplete="off" />
          </td>
          <td>
            <button class="btn-small" *ngIf="f.id === 'SHINE'" (click)="connecterOauth(f.id)" [attr.aria-label]="'Se connecter à ' + f.nom + ' par redirection OAuth (récupération du token)'">Se connecter à Shine</button>
            <button class="btn-small" (click)="enregistrer(f.id)">Enregistrer</button>
            <button class="btn-small" (click)="tester(f.id)">Tester</button>
            <button class="btn-small" (click)="synchroniser(f.id)">Synchroniser</button>
            <button type="button" class="btn-ia-icon" *ngIf="f.id === 'SHINE'" (click)="chargerIa(f.id)" [title]="'Charger via l’IA (connecteur Studio Shine) — solution de secours pour ' + f.nom" [attr.aria-label]="'Charger les écritures via l’IA (connecteur Studio Shine, solution de secours) pour ' + f.nom"><svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true" focusable="false"><path d="M10 2 L11.7 8.3 L18 10 L11.7 11.7 L10 18 L8.3 11.7 L2 10 L8.3 8.3 Z" fill="#FFC107"/><path d="M18 13 L18.9 16.1 L22 17 L18.9 17.9 L18 21 L17.1 17.9 L14 17 L17.1 16.1 Z" fill="#FFC107"/></svg></button>
            <button class="btn-small danger" (click)="supprimer(f.id)" [attr.aria-label]="'Supprimer la connexion ' + f.nom">Supprimer</button>
          </td>
        </tr>
      </table>
      <p class="muted">Les identifiants sont chiffrés au repos (AES-256-GCM) et jamais renvoyés ni journalisés (CFG-06). Saisie masquée.</p>
    </section>

    <section aria-labelledby="t-psd2">
      <h2 id="t-psd2">Connexions PSD2 déclaratives (agrégateur, clé API BANQUE)</h2>
      <form (ngSubmit)="creerConnexion()">
        <label for="banque">Banque / agrégateur</label>
        <input id="banque" name="banque" [(ngModel)]="nouvelle.banque" required placeholder="ex. Powens/Bridge" />
        <label for="iban">IBAN du compte</label>
        <input id="iban" name="iban" [(ngModel)]="nouvelle.compteIban" required placeholder="FR76 …" />
        <button type="submit" class="btn-primary">Connecter le compte</button>
      </form>
      <table>
        <caption class="sr-only">Connexions PSD2 déclaratives</caption>
        <tr><th scope="col">Banque</th><th scope="col">IBAN</th><th scope="col">Consentement SCA</th><th scope="col">Statut</th><th scope="col">Actions</th></tr>
        <tr *ngFor="let c of connexions">
          <td>{{ c.banque }}</td>
          <td>{{ c.compteIban }}</td>
          <td>du {{ c.consentementDu }} → expire {{ c.consentementExpireLe }}</td>
          <td><span class="badge" [class.ok]="c.statut === 'ACTIF'" [class.warn]="c.statut === 'SCA_A_RENOUVELER'">{{ c.statut }}</span></td>
          <td>
            <button class="btn-small" (click)="synchro(c.id)">Synchroniser (BAN-10)</button>
            <button class="btn-small" (click)="renouveler(c.id)">Renouveler SCA</button>
            <button class="btn-small" (click)="recupPieces(c.id)">Pièces (BAN-04)</button>
          </td>
        </tr>
      </table>
      <h3>Rappels SCA (90 jours, BAN-02)</h3>
      <ul><li *ngFor="let r of rappels">{{ r.banque }} — {{ r.compteIban }} : expire le {{ r.expireLe }}</li></ul>
    </section>

    <section aria-labelledby="t-import-manuel">
      <h2 id="t-import-manuel">Chargement manuel (mode dégradé, BAN-11/13/14/15)</h2>

      <fieldset class="justificatifs">
        <legend>Export comptable généré par l'application bancaire</legend>
        <p class="muted">Export comptable annualisé au format <strong>CSV, OFX ou QIF</strong> (détection automatique), tel que généré par l'application bancaire — déposé depuis le dossier <code>BANQUE_&lt;période&gt;</code> de l'export (BAN-11/15). Un seul fichier.</p>
        <div
          class="dropzone"
          [class.dragover]="dragOver['export']"
          (dragover)="$event.preventDefault(); dragOver['export'] = true"
          (dragleave)="dragOver['export'] = false"
          (drop)="onDrop($event, 'export')"
        >
          <label for="fichier-export">Glissez-déposez le fichier export ici, ou choisissez-le :</label>
          <input id="fichier-export" type="file" accept=".csv,.ofx,.qif,.qfx" (change)="onFiles($event, 'export')" />
        </div>
        <p role="status" aria-live="polite" class="muted">{{ statutExport }}</p>
      </fieldset>

      <fieldset class="justificatifs">
        <legend>Factures</legend>
        <p class="muted">Déposez les factures extraites (PDF, images) — classement dans le bac de pièces, détection de doublon par empreinte, indexation OCR (BAN-13).</p>
        <div
          class="dropzone"
          [class.dragover]="dragOver['factures']"
          (dragover)="$event.preventDefault(); dragOver['factures'] = true"
          (dragleave)="dragOver['factures'] = false"
          (drop)="onDrop($event, 'factures')"
        >
          <label for="fichiers-factures">Glissez-déposez les factures ici, ou choisissez-les :</label>
          <input id="fichiers-factures" type="file" multiple accept=".pdf,image/*" (change)="onFiles($event, 'factures')" />
        </div>
        <p role="status" aria-live="polite" class="muted">{{ statutFactures }}</p>
      </fieldset>

      <fieldset class="justificatifs">
        <legend>Relevés bancaires</legend>
        <p class="muted">Déposez <strong>tous les relevés bancaires</strong> de la période en une fois (multi-fichiers, PDF ou images) — détection de doublon par empreinte, indexation OCR (BAN-14).</p>
        <div
          class="dropzone"
          [class.dragover]="dragOver['releves']"
          (dragover)="$event.preventDefault(); dragOver['releves'] = true"
          (dragleave)="dragOver['releves'] = false"
          (drop)="onDrop($event, 'releves')"
        >
          <label for="fichiers-releves">Glissez-déposez les relevés bancaires ici, ou choisissez-les :</label>
          <input id="fichiers-releves" type="file" multiple accept=".pdf,image/*" (change)="onFiles($event, 'releves')" />
        </div>
        <p role="status" aria-live="polite" class="muted">{{ statutReleves }}</p>
      </fieldset>
    </section>

    <section aria-labelledby="t-rapprochement">
      <h2 id="t-rapprochement">Rapprochement bancaire (BAN-06)</h2>
      <button class="btn-small" (click)="chargerRapprochement()">Rafraîchir</button>
      <table>
        <caption class="sr-only">État du rapprochement à trois temps</caption>
        <tr><th scope="col">Flux</th><th scope="col">Pièce</th><th scope="col">Écriture</th><th scope="col">État</th></tr>
        <tr *ngFor="let r of rapprochement">
          <td>{{ r.libelle }} ({{ r.date }})</td>
          <td><span class="badge" [class.ok]="r.piece" [class.ko]="!r.piece">{{ r.piece ? "Présente" : "Manquante" }}</span></td>
          <td><span class="badge" [class.ok]="r.ecritureId" [class.ko]="!r.ecritureId">{{ r.ecritureId ? "Affecté" : "Non affecté" }}</span></td>
          <td><span class="badge" [class.ok]="r.statut === 'OK'" [class.warn]="r.statut === 'ALERTE'">{{ r.statut }}</span></td>
        </tr>
      </table>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `,
  styles: [`
    .btn-ia-icon { background: none; border: none; padding: 4px; margin: 0 2px; cursor: pointer; border-radius: 6px; line-height: 0; vertical-align: middle; }
    .btn-ia-icon:hover { background: var(--ice-note-bg); }
    .btn-ia-icon:focus-visible { outline: 3px solid var(--ice-accent); outline-offset: 2px; }
  `]
})
export class BanqueComponent implements OnInit {
  fournisseurs: any[] = [];
  identifiants: Record<string, string> = {};
  connexions: any[] = [];
  rappels: any[] = [];
  rapprochement: any[] = [];
  nouvelle = { banque: "", compteIban: "" };
  annees: number[] = [];
  anneeSelectionnee: number | "" = "";

  /** Années réellement présentes chez le connecteur Studio, historisées dans BanqueAnneesService (BAN-18) :
   * elles restent disponibles dans le filtre même après un changement d'écran pendant le chargement. */
  get anneesDisponibles(): number[] {
    return this.banqueAnnees.anneesDisponibles;
  }
  get plusAncienne(): number | null {
    return this.banqueAnnees.plusAncienne;
  }

  /** Années proposées dans le filtre : celles du connecteur si connues, sinon les exercices ouverts. */
  get anneesFiltre(): number[] {
    return this.anneesDisponibles.length > 0 ? this.anneesDisponibles : this.annees;
  }
  dragOver: Record<string, boolean> = {};
  statutExport = "";
  statutFactures = "";
  statutReleves = "";
  statut = "";

  constructor(private api: ApiService, private banqueAnnees: BanqueAnneesService) {}

  ngOnInit(): void {
    this.api.connexionsBancaires().subscribe({ next: (r: any) => (this.fournisseurs = r.fournisseurs ?? []), error: () => (this.statut = "Erreur chargement fournisseurs") });
    this.api.banqueConnexions().subscribe({ next: (r: any) => (this.connexions = r.connexions ?? []) });
    this.api.rappelsSCA().subscribe({ next: (r: any) => (this.rappels = r.rappels ?? []) });
    this.api.exercices().subscribe({ next: (r: any) => (this.annees = (r.exercices ?? []).map((e: any) => e.annee)) });
    const oauth = new URLSearchParams(window.location.search).get("oauth");
    if (oauth === "SHINE_OK") this.statut = "SHINE : connexion OAuth réussie, token d'accès récupéré.";
  }

  /** Connexion Shine par redirection OAuth2 : récupère l'URL d'autorisation puis y envoie le navigateur (retour sur /banque?oauth=SHINE_OK). */
  connecterOauth(f: string): void {
    // Revue sécurité points 2+3 : plus de lecture du token dans localStorage ni de ?token=.
    // Le cookie de session HttpOnly est joint automatiquement (credentials: "include").
    this.statut = `${f} : préparation de la redirection vers Shine…`;
    fetch(`api/v1/connexions-bancaires/${f}/oauth/autoriser`, { credentials: "include" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then((r: any) => { window.location.href = r.url; })
      .catch((e) => (this.statut = `Erreur connexion OAuth : ${e.message}`));
  }

  enregistrer(f: string): void {
    const brut = this.identifiants[f] ?? "";
    // champs requis du fournisseur : on découpe "champ1 + champ2" sur " + "
    const def = this.fournisseurs.find((x) => x.id === f);
    const champs = def?.champsRequis ?? [];
    const parties = brut.split(" + ").map((x) => x.trim());
    const identifiants: Record<string, string> = {};
    champs.forEach((c: string, i: number) => (identifiants[c] = parties[i] ?? parties[0] ?? ""));
    this.api.enregistrerIdentifiantsBanque(f, identifiants).subscribe({
      next: () => { this.statut = `${f} : identifiants enregistrés (chiffrés)`; this.ngOnInit(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  tester(f: string): void {
    this.api.testerConnexionBanque(f).subscribe({
      next: () => (this.statut = `${f} : connexion OK`),
      error: (e) => (this.statut = `${f} : échec (${e.status})`),
    });
  }
  synchroniser(f: string): void {
    this.api.synchroniserBanque(f, this.anneeSelectionnee === "" ? undefined : this.anneeSelectionnee).subscribe({
      next: (r: any) => (this.statut = `${f} (${r.mode ?? "OK"}${r.annee ? `, année ${r.annee}` : ""}) : ${r.importes ?? 0} importées, ${r.doublons ?? 0} doublons`),
      error: (e) => (this.statut = `Erreur synchro : ${e.error?.message ?? e.message}`),
    });
  }
  /** BAN-18 : interroge le connecteur Studio Shine pour connaître les années disponibles et la plus ancienne écriture.
   * Le résultat est historisé dans BanqueAnneesService dès réception : il alimente le filtre « Année à charger »
   * même si l'utilisateur a changé d'écran pendant le chargement. */
  identifierAnneeAncienne(): void {
    this.statut = "SHINE : interrogation du connecteur Studio pour les années disponibles…";
    this.banqueAnnees.charger("SHINE").subscribe({
      next: (r: any) => {
        // Par défaut on part de la plus ancienne écriture disponible.
        if (this.anneeSelectionnee === "" && this.plusAncienne) this.anneeSelectionnee = this.plusAncienne;
        this.statut = `SHINE : ${r.totalLignes ?? 0} écritures sur ${r.comptes ?? 0} compte(s) — années disponibles : ${this.anneesDisponibles.join(", ") || "—"}, plus ancienne : ${this.plusAncienne ?? "—"}. Filtre réglé sur « ${this.anneeSelectionnee || "Toutes les années"} ».`;
      },
      error: (e) => (this.statut = `Erreur années disponibles : ${e.error?.message ?? e.message}`),
    });
  }
  /** BAN-17 : chargement IA direct via le connecteur Studio Shine (sans connexion directe). */
  chargerIa(f: string): void {
    this.statut = `${f} : chargement IA via le connecteur Studio Shine…`;
    this.api.chargerIaBanque(f, this.anneeSelectionnee === "" ? undefined : this.anneeSelectionnee).subscribe({
      next: (r: any) => (this.statut = `${f} (${r.mode ?? "IA_CONNECTEUR"}${r.connecteur ? `, connecteur ${r.connecteur}` : ""}${r.annee ? `, année ${r.annee}` : ""}) : ${r.importes ?? 0} importées, ${r.doublons ?? 0} doublons, ${r.dejaEnComptabilite ?? 0} déjà en comptabilité`),
      error: (e) => (this.statut = `Erreur chargement IA : ${e.error?.message ?? e.message}`),
    });
  }
  supprimer(f: string): void {
    this.api.supprimerConnexionBancaire(f).subscribe({
      next: () => { this.statut = `${f} : connexion supprimée`; this.ngOnInit(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  creerConnexion(): void {
    this.api.creerBanqueConnexion(this.nouvelle).subscribe({
      next: () => { this.statut = "Compte connecté (consentement SCA 90 j tracé)"; this.ngOnInit(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  synchro(id: number): void {
    this.api.synchroniserConnexion(id, this.anneeSelectionnee === "" ? undefined : this.anneeSelectionnee).subscribe({
      next: (r: any) => (this.statut = `Synchro : mode ${r.mode ?? "OK"}${r.annee ? ` — année ${r.annee} uniquement` : ""}`),
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  renouveler(id: number): void {
    this.api.renouvelerSCA(id).subscribe({ next: () => (this.statut = "SCA renouvelé (+90 j)"), error: () => (this.statut = "Erreur renouvellement SCA") });
  }
  recupPieces(id: number): void {
    this.api.recupererPieces(id).subscribe({
      next: (r: any) => (this.statut = `${r.recuperees} pièce(s) récupérée(s) depuis l'espace bancaire (BAN-04)`),
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  onFiles(e: any, zone: string): void {
    const fichiers: File[] = Array.from(e.target.files ?? []);
    this.traiterZone(zone, fichiers);
    e.target.value = "";
  }

  onDrop(e: DragEvent, zone: string): void {
    e.preventDefault();
    this.dragOver[zone] = false;
    const fichiers: File[] = Array.from(e.dataTransfer?.files ?? []);
    this.traiterZone(zone, fichiers);
  }

  /** BAN-11 : zone « export » (un fichier CSV/OFX/QIF) ; BAN-13/14 : zones « factures » / « releves » (multi-fichiers). */
  private traiterZone(zone: string, fichiers: File[]): void {
    if (fichiers.length === 0) return;
    if (zone === "export") {
      const f = fichiers[0];
      this.statutExport = `Import de ${f.name}…`;
      this.api.importExportBanque(f).subscribe({
        next: (r: any) => (this.statutExport = `${f.name} (${r.format}) — ${r.message ?? `${r.importes} ligne(s) importée(s), ${r.doublons} doublon(s)`}`),
        error: (e) => (this.statutExport = `${f.name} : erreur (${e.error?.message ?? e.message})`),
      });
      return;
    }
    const categorie = zone === "factures" ? "FACTURE" : "RELEVE";
    const majStatut = (msg: string) => { if (zone === "factures") this.statutFactures = msg; else this.statutReleves = msg; };
    majStatut(`Dépôt de ${fichiers.length} document(s)…`);
    let faits = 0;
    for (const f of fichiers) {
      this.api.deposerDocumentBanque(f, categorie).subscribe({
        next: () => {
          faits++;
          majStatut(`${faits}/${fichiers.length} déposé(s)`);
        },
        error: (err) => {
          faits++;
          majStatut(err?.error?.code === "DOUBLON"
            ? `${f.name} : déjà déposé (empreinte identique)`
            : `${f.name} : erreur (${err?.error?.message ?? err.status})`);
        },
      });
    }
  }
  chargerRapprochement(): void {
    this.api.rapprochement().subscribe({
      next: (r: any) => (this.rapprochement = r.rapprochement ?? r.lignes ?? []),
      error: () => (this.statut = "Erreur rapprochement"),
    });
  }
}
