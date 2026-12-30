import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { ApiService } from "../api.service";

/**
 * Maquette 13 — Comparaison d'exercices (HIS-02) : année en cours (N) par défaut,
 * comparaison possible contre un ou N exercices/années passés, postes du CR et SIG
 * avec variations calculées.
 */
@Component({
  selector: "app-comparaison",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <header class="topbar"><h1>Comparaison d'exercices</h1></header>

    <section aria-labelledby="t-choix">
      <h2 id="t-choix">Exercices comparés</h2>
      <p class="muted">L'année en cours (N) est affichée par défaut ; cochez les exercices/années passés à comparer.</p>
      <label *ngFor="let ex of exercices">
        <input type="checkbox" [checked]="selection.has(ex.id)" (change)="basculer(ex.id)" />
        Exercice {{ ex.annee }} {{ ex.verrouille ? "(clôturé)" : "(en cours)" }}
      </label>
      <label for="annees-passees">Années passées sans exercice formel :</label>
      <input id="annees-passees" type="text" [(ngModel)]="anneesPassees" (ngModelChange)="charger()" placeholder="ex. 2024, 2022" />
      <span class="muted">séparées par des virgules — états filtrés par année de date d'écriture</span>
    </section>

    <section *ngIf="resultat" aria-labelledby="t-res">
      <h2 id="t-res">Résultats comparés</h2>
      <table>
        <caption class="muted">Résultat, produits, charges par exercice, avec variation N vs N-1</caption>
        <tr><th scope="col">Poste</th><th scope="col" class="num" *ngFor="let e of resultat.etats">{{ e.annee }}</th><th scope="col" class="num">Variation</th></tr>
        <tr>
          <th scope="row">Total produits</th>
          <td class="num" *ngFor="let e of resultat.etats">{{ e.totalProduits | number: '1.2-2' }}</td>
          <td class="num">{{ variation(resultat.etats, 'totalProduits') }}</td>
        </tr>
        <tr>
          <th scope="row">Total charges</th>
          <td class="num" *ngFor="let e of resultat.etats">{{ e.totalCharges | number: '1.2-2' }}</td>
          <td class="num">{{ variation(resultat.etats, 'totalCharges') }}</td>
        </tr>
        <tr>
          <th scope="row">Résultat</th>
          <td class="num" *ngFor="let e of resultat.etats">{{ e.resultat | number: '1.2-2' }}</td>
          <td class="num">{{ variation(resultat.etats, 'resultat') }}</td>
        </tr>
      </table>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `,
})
export class ComparaisonComponent implements OnInit {
  exercices: any[] = [];
  selection = new Set<number>();
  anneesPassees = "";
  resultat: any = null;
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe({
      next: (r: any) => {
        this.exercices = r.exercices ?? [];
        // N = exercice en cours par défaut (HIS-02)
        const enCours = this.exercices.find((e: any) => !e.verrouille) ?? this.exercices[0];
        if (enCours) this.selection.add(enCours.id);
        this.charger();
      },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }

  basculer(id: number): void {
    this.selection.has(id) ? this.selection.delete(id) : this.selection.add(id);
    this.charger();
  }

  charger(): void {
    const annees = this.anneesPassees.split(",").map((x) => Number(x.trim())).filter((x) => Number.isFinite(x) && x > 0);
    this.api.comparaison([...this.selection], annees.length ? annees : undefined).subscribe({
      next: (r: any) => (this.resultat = r),
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }

  variation(etats: any[], champ: string): string {
    if (!etats || etats.length < 2) return "—";
    const n = etats[0][champ] ?? 0;
    const n1 = etats[1][champ] ?? 0;
    const v = n - n1;
    const pct = n1 !== 0 ? ((v / Math.abs(n1)) * 100).toFixed(1) + " %" : "—";
    return `${v >= 0 ? "+" : ""}${v.toFixed(2)} € (${pct})`;
  }
}
