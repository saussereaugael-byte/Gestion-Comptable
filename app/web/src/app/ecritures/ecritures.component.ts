import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-ecritures",
  standalone: true,
  imports: [CommonModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Écritures</h1>
      <nav>
        <a routerLink="/affectation">Affectation bancaire</a>
        <a routerLink="/ecritures" class="active">Écritures</a>
        <a routerLink="/balance">Balance</a>
        <a routerLink="/ecritures/nouvelle" class="btn-primary">+ Nouvelle écriture</a>
      </nav>
    </header>
    <p class="muted">Exercice {{ exerciceId }} — {{ ecritures.length }} écriture(s)</p>
    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
    <table>
      <caption class="sr-only">Liste des écritures de l'exercice</caption>
      <tr><th scope="col">N°</th><th scope="col">Date</th><th scope="col">Journal</th><th scope="col">Libellé</th><th scope="col">Statut</th><th scope="col">Montant</th><th scope="col"></th></tr>
      <tr *ngFor="let e of ecritures">
        <td>{{ e.numero }}</td>
        <td>{{ e.date }}</td>
        <td>{{ e.journal.code }}</td>
        <td>{{ e.libelle }}</td>
        <td><span class="badge" [class.ok]="e.statut === 'VALIDEE'" [class.warn]="e.statut === 'BROUILLARD'">{{ e.statut }}</span></td>
        <td class="num">{{ total(e) | number: '1.2-2' }} €</td>
        <td>
          <button *ngIf="e.statut === 'BROUILLARD'" class="btn-small" (click)="valider(e.id)">Valider</button>
          <a *ngIf="e.statut === 'BROUILLARD'" class="btn-small" [routerLink]="['/ecritures', e.id, 'editer']">✎ Corriger</a>
          <button *ngIf="e.statut === 'VALIDEE'" class="btn-small" (click)="devalider(e.id)">↩ Dévalider</button>
        </td>
      </tr>
    </table>
  `,
})
export class EcrituresComponent implements OnInit {
  ecritures: any[] = [];
  exerciceId = 0;
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe((r: any) => {
      this.exerciceId = r.exercices[0]?.id ?? 0;
      this.api.ecritures(this.exerciceId).subscribe((x: any) => (this.ecritures = x.ecritures));
    });
  }

  total(e: any): number {
    return (e.lignes ?? []).reduce((s: number, l: any) => s + l.debit, 0);
  }

  valider(id: number): void {
    this.statut = "Validation en cours…";
    this.api.validerEcriture(id).subscribe({
      next: (r: any) => {
        this.statut = `Écriture ${r?.ecriture?.numero ?? id} validée.`;
        this.ngOnInit();
      },
      error: (err) => {
        this.statut = "Validation refusée : " + (err?.error?.message ?? err?.message ?? err.status);
      },
    });
  }

  /** Dévalide une écriture validée (retour en brouillard) pour correction — tracé dans l'audit. */
  devalider(id: number): void {
    this.statut = "Dévalidation en cours…";
    this.api.devaliderEcriture(id).subscribe({
      next: (r: any) => {
        this.statut = `Écriture ${r?.ecriture?.numero ?? id} dévalidée (brouillard) — corrigez-la puis revalidez.`;
        this.ngOnInit();
      },
      error: (err) => (this.statut = "Dévalidation refusée : " + (err?.error?.message ?? err?.message ?? err.status)),
    });
  }
}
