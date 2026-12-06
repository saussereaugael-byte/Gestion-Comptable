import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { ApiService } from "../api.service";

/** Maquette 09 — TVA : paramètre société (TVA-01/03), déclarations CA3/CA12 (TVA-04), cohérence EDI (TVA-02/EDI-09). */
@Component({
  selector: "app-tva",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <header class="topbar"><h1>Paramètre TVA & déclarations</h1></header>

    <section aria-labelledby="t-param">
      <h2 id="t-param">Régime de TVA de la société (TVA-01)</h2>
      <form (ngSubmit)="enregistrer()">
        <label for="regime">Régime</label>
        <select id="regime" name="regime" [(ngModel)]="param.regime">
          <option value="REEL_NORMAL">Réel normal (CA3 mensuelle/trimestrielle)</option>
          <option value="REEL_SIMPLIFIE">Réel simplifié (CA12 annuelle)</option>
          <option value="FRANCHISE">Franchise en base (art. 293 B du CGI)</option>
          <option value="NON_ASSUJETTI">Non assujetti</option>
        </select>
        <label for="effet">Prise d'effet (JJ/MM/AAAA) — TVA-03</label>
        <input id="effet" name="effet" [(ngModel)]="param.dateEffet" required placeholder="01/01/2026" />
        <button type="submit" class="btn-primary">Enregistrer</button>
      </form>
      <p class="muted" *ngIf="param.actif === false">
        TVA désactivée : factures émises sans TVA avec la mention « {{ param.mentionFacture }} » ; aucune déclaration TVA générée (TVA-02, EDI-09).
      </p>
    </section>

    <section aria-labelledby="t-decl">
      <h2 id="t-decl">Déclarations (TVA-04)</h2>
      <form (ngSubmit)="calculer()">
        <label for="exercice">Exercice</label>
        <select id="exercice" name="exercice" [(ngModel)]="exerciceId">
          <option *ngFor="let e of exercices" [value]="e.id">{{ e.annee }}</option>
        </select>
        <label for="periode">Période (AAAA-MM pour CA3, AAAA pour CA12)</label>
        <input id="periode" name="periode" [(ngModel)]="periode" required placeholder="2026-01" />
        <button type="submit" class="btn-primary">Calculer depuis la comptabilité</button>
      </form>
      <table>
        <caption class="sr-only">Déclarations de TVA</caption>
        <tr><th scope="col">Période</th><th scope="col">Type</th><th scope="col" class="num">CA HT</th><th scope="col" class="num">TVA collectée</th><th scope="col" class="num">TVA déductible</th><th scope="col" class="num">Solde</th><th scope="col">Statut</th><th scope="col"></th></tr>
        <tr *ngFor="let d of declarations">
          <td>{{ d.periode }}</td>
          <td>{{ d.type }}</td>
          <td class="num">{{ d.caHt | number:'1.2-2' }}</td>
          <td class="num">{{ d.tvaCollectee | number:'1.2-2' }}</td>
          <td class="num">{{ d.tvaDeductible | number:'1.2-2' }}</td>
          <td class="num">{{ d.solde | number:'1.2-2' }}</td>
          <td><span class="badge" [class.ok]="d.statut === 'VALIDEE'">{{ d.statut }}</span></td>
          <td><button class="btn-small" (click)="valider(d.id)" *ngIf="d.statut === 'BROUILLON'">Valider</button></td>
        </tr>
      </table>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `
})
export class TvaComponent implements OnInit {
  param: any = { regime: "REEL_NORMAL", dateEffet: "", actif: true, mentionFacture: null };
  exercices: any[] = [];
  exerciceId = 0;
  periode = "";
  declarations: any[] = [];
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.tvaParametre().subscribe({ next: (p: any) => (this.param = { ...this.param, ...p }) });
    this.api.exercices().subscribe({
      next: (r: any) => {
        this.exercices = r.exercices ?? [];
        this.exerciceId = this.exercices[0]?.id ?? 0;
        this.charger();
      },
    });
  }

  charger(): void {
    this.api.tvaDeclarations(this.exerciceId || undefined).subscribe({ next: (r: any) => (this.declarations = r.declarations ?? []) });
  }
  enregistrer(): void {
    this.api.setTvaParametre(this.param.regime, this.param.dateEffet).subscribe({
      next: (p: any) => { this.param = { ...this.param, ...p }; this.statut = "Régime TVA enregistré (propagation saisie/factures/déclarations/EDI — TVA-06)"; },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  calculer(): void {
    this.api.tvaCalculer(this.exerciceId, this.periode).subscribe({
      next: () => { this.statut = `Déclaration ${this.periode} calculée`; this.charger(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  valider(id: number): void {
    this.api.tvaValider(id).subscribe({ next: () => { this.statut = "Déclaration validée"; this.charger(); } });
  }
}
