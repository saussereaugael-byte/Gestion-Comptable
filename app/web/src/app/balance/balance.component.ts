import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-balance",
  standalone: true,
  imports: [CommonModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Balance générale</h1>
      <nav><a routerLink="/ecritures">← Écritures</a></nav>
    </header>
    <table>
      <caption class="sr-only">Balance des comptes de l'exercice (écritures validées)</caption>
      <tr><th scope="col">Compte</th><th scope="col">Libellé</th><th scope="col" class="num">Débit</th><th scope="col" class="num">Crédit</th><th scope="col" class="num">Solde</th></tr>
      <tr *ngFor="let c of lignes">
        <td><code>{{ c.code }}</code></td>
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

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.statut = "Chargement de la balance…";
    this.api.exercices().subscribe({
      next: (r: any) => {
        const ex = r.exercices[0]?.id;
        if (ex) {
          this.api.balance(ex).subscribe({
            next: (x: any) => { this.lignes = x.balance; this.statut = ""; },
            error: (e) => (this.statut = `Erreur de chargement : ${e.error?.message ?? e.message}`),
          });
        } else {
          this.statut = "Aucun exercice trouvé.";
        }
      },
      error: (e) => (this.statut = `Erreur de chargement : ${e.error?.message ?? e.message}`),
    });
  }
}
