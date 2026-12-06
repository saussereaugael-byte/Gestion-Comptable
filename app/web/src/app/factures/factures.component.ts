import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { ApiService } from "../api.service";

/** Maquette 12 — Facturation clients : devis, factures, avoirs (TRV-01) avec contrôles FE-05. */
@Component({
  selector: "app-factures",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <header class="topbar"><h1>Facturation clients</h1></header>

    <section aria-labelledby="t-liste">
      <h2 id="t-liste">Factures, devis et avoirs</h2>
      <table>
        <caption class="sr-only">Liste des factures clients</caption>
        <tr><th scope="col">Numéro</th><th scope="col">Type</th><th scope="col">Client</th><th scope="col">Date</th><th scope="col" class="num">HT</th><th scope="col" class="num">TVA</th><th scope="col" class="num">TTC</th><th scope="col">Statut</th></tr>
        <tr *ngFor="let f of factures">
          <td>{{ f.numero }}</td>
          <td>{{ f.type }}</td>
          <td>{{ f.clientNom }}<span class="muted" *ngIf="f.clientSiren"> ({{ f.clientSiren }})</span></td>
          <td>{{ f.date }}</td>
          <td class="num">{{ f.totalHt | number:'1.2-2' }}</td>
          <td class="num">{{ f.totalTva | number:'1.2-2' }}</td>
          <td class="num">{{ f.totalTtc | number:'1.2-2' }}</td>
          <td><span class="badge" [class.ok]="f.statut === 'ACCEPTEE'">{{ f.statut }}</span></td>
        </tr>
      </table>
      <p class="muted" *ngIf="tvaOff">TVA non applicable — mention « {{ mention }} » apposée automatiquement (TVA-02).</p>
    </section>

    <section aria-labelledby="t-nouvelle">
      <h2 id="t-nouvelle">Nouvelle facture</h2>
      <form (ngSubmit)="creer()">
        <label for="type">Type</label>
        <select id="type" name="type" [(ngModel)]="f.type">
          <option value="DEVIS">Devis</option>
          <option value="FACTURE">Facture</option>
          <option value="AVOIR">Avoir</option>
        </select>
        <label for="client">Client</label>
        <input id="client" name="client" [(ngModel)]="f.clientNom" required />
        <label for="siren">SIREN client (9 chiffres — FE-05)</label>
        <input id="siren" name="siren" [(ngModel)]="f.clientSiren" placeholder="000000000" />
        <label for="date">Date (JJ/MM/AAAA)</label>
        <input id="date" name="date" [(ngModel)]="f.date" required placeholder="31/12/2026" />
        <label for="lignes">Lignes (JSON : libelle, quantite, prixUnitaire, tauxTva)</label>
        <textarea id="lignes" name="lignes" rows="4" [(ngModel)]="lignesJson"></textarea>
        <button type="submit" class="btn-primary">Créer</button>
      </form>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `
})
export class FacturesComponent implements OnInit {
  factures: any[] = [];
  tvaOff = false;
  mention = "";
  f = { type: "FACTURE", clientNom: "", clientSiren: "", date: "" };
  lignesJson = '[{"libelle":"Prestation","quantite":1,"prixUnitaire":1000,"tauxTva":20}]';
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.factures().subscribe({ next: (r: any) => (this.factures = r.factures ?? []) });
    this.api.tvaParametre().subscribe({
      next: (p: any) => { this.tvaOff = p.actif === false; this.mention = p.mentionFacture ?? ""; },
    });
  }

  creer(): void {
    let lignes: any[] = [];
    try { lignes = JSON.parse(this.lignesJson); } catch { this.statut = "JSON des lignes invalide"; return; }
    this.api.creerFacture({ ...this.f, lignes }).subscribe({
      next: () => { this.statut = "Facture créée"; this.ngOnInit(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
}
