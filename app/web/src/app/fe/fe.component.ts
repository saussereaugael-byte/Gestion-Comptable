import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { ApiService } from "../api.service";

/** Maquette 08 — Facturation électronique : émission, cycle de vie, conformité (FE-01…06). */
@Component({
  selector: "app-fe",
  standalone: true,
  imports: [CommonModule],
  template: `
    <header class="topbar"><h1>Facturation électronique</h1></header>

    <section aria-labelledby="t-conformite">
      <h2 id="t-conformite">Tableau de conformité (FE-04)</h2>
      <ul>
        <li>Total émises : {{ conf.total ?? 0 }}</li>
        <li>En cours : {{ conf.enCours ?? 0 }}</li>
        <li>Acceptées : {{ conf.acceptees ?? 0 }}</li>
        <li><span class="badge warn" *ngIf="(conf.rejets ?? 0) > 0">{{ conf.rejets }} rejet(s) — relancer ci-dessous</span></li>
      </ul>
      <button class="btn-small" (click)="chargerConf()">Rafraîchir</button>
    </section>

    <section aria-labelledby="t-factures">
      <h2 id="t-factures">Factures émises (FE-02)</h2>
      <table>
        <caption class="sr-only">Factures et statut du cycle de vie</caption>
        <tr><th scope="col">Numéro</th><th scope="col">Client</th><th scope="col" class="num">TTC</th><th scope="col">Statut</th><th scope="col">Actions</th></tr>
        <tr *ngFor="let f of factures">
          <td>{{ f.numero }}</td>
          <td>{{ f.clientNom }}</td>
          <td class="num">{{ f.totalTtc | number:'1.2-2' }} €</td>
          <td><span class="badge" [class.ok]="f.statut === 'ACCEPTEE'" [class.warn]="f.statut === 'DEPOSEE' || f.statut === 'LUE'" [class.ko]="f.statut === 'REJETEE'">{{ f.statut }}</span></td>
          <td>
            <button class="btn-small" (click)="emettre(f.id)" *ngIf="f.statut === 'BROUILLON' || f.statut === 'REJETEE'">Émettre</button>
            <button class="btn-small" (click)="cycle(f.id, 'LUE')" *ngIf="f.statut === 'DEPOSEE'">Marquer lue</button>
            <button class="btn-small" (click)="cycle(f.id, 'ACCEPTEE')" *ngIf="f.statut === 'LUE'">Accepter</button>
            <button class="btn-small" (click)="cycle(f.id, 'REJETEE')" *ngIf="f.statut === 'DEPOSEE' || f.statut === 'LUE'">Rejeter</button>
            <button class="btn-small" (click)="relancer(f.id)" *ngIf="f.statut === 'REJETEE'">Relancer</button>
            <button class="btn-small" (click)="comptabiliser(f.id)" *ngIf="f.statut === 'ACCEPTEE' && !f.ecritureId">Comptabiliser</button>
          </td>
        </tr>
      </table>
      <p class="muted">Voir aussi <a href="/factures">Facturation clients</a> pour créer des factures.</p>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `
})
export class FeComponent implements OnInit {
  factures: any[] = [];
  conf: any = {};
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.factures().subscribe({ next: (r: any) => (this.factures = (r.factures ?? []).filter((f: any) => f.statut !== "BROUILLON")) });
    this.chargerConf();
  }
  chargerConf(): void {
    this.api.feConformite().subscribe({ next: (r: any) => (this.conf = r) });
  }
  emettre(id: number): void {
    this.api.emettreFacture(id).subscribe({ next: () => { this.statut = "Facture déposée sur la plateforme (FE-02)"; this.ngOnInit(); }, error: (e) => (this.statut = e.error?.message ?? "Erreur") });
  }
  cycle(id: number, statut: string): void {
    this.api.cycleFacture(id, statut).subscribe({ next: () => { this.statut = `Statut → ${statut}`; this.ngOnInit(); } });
  }
  relancer(id: number): void {
    this.api.relancerFacture(id).subscribe({ next: () => { this.statut = "Rejet relancé"; this.ngOnInit(); } });
  }
  comptabiliser(id: number): void {
    this.api.comptabiliserFacture(id).subscribe({ next: () => { this.statut = "Écriture de vente générée (411/707/44571)"; this.ngOnInit(); } });
  }
}
