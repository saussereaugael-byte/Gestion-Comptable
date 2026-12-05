import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-affectation",
  standalone: true,
  imports: [CommonModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Affectation bancaire</h1>
      <nav>
        <a routerLink="/ecritures">Écritures</a>
        <a routerLink="/balance">Balance</a>
        <button class="btn-primary" (click)="validerSelection()" [disabled]="selection.size === 0">
          Suggérer + valider la sélection ({{ selection.size }})
        </button>
      </nav>
    </header>
    <p class="muted">Flux importés à affecter — l'assistant applique les règles puis le mock IA ; rien n'est pré-rempli automatiquement (SFD AFF-03).</p>
    <table>
      <caption class="sr-only">Flux bancaires en attente d'affectation</caption>
      <tr>
        <th scope="col"><input type="checkbox" aria-label="Tout sélectionner" (change)="toggleAll($event)"></th>
        <th scope="col">Date</th><th scope="col">Libellé</th><th scope="col" class="num">Montant</th>
        <th scope="col">Pièce</th><th scope="col">Suggestion</th><th scope="col"></th>
      </tr>
      <tr *ngFor="let f of flux">
        <td><input type="checkbox" [checked]="selection.has(f.id)" (change)="toggle(f.id)" [attr.aria-label]="'Sélectionner le flux ' + f.reference"></td>
        <td>{{ f.date }}</td>
        <td>{{ f.libelle }}</td>
        <td class="num">{{ f.montant | number: '1.2-2' }} €</td>
        <td>{{ f.pieceNom ? '📎 ' + f.pieceNom : '—' }}</td>
        <td>
          <span *ngIf="f.suggestion" class="badge ok">{{ parseSug(f.suggestion).source }}</span>
          <span *ngIf="!f.suggestion" class="muted">—</span>
        </td>
        <td><button class="btn-small" (click)="suggerer(f.id)">IA</button></td>
      </tr>
    </table>
  `,
})
export class AffectationComponent implements OnInit {
  flux: any[] = [];
  selection = new Set<number>();
  exerciceId = 0;

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe((r: any) => {
      this.exerciceId = r.exercices[0]?.id ?? 0;
      this.api.flux("A_AFFECTER").subscribe((x: any) => (this.flux = x.flux));
    });
  }

  parseSug(s: string): any {
    try { return JSON.parse(s); } catch { return { source: "?" }; }
  }

  toggle(id: number): void {
    this.selection.has(id) ? this.selection.delete(id) : this.selection.add(id);
  }

  toggleAll(e: any): void {
    if (e.target.checked) this.flux.forEach((f) => this.selection.add(f.id));
    else this.selection.clear();
  }

  suggerer(id: number): void {
    this.api.suggestionFlux(id).subscribe(() => this.ngOnInit());
  }

  validerSelection(): void {
    const ids = [...this.selection];
    Promise.all(ids.map((id) => this.api.suggestionFlux(id).toPromise())).then(() => {
      this.api.validerSelection(this.exerciceId, ids).subscribe(() => {
        this.selection.clear();
        this.ngOnInit();
      });
    });
  }
}
