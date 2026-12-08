import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink, ActivatedRoute } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-ecritures",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Écritures</h1>
      <nav>
        <a routerLink="/affectation">Affectation bancaire</a>
        <a routerLink="/ecritures" class="active">Écritures</a>
        <a routerLink="/balance">Balance</a>
        <a routerLink="/ecritures/nouvelle" class="btn-primary" [queryParams]="filtresQueryParams">+ Nouvelle écriture</a>
        <button class="btn-small" (click)="memeAuxiliaire()" [disabled]="selection.size === 0">
          ☑ Même fournisseur / client
        </button>
        <button class="btn-primary" (click)="validerMasse()" [disabled]="selection.size === 0">
          Valider la sélection ({{ selection.size }})
        </button>
      </nav>
    </header>
    <p class="muted">Exercice {{ exerciceId }} — {{ ecritures.length }} écriture(s)</p>
    <p>
      <label for="filtre-tiers">Fournisseur / client :</label>
      <input id="filtre-tiers" type="text" [(ngModel)]="filtreTiers" placeholder="Filtrer par auxiliaire (ex. 401FOURN, 411CLIENT…) ou libellé"
        aria-label="Filtrer les écritures par fournisseur, client ou libellé" />
      <label for="filtre-compte">Compte :</label>
      <input id="filtre-compte" type="text" [(ngModel)]="filtreCompte" (change)="chargerEcritures()" placeholder="Préfixe de compte (ex. 62, 6226)"
        aria-label="Filtrer les écritures par compte (préfixe)" />
      <button *ngIf="filtreCompte" type="button" class="btn-small" (click)="effacerFiltreCompte()">✕ effacer</button>
      <span *ngIf="filtreCompte" class="badge warn">Filtre compte « {{ filtreCompte }} » actif</span>
      <label for="filtre-annee">Année :</label>
      <select id="filtre-annee" [(ngModel)]="filtreAnnee" (ngModelChange)="chargerEcritures()">
        <option [ngValue]="null">Toutes</option>
        <option *ngFor="let a of annees" [ngValue]="a">{{ a }}</option>
      </select>
      <span *ngIf="filtreAnnee" class="badge warn">Année {{ filtreAnnee }} active</span>
    </p>
    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
    <table>
      <caption class="sr-only">Liste des écritures de l'exercice</caption>
      <tr>
        <th scope="col"><input type="checkbox" aria-label="Tout sélectionner" (change)="toggleAll($event)"></th>
        <th scope="col">N°</th><th scope="col">Date</th><th scope="col">Journal</th><th scope="col">Libellé</th>
        <th scope="col">Compte affecté (hors banque)</th><th scope="col">Tiers</th>
        <th scope="col">Statut</th><th scope="col" class="num">Montant</th><th scope="col"></th>
      </tr>
      <tr *ngFor="let e of ecrituresAffichees()">
        <td><input type="checkbox" [checked]="selection.has(e.id)" (change)="toggle(e.id)" [attr.aria-label]="'Sélectionner ' + e.numero"></td>
        <td>{{ e.numero }}</td>
        <td>{{ e.date }}</td>
        <td>{{ e.journal.code }}</td>
        <td>{{ e.libelle }}</td>
        <td>
          <ng-container *ngIf="comptePrincipal(e) as cp">
            {{ cp.compte.code }} — {{ cp.compte.libelle }}
            <span class="badge" [class.ok]="cp.credit > 0" [class.warn]="cp.debit > 0">{{ cp.debit > 0 ? 'D' : 'C' }} {{ (cp.debit || cp.credit) | number: '1.2-2' }}</span>
          </ng-container>
          <span *ngIf="!comptePrincipal(e)" class="muted">—</span>
        </td>
        <td>{{ auxiliaireDe(e) || '—' }}</td>
        <td><span class="badge" [class.ok]="e.statut === 'VALIDEE'" [class.warn]="e.statut === 'BROUILLARD'">{{ e.statut }}</span></td>
        <td class="num">{{ total(e) | number: '1.2-2' }} €</td>
        <td>
          <button *ngIf="e.statut === 'BROUILLARD'" class="btn-small" (click)="valider(e.id)">Valider</button>
          <a *ngIf="e.statut === 'BROUILLARD'" class="btn-small" [routerLink]="['/ecritures', e.id, 'editer']" [queryParams]="filtresQueryParams">✎ Corriger</a>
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
  selection = new Set<number>();
  filtreTiers = "";
  filtreCompte = "";
  filtreAnnee: number | null = null;
  annees: number[] = [];

  constructor(private api: ApiService, private route: ActivatedRoute) {}

  ngOnInit(): void {
    // préfiltres éventuels depuis l'URL (ex. clic sur un montant du compte de résultat : ?compte=62&annee=2022)
    this.route.queryParamMap.subscribe((qp) => {
      this.filtreCompte = qp.get("compte") ?? this.filtreCompte;
      this.filtreTiers = qp.get("aux") ?? this.filtreTiers;
      const a = qp.get("annee");
      if (a) this.filtreAnnee = Number(a);
    });
    this.api.exercices().subscribe((r: any) => {
      this.exerciceId = r.exercices[0]?.id ?? 0;
      this.annees = r.anneesEcritures ?? [];
      this.chargerEcritures();
    });
  }

  /** Filtres courants transmis dans l'URL du formulaire d'édition pour être conservés au retour. */
  get filtresQueryParams(): Record<string, any> {
    const q: Record<string, any> = {};
    if (this.filtreTiers.trim()) q["aux"] = this.filtreTiers.trim();
    if (this.filtreCompte.trim()) q["compte"] = this.filtreCompte.trim();
    if (this.filtreAnnee) q["annee"] = this.filtreAnnee;
    return q;
  }

  chargerEcritures(): void {
    this.api
      .ecritures(this.exerciceId, undefined, this.filtreCompte.trim() || undefined, this.filtreAnnee ?? undefined)
      .subscribe((x: any) => (this.ecritures = x.ecritures));
  }

  effacerFiltreCompte(): void {
    this.filtreCompte = "";
    this.chargerEcritures();
  }

  total(e: any): number {
    return (e.lignes ?? []).reduce((s: number, l: any) => s + l.debit, 0);
  }

  /** Ligne principale de l'écriture : premier compte autre que la banque 512, avec son sens. */
  comptePrincipal(e: any): any | null {
    const l = (e.lignes ?? []).find((x: any) => x.compte?.code !== "512");
    return l ?? null;
  }

  /** Auxiliaire fournisseur/client (401xxx / 411xxx…) de l'écriture, s'il y en a un. */
  auxiliaireDe(e: any): string {
    const l = (e.lignes ?? []).find((x: any) => x.auxiliaire);
    return l?.auxiliaire ?? "";
  }

  /** Écritures filtrées par le texte fournisseur/client (auxiliaire ou libellé), insensible à la casse. */
  ecrituresAffichees(): any[] {
    const q = this.filtreTiers.trim().toLowerCase();
    if (!q) return this.ecritures;
    return this.ecritures.filter((e) =>
      this.auxiliaireDe(e).toLowerCase().includes(q) || (e.libelle ?? "").toLowerCase().includes(q)
    );
  }

  toggle(id: number): void {
    this.selection.has(id) ? this.selection.delete(id) : this.selection.add(id);
  }

  toggleAll(e: any): void {
    if (e.target.checked) this.ecrituresAffichees().forEach((x) => this.selection.add(x.id));
    else this.selection.clear();
  }

  /** Sélectionne toutes les écritures qui ont le même auxiliaire (fournisseur/client) que la sélection courante. */
  memeAuxiliaire(): void {
    const aux = [...this.selection].map((id) => this.ecritures.find((e) => e.id === id)).map((e) => (e ? this.auxiliaireDe(e) : "")).find((a) => !!a);
    if (!aux) {
      this.statut = "Sélectionnez d'abord une écriture avec un auxiliaire fournisseur/client (401xxx / 411xxx).";
      return;
    }
    for (const e of this.ecrituresAffichees()) if (this.auxiliaireDe(e) === aux) this.selection.add(e.id);
    this.statut = `${this.selection.size} écriture(s) du même tiers « ${aux} » sélectionnée(s).`;
  }

  /** Met à jour le statut d'une écriture localement — sans recharger la liste (on reste sur la ligne). */
  private majStatutLocal(id: number, statut: string): void {
    const e = this.ecritures.find((x) => x.id === id);
    if (e) e.statut = statut;
  }

  /** Validation en masse des écritures sélectionnées (une erreur n'empêche pas les autres). */
  validerMasse(): void {
    const ids = [...this.selection];
    this.statut = `Validation de ${ids.length} écriture(s)…`;
    this.api.validerMasse(ids).subscribe({
      next: (r: any) => {
        const errs = (r.erreurs ?? []).map((x: any) => `${x.id}: ${x.message}`).join(" | ");
        this.statut = `${r.valides.length} validée(s)` + (errs ? ` — refus : ${errs}` : "");
        for (const v of r.valides ?? []) this.majStatutLocal(v.id, "VALIDEE"); // pas de rechargement : on reste en place
        this.selection.clear();
      },
      error: (err) => (this.statut = "Validation refusée : " + (err?.error?.message ?? err?.message ?? err.status)),
    });
  }

  valider(id: number): void {
    this.statut = "Validation en cours…";
    this.api.validerEcriture(id).subscribe({
      next: (r: any) => {
        this.statut = `Écriture ${r?.ecriture?.numero ?? id} validée.`;
        this.majStatutLocal(id, "VALIDEE"); // mise à jour locale : la ligne reste visible, pas de remontée en haut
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
        this.majStatutLocal(id, "BROUILLARD");
      },
      error: (err) => (this.statut = "Dévalidation refusée : " + (err?.error?.message ?? err?.message ?? err.status)),
    });
  }
}
