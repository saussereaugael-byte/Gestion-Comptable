import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-balance",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Balance générale</h1>
      <nav><a routerLink="/ecritures">← Écritures</a></nav>
    </header>
    <label for="exo-balance">Exercice / année</label>
    <select id="exo-balance" [ngModel]="valeurSelect" (ngModelChange)="onSelect($event)">
      <option *ngFor="let e of exercices" [value]="e.id">{{ e.annee }} {{ e.verrouille ? '(clôturé)' : '(en cours)' }}</option>
      <option *ngFor="let a of anneesSansExercice()" [value]="'annee:' + a">{{ a }} (écritures de {{ a }})</option>
    </select>
    <p class="muted" *ngIf="anneeFiltre">Balance filtrée sur l'année {{ anneeFiltre }} (écritures datées de {{ anneeFiltre }}, exercice {{ exerciceId }})</p>
    <table>
      <caption class="sr-only">Balance des comptes de l'exercice (écritures validées)</caption>
      <tr><th scope="col">Compte</th><th scope="col">Libellé</th><th scope="col" class="num">Débit</th><th scope="col" class="num">Crédit</th><th scope="col" class="num">Solde</th></tr>
      <tr *ngFor="let c of lignes">
        <td><a [routerLink]="['/ecritures']" [queryParams]="filtresVersEcritures(c.code)" [attr.aria-label]="'Voir les écritures du compte ' + c.code" title="Voir les écritures de ce compte"><code>{{ c.code }}</code></a></td>
        <td>{{ c.libelle }}</td>
        <td class="num">{{ c.debit | number: '1.2-2' }}</td>
        <td class="num">{{ c.credit | number: '1.2-2' }}</td>
        <td class="num">{{ c.solde | number: '1.2-2' }}</td>
      </tr>
    </table>
    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `,
})
export class BalanceComponent implements OnInit {
  lignes: any[] = [];
  statut = "";
  exercices: any[] = [];
  anneesEcritures: number[] = [];
  exerciceId = 0;
  anneeFiltre: number | null = null; // année passée sélectionnée (écritures) — ex. 2022

  constructor(private api: ApiService) {}

  /** Valeur du select : id d'exercice, ou "annee:<aaaa>" pour une année passée avec écritures. */
  get valeurSelect(): any {
    return this.anneeFiltre ? `annee:${this.anneeFiltre}` : this.exerciceId;
  }

  /** Années constatées dans les écritures mais sans exercice formel dédié (ex. 2022). */
  anneesSansExercice(): number[] {
    const anneesExos = new Set(this.exercices.map((e) => Number(e.annee)));
    return this.anneesEcritures.filter((a) => !anneesExos.has(a));
  }

  onSelect(v: any): void {
    if (typeof v === "string" && v.startsWith("annee:")) {
      this.anneeFiltre = Number(v.slice(6));
    } else {
      this.exerciceId = Number(v);
      this.anneeFiltre = null;
    }
    this.charger();
  }

  /** Drill-down vers les écritures d'un compte en conservant le filtre de départ
   *  (exercice + année sélectionnée sur cette page) — comme le lien du compte de résultat. */
  filtresVersEcritures(compte: string): Record<string, any> {
    const q: Record<string, any> = { compte, exerciceId: this.exerciceId };
    if (this.anneeFiltre) q["annee"] = this.anneeFiltre;
    return q;
  }

  ngOnInit(): void {
    this.statut = "Chargement de la balance…";
    this.api.exercices().subscribe({
      next: (r: any) => {
        this.exercices = r.exercices ?? [];
        this.anneesEcritures = r.anneesEcritures ?? [];
        this.exerciceId = this.exercices[0]?.id ?? 0;
        if (this.exerciceId) this.charger();
        else this.statut = "Aucun exercice trouvé.";
      },
      error: (e) => (this.statut = `Erreur de chargement : ${e.error?.message ?? e.message}`),
    });
  }

  charger(): void {
    if (!this.exerciceId) return;
    this.statut = "Chargement de la balance…";
    this.api.balance(this.exerciceId, this.anneeFiltre ?? undefined).subscribe({
      next: (x: any) => { this.lignes = x.balance; this.statut = ""; },
      error: (e) => (this.statut = `Erreur de chargement : ${e.error?.message ?? e.message}`),
    });
  }
}
