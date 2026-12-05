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
  `,
})
export class BalanceComponent implements OnInit {
  lignes: any[] = [];

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe((r: any) => {
      const ex = r.exercices[0]?.id;
      if (ex) this.api.balance(ex).subscribe((x: any) => (this.lignes = x.balance));
    });
  }
}
