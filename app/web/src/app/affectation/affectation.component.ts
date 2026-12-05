import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-affectation",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Affectation bancaire</h1>
      <nav aria-label="Navigation principale">
        <a routerLink="/ecritures">Écritures</a>
        <a routerLink="/balance">Balance</a>
        <button class="btn-primary" (click)="validerSelection()" [disabled]="selection.size === 0">
          Suggérer + valider la sélection ({{ selection.size }})
        </button>
        <button class="btn-ia" (click)="memeTiers()" [disabled]="!contexteId"
          aria-label="IA — Même fournisseur, créancier ou client : sélectionner toutes les lignes du même tiers">
          IA — Même fournisseur, créancier ou client
        </button>
        <button class="btn-ia" (click)="suggererDocument()" [disabled]="selection.size === 0"
          aria-label="Suggérer l'affectation à partir des justificatifs déposés">
          Suggérer l'affectation (document)
        </button>
      </nav>
    </header>
    <p class="muted">Flux importés à affecter — l'assistant applique les règles puis le mock IA ; rien n'est pré-rempli automatiquement (SFD AFF-03).</p>

    <fieldset class="justificatifs">
      <legend>Justificatif(s)</legend>
      <p class="muted">Déposez un ou plusieurs documents (PDF, images, CSV) — ils seront lus par l'assistant IA pour proposer les affectations. Pièces rattachées au flux sélectionné (bouton « Contexte ») ci-dessous.</p>
      <div
        class="dropzone"
        [class.dragover]="dragOver"
        (dragover)="$event.preventDefault(); dragOver = true"
        (dragleave)="dragOver = false"
        (drop)="onDrop($event)"
      >
        <label for="fichiers">Glissez-déposez des fichiers ici, ou choisissez-les :</label>
        <input id="fichiers" type="file" multiple (change)="onFiles($event)" />
      </div>
      <p role="status" aria-live="polite" class="muted">{{ statutDepot }}</p>
      <ul *ngIf="pieces.length > 0">
        <li *ngFor="let p of pieces">
          <a href="#" (click)="telecharger(p.id, p.nom); $event.preventDefault()">{{ p.nom }}</a>
          <span class="muted">({{ p.empreinte.slice(0, 12) }}…)</span>
          <button class="btn-small" (click)="supprimer(p.id)" [attr.aria-label]="'Supprimer ' + p.nom">Supprimer</button>
        </li>
      </ul>
    </fieldset>

    <table>
      <caption class="sr-only">Flux bancaires en attente d'affectation</caption>
      <tr>
        <th scope="col"><input type="checkbox" aria-label="Tout sélectionner" (change)="toggleAll($event)"></th>
        <th scope="col">Contexte</th>
        <th scope="col">Date</th><th scope="col">Libellé</th><th scope="col" class="num">Montant</th>
        <th scope="col">Pièce</th><th scope="col">Suggestion</th><th scope="col"></th>
      </tr>
      <tr *ngFor="let f of flux" [class.selected]="contexteId === f.id">
        <td><input type="checkbox" [checked]="selection.has(f.id)" (change)="toggle(f.id)" [attr.aria-label]="'Sélectionner le flux ' + f.reference"></td>
        <td><input type="radio" name="contexte" [checked]="contexteId === f.id" (change)="choisirContexte(f.id)" [attr.aria-label]="'Choisir comme contexte le flux ' + f.reference"></td>
        <td>{{ f.date }}</td>
        <td>{{ f.libelle }}</td>
        <td class="num">{{ f.montant | number: '1.2-2' }} €</td>
        <td>{{ f.pieceNom ? '📎 ' + f.pieceNom : '—' }}</td>
        <td>
          <span *ngIf="f.suggestion" class="badge ok">{{ parseSug(f.suggestion).source }}</span>
          <span *ngIf="!f.suggestion" class="muted">—</span>
          <div *ngIf="ventilationDe(f) as v" class="ventilation">
            <label [attr.for]="'princ-' + f.id">Principal {{ v.mois }} (€)</label>
            <input [id]="'princ-' + f.id" type="number" step="0.01" [ngModel]="editions[f.id]?.principal ?? v.principal"
              (ngModelChange)="setEdition(f.id, 'principal', $event)" />
            <label [attr.for]="'inter-' + f.id">Intérêts {{ v.mois }} (€)</label>
            <input [id]="'inter-' + f.id" type="number" step="0.01" [ngModel]="editions[f.id]?.interets ?? v.interets"
              (ngModelChange)="setEdition(f.id, 'interets', $event)" />
          </div>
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
  contexteId = 0;
  pieces: any[] = [];
  dragOver = false;
  statutDepot = "";
  editions: Record<number, { principal: number; interets: number }> = {};

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe((r: any) => {
      this.exerciceId = r.exercices[0]?.id ?? 0;
      this.api.flux("A_AFFECTER").subscribe((x: any) => {
        this.flux = x.flux;
        if (!this.contexteId && this.flux.length > 0) this.choisirContexte(this.flux[0].id);
      });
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

  choisirContexte(id: number): void {
    this.contexteId = id;
    this.api.pieces(id).subscribe((r: any) => (this.pieces = r.pieces));
  }

  onFiles(e: any): void {
    const fichiers: File[] = Array.from(e.target.files ?? []);
    this.deposer(fichiers);
    e.target.value = "";
  }

  onDrop(e: DragEvent): void {
    e.preventDefault();
    this.dragOver = false;
    const fichiers: File[] = Array.from(e.dataTransfer?.files ?? []);
    this.deposer(fichiers);
  }

  deposer(fichiers: File[]): void {
    if (!this.contexteId || fichiers.length === 0) return;
    this.statutDepot = `Dépôt de ${fichiers.length} document(s)…`;
    let faits = 0;
    for (const f of fichiers) {
      this.api.uploadPiece(f, this.contexteId).subscribe({
        next: () => {
          faits++;
          this.statutDepot = `${faits}/${fichiers.length} déposé(s)`;
          this.choisirContexte(this.contexteId);
        },
        error: (err) => {
          faits++;
          this.statutDepot = err?.error?.code === "DOUBLON"
            ? `${f.name} : déjà déposé (empreinte identique)`
            : `${f.name} : erreur (${err?.error?.message ?? err.status})`;
        },
      });
    }
  }

  telecharger(id: number, nom: string): void {
    this.api.telechargerPiece(id).subscribe((b: Blob) => {
      const url = URL.createObjectURL(b);
      const a = document.createElement("a");
      a.href = url;
      a.download = nom;
      a.click();
      URL.revokeObjectURL(url);
    });
  }

  supprimer(id: number): void {
    this.api.supprimerPiece(id).subscribe(() => this.choisirContexte(this.contexteId));
  }

  suggerer(id: number): void {
    this.api.suggestionFlux(id).subscribe(() => this.ngOnInit());
  }

  ventilationDe(f: any): any {
    const s = f.suggestion ? this.parseSug(f.suggestion) : null;
    return s?.ventilation ?? null;
  }

  setEdition(fluxId: number, champ: "principal" | "interets", valeur: number): void {
    const v = this.ventilationDe(this.flux.find((f) => f.id === fluxId));
    const courant = this.editions[fluxId] ?? { principal: v?.principal ?? 0, interets: v?.interets ?? 0 };
    this.editions[fluxId] = { ...courant, [champ]: Number(valeur) };
  }

  /** AFF-09 : sélectionne toutes les lignes du même fournisseur / créancier / client. */
  memeTiers(): void {
    this.api.memesTiers(this.contexteId).subscribe((r: any) => {
      for (const f of r.flux) this.selection.add(f.id);
      this.statutDepot = `${r.flux.length} ligne(s) du même tiers sélectionnée(s).`;
    });
  }

  /** AFF-10/12 : suggestion depuis les justificatifs déposés (un ou N documents). */
  suggererDocument(): void {
    const ids = [...this.selection];
    const pieceIds = this.pieces.map((p: any) => p.id);
    this.api.suggestionDocument(ids, pieceIds).subscribe({
      next: (r: any) => {
        this.statutDepot = `${r.suggestions.length} suggestion(s) depuis le document.` +
          (r.avertissements?.length ? " Avertissements : " + r.avertissements.join(" | ") : "");
        this.ngOnInit();
      },
      error: (err) => (this.statutDepot = "Suggestion impossible : " + (err?.error?.message ?? err.status)),
    });
  }

  validerSelection(): void {
    const ids = [...this.selection];
    // AFF-12 : ventilations modifiées mois par mois → lignesParFlux
    const lignesParFlux: Record<number, any[]> = {};
    for (const id of ids) {
      const e = this.editions[id];
      if (!e) continue;
      const f = this.flux.find((x) => x.id === id);
      const montant = Math.abs(f?.montant ?? (e.principal + e.interets));
      lignesParFlux[id] = [
        { compteCode: "164", libelle: `${f?.libelle ?? ""} — principal (modifié)`, debit: e.principal, credit: 0 },
        { compteCode: "6611", libelle: `${f?.libelle ?? ""} — intérêts (modifié)`, debit: e.interets, credit: 0 },
        { compteCode: "512", libelle: "Banque", debit: 0, credit: montant },
      ];
    }
    Promise.all(ids.map((id) => this.api.suggestionFlux(id).toPromise())).then(() => {
      this.api.validerSelection(this.exerciceId, ids, Object.keys(lignesParFlux).length ? lignesParFlux : undefined)
        .subscribe(() => {
          this.selection.clear();
          this.editions = {};
          this.ngOnInit();
        });
    });
  }
}
