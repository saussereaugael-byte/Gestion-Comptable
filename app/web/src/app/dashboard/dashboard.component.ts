import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

/** Maquette 01 — Tableau de bord : trésorerie, CA, créances/dettes, alertes (TRV-05). */
@Component({
  selector: "app-dashboard",
  standalone: true,
  imports: [CommonModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Tableau de bord</h1>
      <p class="muted" *ngIf="exercice">Exercice {{ exercice.annee }} — société {{ societe?.denomination }}</p>
      <button class="btn-small" (click)="charger()">↻ Rafraîchir</button>
    </header>

    <div class="cards" role="list">
      <div class="card" role="listitem">
        <h2>Trésorerie bancaire</h2>
        <p class="big">{{ tresorerie | number:'1.2-2' }} €</p>
        <p class="muted">{{ fluxEnAttente }} flux en attente d'affectation</p>
      </div>
      <div class="card" role="listitem">
        <h2>Chiffre d'affaires (exercice)</h2>
        <p class="big">{{ ca | number:'1.2-2' }} €</p>
        <p class="muted">Résultat : {{ resultat | number:'1.2-2' }} €</p>
      </div>
      <div class="card" role="listitem">
        <h2>Créances clients (411)</h2>
        <p class="big">{{ creances | number:'1.2-2' }} €</p>
      </div>
      <div class="card" role="listitem">
        <h2>Dettes fournisseurs (401/421)</h2>
        <p class="big">{{ dettes | number:'1.2-2' }} €</p>
      </div>
    </div>

    <section aria-labelledby="t-alertes">
      <h2 id="t-alertes">Alertes</h2>
      <ul>
        <li *ngFor="let a of alertes">{{ a }}</li>
        <li *ngIf="!alertes.length" class="muted">Aucune alerte.</li>
      </ul>
    </section>

    <p><a routerLink="/affectation">→ Affecter les flux bancaires</a></p>
    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `,
  styles: [`
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin: 14px 0 22px; }
    .card { background: var(--ice-surface); border: 1px solid var(--ice-line); border-radius: 10px; padding: 14px 16px; }
    .card h2 { font-size: 13px; margin: 0 0 6px; color: var(--ice-muted); text-transform: uppercase; letter-spacing: .05em; }
    .big { font-size: 22px; font-weight: 700; margin: 0; font-family: Consolas, monospace; }
  `]
})
export class DashboardComponent implements OnInit {
  exercice: any = null;
  societe: any = null;
  tresorerie = 0;
  fluxEnAttente = 0;
  ca = 0;
  resultat = 0;
  creances = 0;
  dettes = 0;
  alertes: string[] = [];
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.moi().subscribe({ next: (r: any) => (this.societe = r.user), error: () => {} });
    this.charger();
  }

  /** (Re)charge toutes les cartes du tableau de bord. */
  charger(): void {
    this.statut = "";
    this.alertes = [];
    this.api.exercices().subscribe({
      next: (r: any) => {
        this.exercice = (r.exercices ?? [])[0];
        if (!this.exercice) return;
        const id = this.exercice.id;
        this.api.compteDeResultat(id).subscribe({
          next: (r: any) => {
            const cr = r.compteDeResultat ?? r; // l'API enveloppe dans { compteDeResultat }
            this.ca = cr.totalProduits ?? 0;
            this.resultat = cr.resultat ?? 0;
          },
        });
        this.api.balance(id).subscribe({
          next: (r: any) => {
            const lignes: any[] = r.balance ?? r.soldes ?? (Array.isArray(r) ? r : []); // l'API enveloppe dans { balance }
            const solde = (prefix: string) =>
              lignes
                .filter((c: any) => String(c.code).startsWith(prefix))
                .reduce((s: number, c: any) => s + (c.debit - c.credit), 0);
            this.creances = solde("411");
            this.dettes = -solde("401") - solde("421");
            this.tresorerie = solde("512");
          },
        });
        this.api.flux("A_AFFECTER").subscribe({
          next: (r: any) => (this.fluxEnAttente = (r.flux ?? []).length),
        });
        this.api.rappelsSCA().subscribe({
          next: (r: any) => {
            for (const rap of r.rappels ?? []) this.alertes.push(`SCA à renouveler (${rap.banque}, compte ${rap.compteIban}) : expire le ${rap.expireLe}`);
          },
          error: () => {},
        });
      },
      error: () => (this.statut = "Erreur de chargement"),
    });
  }
}
