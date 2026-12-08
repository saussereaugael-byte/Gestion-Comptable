import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink, ActivatedRoute } from "@angular/router";
import { ApiService } from "../api.service";

interface LigneForm {
  compteCode: string;
  auxiliaire: string;
  libelle: string;
  debit: number;
  credit: number;
}

@Component({
  selector: "app-ecriture-form",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar"><h1>{{ titre }}</h1><nav><a routerLink="/ecritures" [queryParams]="retourParams">← Retour</a></nav></header>
    <form (ngSubmit)="submit()">
      <div class="grid3">
        <div><label for="journal">Journal</label>
          <select id="journal" [(ngModel)]="journalCode" name="journal">
            <option *ngFor="let j of journaux" [value]="j.code">{{ j.code }} — {{ j.libelle }}</option>
          </select></div>
        <div><label for="date">Date (JJ/MM/AAAA)</label><input id="date" [(ngModel)]="date" name="date" required></div>
        <div><label for="libelle">Libellé</label><input id="libelle" [(ngModel)]="libelle" name="libelle" required></div>
      </div>
      <table>
        <caption> Lignes de l'écriture (débit = crédit obligatoire)</caption>
        <tr><th scope="col">Compte</th><th scope="col">Auxiliaire</th><th scope="col">Libellé</th><th scope="col">Débit</th><th scope="col">Crédit</th><th scope="col"></th></tr>
        <tr *ngFor="let l of lignes; let i = index">
          <td><input [(ngModel)]="l.compteCode" [name]="'code' + i" placeholder="ex. 6064" required></td>
          <td><input [(ngModel)]="l.auxiliaire" [name]="'aux' + i"></td>
          <td><input [(ngModel)]="l.libelle" [name]="'lib' + i" required></td>
          <td><input type="number" step="0.01" [(ngModel)]="l.debit" [name]="'dr' + i"></td>
          <td><input type="number" step="0.01" [(ngModel)]="l.credit" [name]="'cr' + i"></td>
          <td><button type="button" class="btn-small danger" (click)="lignes.splice(i, 1)">✕</button></td>
        </tr>
      </table>
      <p>Total débit : {{ totalDebit() | number: '1.2-2' }} — Total crédit : {{ totalCredit() | number: '1.2-2' }}
        <span class="badge ok" *ngIf="equilibre()">équilibrée</span><span class="badge ko" *ngIf="!equilibre()">déséquilibrée</span></p>
      <button type="button" class="btn-small" (click)="ajouterLigne()">+ Ligne</button>
      <button type="submit" class="btn-primary" [disabled]="!equilibre() || !libelle">Enregistrer (brouillard)</button>
      <p class="error" *ngIf="error">{{ error }}</p>
    </form>
  `,
})
export class EcritureFormComponent implements OnInit {
  exerciceId = 0;
  journaux: any[] = [];
  journalCode = "OD";
  date = "05/12/2026";
  libelle = "";
  lignes: LigneForm[] = [];
  error = "";
  ecritureId = 0;
  numero = "";
  /** Filtres de l'écran Écritures reçus dans l'URL, renvoyés au retour pour les conserver. */
  retourParams: Record<string, any> = {};

  constructor(private api: ApiService, private router: Router, private route: ActivatedRoute) {}

  /** Titre de la page : en édition, le n° d'écriture arrive en asynchrone — ne pas afficher un titre vide. */
  get titre(): string {
    if (!this.ecritureId) return `Nouvelle écriture (journal ${this.journalCode})`;
    return this.numero ? `Corriger l'écriture ${this.numero}` : "Corriger l'écriture…";
  }

  ngOnInit(): void {
    // conserve les filtres de l'écran Écritures (reçus en query params) pour le retour
    this.route.queryParamMap.subscribe((qp) => {
      const p: Record<string, any> = {};
      qp.keys.forEach((k) => (p[k] = qp.get(k)));
      this.retourParams = p;
    });
    this.api.exercices().subscribe((r: any) => (this.exerciceId = r.exercices[0]?.id ?? 0));
    this.api.journaux().subscribe((r: any) => (this.journaux = r.journaux));
    const id = Number(this.route.snapshot.paramMap.get("id") ?? 0);
    if (id) {
      this.ecritureId = id;
      this.api.getEcriture(id).subscribe({
        next: (r: any) => {
          const e = r.ecriture;
          this.numero = e.numero;
          this.journalCode = e.journal.code;
          this.date = e.date;
          this.libelle = e.libelle;
          this.lignes = e.lignes.map((l: any) => ({
            compteCode: l.compte.code,
            auxiliaire: l.auxiliaire ?? "",
            libelle: l.libelle,
            debit: Number(l.debit),
            credit: Number(l.credit),
          }));
        },
        error: (e) => (this.error = "Écriture introuvable : " + (e.error?.message ?? e.status)),
      });
    } else {
      this.ajouterLigne();
      this.ajouterLigne();
    }
  }

  ajouterLigne(): void {
    this.lignes.push({ compteCode: "", auxiliaire: "", libelle: "", debit: 0, credit: 0 });
  }

  totalDebit(): number { return this.lignes.reduce((s, l) => s + (Number(l.debit) || 0), 0); }
  totalCredit(): number { return this.lignes.reduce((s, l) => s + (Number(l.credit) || 0), 0); }
  equilibre(): boolean { return Math.abs(this.totalDebit() - this.totalCredit()) < 0.005 && this.totalDebit() > 0; }

  submit(): void {
    this.error = "";
    const body = {
      exerciceId: this.exerciceId,
      journalCode: this.journalCode,
      date: this.date,
      libelle: this.libelle,
      lignes: this.lignes.map((l) => ({
        compteCode: l.compteCode,
        auxiliaire: l.auxiliaire || undefined,
        libelle: l.libelle,
        debit: Number(l.debit) || 0,
        credit: Number(l.credit) || 0,
      })),
    };
    const appel = this.ecritureId ? this.api.modifierEcriture(this.ecritureId, body) : this.api.creerEcriture(body);
    appel.subscribe({
      next: () => this.router.navigate(["/ecritures"], { queryParams: this.retourParams }),
      error: (e) => (this.error = e.error?.message ?? "Erreur"),
    });
  }
}
