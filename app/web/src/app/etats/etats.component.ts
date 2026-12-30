import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";
import { ThemeService } from "../theme.service";

@Component({
  selector: "app-etats",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>États, exercices et clôture</h1>
      <nav aria-label="Navigation principale">
        <a routerLink="/ecritures">Écritures</a>
        <a routerLink="/affectation">Affectation bancaire</a>
        <a routerLink="/od">OD</a>
        <a routerLink="/balance">Balance</a>
      </nav>
    </header>

    <section aria-labelledby="t-exo">
      <h2 id="t-exo">Exercice</h2>
      <label for="exo">Exercice / année</label>
      <select id="exo" [ngModel]="valeurSelect" (ngModelChange)="onSelectExercice($event)">
        <option *ngFor="let e of exercices" [value]="e.id">{{ e.annee }} {{ e.verrouille ? '(clôturé le ' + e.dateCloture + ')' : '(en cours)' }}</option>
        <option *ngFor="let a of anneesSansExercice()" [value]="'annee:' + a">{{ a }} (écritures de {{ a }})</option>
      </select>
      <p class="muted" *ngIf="anneeFiltre">États filtrés sur l'année {{ anneeFiltre }} (écritures datées de {{ anneeFiltre }}, exercice {{ exerciceId }})</p>
      <p class="muted">Exports :
        <a href="#" (click)="telechargerFec(); $event.preventDefault()">FEC</a> ·
        <strong><a href="#" (click)="telechargerBilanComplet('pdf'); $event.preventDefault()">Bilan + Résultat (PDF)</a> ·
        <a href="#" (click)="telechargerBilanComplet('csv'); $event.preventDefault()">Bilan + Résultat (CSV)</a></strong>
        <span class="muted">(les PDF reprennent le visuel saisonnier actif : {{ saisonActive }})</span>
      </p>
    </section>

    <section aria-labelledby="t-cr" *ngIf="cr">
      <h2 id="t-cr">Compte de résultat (par nature)</h2>
      <p class="muted">Exports :
        <a href="#" (click)="telechargerCR('csv'); $event.preventDefault()">Compte de résultat (CSV)</a> ·
        <a href="#" (click)="telechargerCR('pdf'); $event.preventDefault()">Compte de résultat (PDF)</a>
      </p>
      <table>
        <caption class="sr-only">Compte de résultat de l'exercice sélectionné</caption>
        <tr><th scope="col">Compte</th><th scope="col">Libellé</th><th scope="col" class="num">Montant (€)</th></tr>
        <tr *ngFor="let l of cr.lignes">
          <td>{{ l.code }}</td><td>{{ l.libelle }}</td>
          <td class="num">
            <a [routerLink]="['/ecritures']" [queryParams]="anneeFiltre ? { compte: l.code, exerciceId: exerciceId, annee: anneeFiltre } : { compte: l.code, exerciceId: exerciceId }"
               [attr.aria-label]="'Voir les écritures du compte ' + l.code" title="Voir les écritures de ce poste">{{ l.montant | number: '1.2-2' }}</a>
          </td>
        </tr>
        <tr><td colspan="2"><strong>Total produits</strong></td><td class="num"><strong>{{ cr.totalProduits | number: '1.2-2' }}</strong></td></tr>
        <tr><td colspan="2"><strong>Total charges</strong></td><td class="num"><strong>{{ cr.totalCharges | number: '1.2-2' }}</strong></td></tr>
        <tr><td colspan="2"><strong>Résultat</strong></td><td class="num"><strong>{{ cr.resultat | number: '1.2-2' }}</strong></td></tr>
      </table>
    </section>

    <section aria-labelledby="t-sig" *ngIf="sig.length > 0">
      <h2 id="t-sig">Soldes intermédiaires de gestion</h2>
      <table>
        <caption class="sr-only">SIG de l'exercice sélectionné</caption>
        <tr><th scope="col">Poste</th><th scope="col" class="num">Montant (€)</th></tr>
        <tr *ngFor="let x of sig"><td>{{ x.libelle }}</td><td class="num">{{ x.montant | number: '1.2-2' }}</td></tr>
      </table>
    </section>

    <section aria-labelledby="t-bilan" *ngIf="bl">
      <h2 id="t-bilan">Bilan (détail par compte)</h2>
      <p class="muted">Exports :
        <a href="#" (click)="telechargerBilan('pdf'); $event.preventDefault()">Bilan (PDF)</a> ·
        <a href="#" (click)="telechargerBilan('csv'); $event.preventDefault()">Bilan (CSV)</a>
      </p>
      <table>
        <caption class="sr-only">Bilan détaillé : actif et passif par compte de l'exercice sélectionné</caption>
        <tr><th scope="col">Compte</th><th scope="col">Libellé</th><th scope="col" class="num">Montant (€)</th></tr>
        <tr *ngFor="let p of bl.actif.postes">
          <td><a [routerLink]="['/ecritures']" [queryParams]="anneeFiltre ? { compte: p.code, exerciceId: exerciceId, annee: anneeFiltre } : { compte: p.code, exerciceId: exerciceId }" [attr.aria-label]="'Voir les écritures du compte ' + p.code" title="Voir les écritures de ce compte"><code>{{ p.code }}</code></a></td>
          <td>{{ p.libelle }}</td>
          <td class="num">{{ p.montant | number: '1.2-2' }}</td>
        </tr>
        <tr><td colspan="2"><strong>Total actif</strong></td><td class="num"><strong>{{ bl.actif.total | number: '1.2-2' }}</strong></td></tr>
        <tr *ngFor="let p of bl.passif.postes">
          <td><a [routerLink]="['/ecritures']" [queryParams]="anneeFiltre ? { compte: p.code, exerciceId: exerciceId, annee: anneeFiltre } : { compte: p.code, exerciceId: exerciceId }" [attr.aria-label]="'Voir les écritures du compte ' + p.code" title="Voir les écritures de ce compte"><code>{{ p.code }}</code></a></td>
          <td>{{ p.libelle }}</td>
          <td class="num">{{ p.montant | number: '1.2-2' }}</td>
        </tr>
        <tr><td colspan="2"><strong>Total passif</strong></td><td class="num"><strong>{{ bl.passif.total | number: '1.2-2' }}</strong></td></tr>
      </table>
    </section>

    <section aria-labelledby="t-comp">
      <h2 id="t-comp">Comparaison d'exercices (HIS-02)</h2>
      <fieldset>
        <legend>Exercices à comparer (N en premier)</legend>
        <label *ngFor="let e of exercices">
          <input type="checkbox" [checked]="comparaisonIds.includes(e.id)" (change)="toggleComparaison(e.id)" />
          {{ e.annee }} {{ e.verrouille ? '(clôturé)' : '(en cours)' }}
        </label>
        <label *ngFor="let a of anneesSansExercice()">
          <input type="checkbox" [checked]="comparaisonAnnees.includes(a)" (change)="toggleComparaisonAnnee(a)" />
          {{ a }} (écritures)
        </label>
      </fieldset>
      <button class="btn-primary" (click)="comparer()">Comparer</button>
      <table *ngIf="comparaison">
        <caption class="sr-only">Comparaison d'exercices avec variations</caption>
        <tr><th scope="col">Exercice</th><th scope="col" class="num">Résultat (€)</th><th scope="col" class="num">Produits (€)</th><th scope="col" class="num">Charges (€)</th></tr>
        <tr *ngFor="let e of comparaison.etats">
          <td>{{ e.annee }} {{ e.cloture ? '(clôturé)' : '' }}{{ e.anneeEcritures ? '(écritures)' : '' }}</td>
          <td class="num">{{ e.resultat | number: '1.2-2' }}</td>
          <td class="num">{{ e.totalProduits | number: '1.2-2' }}</td>
          <td class="num">{{ e.totalCharges | number: '1.2-2' }}</td>
        </tr>
      </table>
      <ul *ngIf="comparaison">
        <li *ngFor="let v of comparaison.variations">
          Variation {{ v.annee }} vs {{ comparaison.exerciceReference }} — résultat :
          {{ v.resultat.valeur | number: '1.2-2' }} €
          <span *ngIf="v.resultat.pct !== null">({{ v.resultat.pct | number: '1.1-1' }} %)</span>
        </li>
      </ul>
    </section>

    <section aria-labelledby="t-cloture">
      <h2 id="t-cloture">Clôture (HIS-03/04/06/10)</h2>
      <p class="muted" *ngIf="!anneeFiltre">Clôture complète de l'exercice {{ exerciceAnnee }} : IS, soldation, verrouillage, ouverture de l'exercice {{ exerciceAnnee + 1 }} et report à nouveau.</p>
      <p class="muted" *ngIf="anneeFiltre && anneeFiltre !== exerciceAnnee">Vue filtrée sur {{ anneeFiltre }} (année passée) : le bouton ci-dessous effectue le <strong>rattrapage manuel de la clôture de {{ anneeFiltre }}</strong> — IS + soldation 6/7 contre 120 au 31/12/{{ anneeFiltre }} + report à nouveau au 01/01/{{ anneeFiltre + 1 }} — <strong>sans ouvrir de nouvel exercice ni verrouiller</strong> l'exercice {{ exerciceAnnee }}.</p>
      <label for="dateCloture">Date de clôture (JJ/MM/AAAA)</label>
      <input id="dateCloture" [(ngModel)]="dateCloture" [placeholder]="'31/12/' + (anneeFiltre ?? exerciceAnnee)" />
      <button class="btn-primary" *ngIf="!anneeFiltre || anneeFiltre === exerciceAnnee" (click)="cloturer()">Clôturer l'exercice {{ exerciceAnnee }} (ouverture {{ exerciceAnnee + 1 }})</button>
      <button class="btn-primary" *ngIf="anneeFiltre && anneeFiltre !== exerciceAnnee" (click)="cloturerAnnee()">Clôturer l'année {{ anneeFiltre }} (rattrapage manuel)</button>
      <label for="motif">Motif de dérogation (déverrouillage traçé)</label>
      <input id="motif" [(ngModel)]="motif" placeholder="qui, quand, pourquoi" />
      <button class="btn-small" (click)="deverrouiller()">Déverrouiller (dérogation tracée)</button>
      <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
    </section>
  `,
})
export class EtatsComponent implements OnInit {
  exercices: any[] = [];
  anneesEcritures: number[] = [];
  exerciceId = 0;
  exerciceAnnee = 0; // année de l'exercice en cours (cible réelle de la clôture)
  anneeFiltre: number | null = null; // année passée sélectionnée (écritures) — ex. 2022
  cr: any = null;
  sig: any[] = [];
  bl: any = null;
  comparaison: any = null;
  comparaisonIds: number[] = [];
  comparaisonAnnees: number[] = [];
  dateCloture = "";
  motif = "";
  statut = "";

  constructor(private api: ApiService, private theme: ThemeService) {}

  /** Saison active de l'utilisateur — reproduite sur tous les PDF exportés depuis cette page. */
  get saisonActive(): string {
    return this.theme.saisonActive();
  }

  /** Valeur du select : id d'exercice, ou "annee:<aaaa>" pour une année passée avec écritures. */
  get valeurSelect(): any {
    return this.anneeFiltre ? `annee:${this.anneeFiltre}` : this.exerciceId;
  }

  /** Années constatées dans les écritures mais sans exercice formel dédié (ex. 2022). */
  anneesSansExercice(): number[] {
    const anneesExos = new Set(this.exercices.map((e) => Number(e.annee)));
    return this.anneesEcritures.filter((a) => !anneesExos.has(a));
  }

  onSelectExercice(v: any): void {
    if (typeof v === "string" && v.startsWith("annee:")) {
      this.anneeFiltre = Number(v.slice(6));
    } else {
      this.exerciceId = Number(v);
      this.exerciceAnnee = Number(this.exercices.find((e: any) => e.id === this.exerciceId)?.annee ?? 0);
      this.anneeFiltre = null;
    }
    this.charger();
  }

  ngOnInit(): void {
    this.api.exercices().subscribe((r: any) => {
      this.exercices = r.exercices;
      this.anneesEcritures = r.anneesEcritures ?? [];
      this.exerciceId = this.exercices[0]?.id ?? 0;
      this.exerciceAnnee = Number(this.exercices[0]?.annee ?? 0);
      this.comparaisonIds = this.exercices.slice(0, 3).map((e: any) => e.id);
      this.comparaisonAnnees = this.anneesSansExercice().slice(0, 3);
      this.charger();
    });
  }

  charger(): void {
    if (!this.exerciceId) return;
    const annee = this.anneeFiltre ?? undefined;
    this.api.compteDeResultat(this.exerciceId, annee).subscribe((r: any) => (this.cr = r.compteDeResultat));
    this.api.sig(this.exerciceId, annee).subscribe((r: any) => (this.sig = r.sig));
    this.api.bilan(this.exerciceId, annee).subscribe((r: any) => (this.bl = r.bilan));
  }

  toggleComparaison(id: number): void {
    this.comparaisonIds.includes(id)
      ? (this.comparaisonIds = this.comparaisonIds.filter((x) => x !== id))
      : (this.comparaisonIds = [...this.comparaisonIds, id]);
  }

  toggleComparaisonAnnee(a: number): void {
    this.comparaisonAnnees.includes(a)
      ? (this.comparaisonAnnees = this.comparaisonAnnees.filter((x) => x !== a))
      : (this.comparaisonAnnees = [...this.comparaisonAnnees, a]);
  }

  comparer(): void {
    this.api.comparaison(this.comparaisonIds, this.comparaisonAnnees).subscribe((r: any) => (this.comparaison = r));
  }

  cloturer(): void {
    // Filtre sur l'année en cours (ou aucun filtre) : clôture COMPLÈTE de l'exercice (ouverture N+1)
    if (this.anneeFiltre && this.anneeFiltre !== this.exerciceAnnee) return;
    const dateCloture = this.dateCloture.trim() || `31/12/${this.exerciceAnnee}`;
    this.api.cloturerExercice(this.exerciceId, dateCloture).subscribe({
      next: (r: any) => {
        this.statut = `Exercice ${r.exercice.annee} clôturé le ${r.exercice.dateCloture}. Résultat : ${r.resultat} €. Report à nouveau : exercice ${r.exerciceSuivant?.annee ?? "—"}. Brouillards restants : ${r.brouillardsRestants}.`;
        this.ngOnInit();
      },
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }

  /** HIS-10 : rattrapage manuel de la clôture de l'année filtrée (année passée) — sans nouvel exercice. */
  cloturerAnnee(): void {
    if (!this.anneeFiltre || this.anneeFiltre === this.exerciceAnnee) return;
    const annee = this.anneeFiltre;
    const dateCloture = this.dateCloture.trim() || `31/12/${annee}`;
    this.api.cloturerAnnee(this.exerciceId, annee, dateCloture).subscribe({
      next: (r: any) => {
        this.statut = `Année ${r.annee} clôturée manuellement : résultat ${r.resultat} €, IS ${r.impot} € — soldation ${r.ecritureSoldation ?? "—"}, report à nouveau ${r.ecritureRAN ?? "—"} au 01/01/${annee + 1}. Aucun nouvel exercice ouvert, exercice ${this.exerciceAnnee} non verrouillé.`;
        this.ngOnInit();
      },
      error: (e) => (this.statut = "Clôture de l'année refusée : " + (e?.error?.message ?? e?.status)),
    });
  }

  deverrouiller(): void {
    this.api.deverrouillerExercice(this.exerciceId, this.motif).subscribe({
      next: () => { this.statut = "Dérogation tracée dans la piste d'audit (motif : " + this.motif + ")."; this.ngOnInit(); },
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }

  /** Téléchargement d'un export via l'ApiService (header Authorization) puis blob — jamais de lien <a href> direct vers l'API (401 « Token manquant »). */
  private telecharger(nom: string, contenu: Blob | string, type: string): void {
    const blob = contenu instanceof Blob ? contenu : new Blob([contenu], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = nom;
    a.click();
    URL.revokeObjectURL(url);
  }

  telechargerFec(): void {
    const annee = this.anneeFiltre ?? undefined; // l'extraction suit le filtre « Année » de la page
    this.api.exportFec(this.exerciceId, annee).subscribe({
      next: (csv) => this.telecharger(`FEC-exercice-${this.exerciceId}${annee ? `-${annee}` : ""}.csv`, csv, "text/csv"),
      error: (e) => (this.statut = "Export FEC impossible : " + (e?.error?.message ?? e.status)),
    });
  }

  telechargerCR(format: "csv" | "pdf"): void {
    const annee = this.anneeFiltre ?? undefined; // l'extraction suit le filtre « Année » de la page
    if (format === "csv") {
      this.api.exportCRCsv(this.exerciceId, annee).subscribe({
        next: (csv: string) => this.telecharger(`compte-de-resultat-${this.exerciceId}${annee ? `-${annee}` : ""}.csv`, csv, "text/csv"),
        error: (e: any) => (this.statut = "Export CR impossible : " + (e?.error?.message ?? e.status)),
      });
    } else {
      this.api.exportCRPdf(this.exerciceId, annee, this.saisonActive).subscribe({
        next: (pdf: Blob) => this.telecharger(`compte-de-resultat-${this.exerciceId}${annee ? `-${annee}` : ""}.pdf`, pdf, "application/pdf"),
        error: (e: any) => (this.statut = "Export CR impossible : " + (e?.error?.message ?? e.status)),
      });
    }
  }

  /** Export du bilan détaillé (maquette 17) — PDF au visuel saisonnier actif, ou CSV. Par défaut : année de la page + N-1. */
  telechargerBilan(format: "csv" | "pdf"): void {
    const annee = this.anneeFiltre ?? undefined;
    const nom = `bilan-${this.exerciceId}${annee ? `-${annee}` : ""}.${format}`;
    const erreur = (e: any) => (this.statut = "Export bilan impossible : " + (e?.error?.message ?? e.status));
    if (format === "pdf") {
      this.api.exportBilan(this.exerciceId, "pdf", annee, this.saisonActive).subscribe({
        next: (pdf: Blob) => this.telecharger(nom, pdf, "application/pdf"),
        error: erreur,
      });
    } else {
      this.api.exportBilan(this.exerciceId, "csv", annee, this.saisonActive).subscribe({
        next: (csv: string) => this.telecharger(nom, csv, "text/csv"),
        error: erreur,
      });
    }
  }

  /** Export « Bilan + Résultat » en haut de page (maquette 17) — un seul fichier, PDF saisonnier ou CSV. */
  telechargerBilanComplet(format: "csv" | "pdf"): void {
    const annee = this.anneeFiltre ?? undefined;
    const nom = `bilan-complet-${this.exerciceId}${annee ? `-${annee}` : ""}.${format}`;
    const erreur = (e: any) => (this.statut = "Export bilan complet impossible : " + (e?.error?.message ?? e.status));
    if (format === "pdf") {
      this.api.exportBilanComplet(this.exerciceId, "pdf", annee, this.saisonActive).subscribe({
        next: (pdf: Blob) => this.telecharger(nom, pdf, "application/pdf"),
        error: erreur,
      });
    } else {
      this.api.exportBilanComplet(this.exerciceId, "csv", annee, this.saisonActive).subscribe({
        next: (csv: string) => this.telecharger(nom, csv, "text/csv"),
        error: erreur,
      });
    }
  }
}
