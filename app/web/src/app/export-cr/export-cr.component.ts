import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { Observable } from "rxjs";
import { ApiService } from "../api.service";

/**
 * Maquette 16 — Export PDF « Compte de résultats » : sélection de l'exercice,
 * téléchargement CSV/PDF et aperçu du compte de résultat (N vs N-1).
 */
@Component({
  selector: "app-export-cr",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <header class="topbar"><h1>Compte de résultats — export</h1></header>

    <section aria-labelledby="t-exo">
      <h2 id="t-exo">Exercice</h2>
      <label for="exo">Exercice :</label>
      <select id="exo" [(ngModel)]="exerciceId" (ngModelChange)="charger()">
        <option *ngFor="let ex of exercices" [ngValue]="ex.id">{{ ex.annee }} {{ ex.verrouille ? "(clôturé)" : "(en cours)" }}</option>
      </select>
      <button class="btn-small" (click)="telecharger('csv')">Télécharger CSV</button>
      <button class="btn-primary" (click)="telecharger('pdf')">Télécharger PDF</button>
    </section>

    <section *ngIf="cr" aria-labelledby="t-cr">
      <h2 id="t-cr">Aperçu — exercice {{ anneeAffichee }}</h2>
      <table>
        <caption class="muted">Compte de résultat par nature (classes 6/7)</caption>
        <tr><th scope="col">Compte</th><th scope="col">Libellé</th><th scope="col" class="num">Montant</th></tr>
        <tr *ngFor="let l of cr.lignes">
          <td><code>{{ l.code }}</code></td>
          <td>{{ l.libelle }}</td>
          <td class="num">{{ l.montant | number: '1.2-2' }}</td>
        </tr>
        <tr><th scope="row">Résultat</th><td></td><td class="num"><strong>{{ cr.resultat | number: '1.2-2' }}</strong></td></tr>
      </table>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `,
})
export class ExportCrComponent implements OnInit {
  exercices: any[] = [];
  exerciceId = 0;
  anneeAffichee = 0;
  cr: any = null;
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe({
      next: (r: any) => {
        this.exercices = r.exercices ?? [];
        const enCours = this.exercices.find((e: any) => !e.verrouille) ?? this.exercices[0];
        if (enCours) {
          this.exerciceId = enCours.id;
          this.anneeAffichee = enCours.annee;
          this.charger();
        }
      },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }

  charger(): void {
    const ex = this.exercices.find((e: any) => e.id === this.exerciceId);
    this.anneeAffichee = ex?.annee ?? 0;
    this.api.compteDeResultat(this.exerciceId).subscribe({
      next: (r: any) => (this.cr = r.compteDeResultat),
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }

  telecharger(format: "csv" | "pdf"): void {
    const req: Observable<any> = format === "pdf" ? this.api.exportCRPdf(this.exerciceId) : this.api.exportCRCsv(this.exerciceId);
    req.subscribe({
      next: (blob: any) => {
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `compte_de_resultats_${this.anneeAffichee}.${format}`;
        a.click();
        URL.revokeObjectURL(url);
        this.statut = `Export ${format.toUpperCase()} téléchargé`;
      },
      error: () => (this.statut = `Erreur lors de l'export ${format.toUpperCase()}`),
    });
  }
}
