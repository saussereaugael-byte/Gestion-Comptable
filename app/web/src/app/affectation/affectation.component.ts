import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

interface LigneEdit {
  compteCode: string;
  libelle: string;
  debit: number;
  credit: number;
}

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
          Valider la sélection ({{ selection.size }})
        </button>
        <button class="btn-ia" (click)="memeTiers()" [disabled]="!contexteId"
          aria-label="IA — Même fournisseur, créancier ou client : sélectionner toutes les lignes du même tiers">
          IA — Même fournisseur, créancier ou client
        </button>
        <button class="btn-ia" (click)="suggererDocument()" [disabled]="selection.size === 0"
          aria-label="Suggérer l'affectation à partir des justificatifs déposés (à la demande, non bloquant)">
          Suggérer l'affectation (document)
        </button>
      </nav>
    </header>
    <p class="muted">Flux importés à affecter — cliquez « ✏️ Répartition » pour choisir vous-même les comptes et la répartition de chaque flux, puis « Valider la sélection ». L'assistant (règles + IA) n'est sollicité qu'à la demande, jamais automatiquement (SFD AFF-03).</p>

    <fieldset class="justificatifs">
      <legend>Justificatif(s)</legend>
      <p class="muted">Déposez un ou plusieurs documents (PDF, images, CSV, JSON — jusqu'à 25 Mo) — lus par l'assistant IA uniquement si vous cliquez « Suggérer l'affectation (document) ». Pièces rattachées au flux sélectionné (bouton « Contexte ») ci-dessous.</p>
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
        <th scope="col">Pièce</th><th scope="col">Suggestion</th><th scope="col">Affectation</th>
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
          <table class="sous-tableau" *ngIf="lignesAffichees(f).length > 0">
            <thead>
              <tr><th scope="col">Compte</th><th scope="col">Libellé</th><th scope="col" class="num">Débit</th><th scope="col" class="num">Crédit</th></tr>
            </thead>
            <tbody>
              <tr *ngFor="let l of lignesAffichees(f)">
                <td>{{ l.compteCode }} — {{ libelleCompte(l.compteCode) }}</td>
                <td>{{ l.libelle }}</td>
                <td class="num">{{ l.debit > 0 ? (l.debit | number: '1.2-2') : '' }}</td>
                <td class="num">{{ l.credit > 0 ? (l.credit | number: '1.2-2') : '' }}</td>
              </tr>
            </tbody>
          </table>
        </td>
        <td>
          <button class="btn-small" (click)="suggerer(f.id)" [attr.aria-label]="'Suggestion IA à la demande pour le flux ' + f.reference">IA</button>
          <button class="btn-small" (click)="ouvrirEdition(f)" [attr.aria-label]="'Saisir manuellement la répartition du flux ' + f.reference">✏️ Répartition</button>
          <div *ngIf="editionOuverte[f.id]" class="ventilation">
            <p class="muted">Répartition manuelle — la contrepartie banque (512) est ajoutée automatiquement pour équilibrer l'écriture :</p>
            <p class="muted" *ngIf="f.montant >= 0">Flux entrant (revenu) : saisir le compte de produit (classe 7) ou client (411) au <strong>crédit</strong> — la banque 512 passera au <strong>débit</strong>.</p>
            <p class="muted" *ngIf="f.montant < 0">Flux sortant (charge) : saisir le compte de charge (classe 6) au <strong>débit</strong> — la banque 512 passera au <strong>crédit</strong>.</p>
            <div *ngFor="let l of editionManuelle[f.id]; let i = index" class="ligne-edit">
              <select [(ngModel)]="l.compteCode" [attr.aria-label]="'Compte de la ligne ' + (i + 1)">
                <option value="">— compte —</option>
                <option *ngFor="let c of comptes" [value]="c.code">{{ c.code }} — {{ c.libelle }}</option>
              </select>
              <input type="text" [(ngModel)]="l.libelle" placeholder="libellé" [attr.aria-label]="'Libellé de la ligne ' + (i + 1)" />
              <input type="number" step="0.01" min="0" [(ngModel)]="l.debit" placeholder="débit" [attr.aria-label]="'Débit de la ligne ' + (i + 1)" />
              <input type="number" step="0.01" min="0" [(ngModel)]="l.credit" placeholder="crédit" [attr.aria-label]="'Crédit de la ligne ' + (i + 1)" />
              <button class="btn-small" (click)="supprimerLigne(f, i)" [attr.aria-label]="'Supprimer la ligne ' + (i + 1)">✕</button>
            </div>
            <button class="btn-small" (click)="ajouterLigne(f)">+ Ajouter une ligne</button>
          </div>
        </td>
      </tr>
    </table>
  `,
  styles: [`
    .sous-tableau { border-collapse: collapse; margin-top: 4px; font-size: 12px; }
    .sous-tableau th, .sous-tableau td { border: 1px solid var(--ice-border, #d0d7de); padding: 2px 6px; text-align: left; }
    .sous-tableau .num { text-align: right; font-family: Consolas, monospace; }
    .sous-tableau thead th { font-weight: 600; }
  `],
})
export class AffectationComponent implements OnInit {
  flux: any[] = [];
  selection = new Set<number>();
  exerciceId = 0;
  contexteId = 0;
  pieces: any[] = [];
  comptes: any[] = [];
  dragOver = false;
  statutDepot = "";
  editionOuverte: Record<number, boolean> = {};
  editionManuelle: Record<number, LigneEdit[]> = {};

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe((r: any) => {
      this.exerciceId = r.exercices[0]?.id ?? 0;
      this.api.comptes(this.exerciceId).subscribe((c: any) => (this.comptes = c.comptes ?? c));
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
            : err?.error?.code === "TROP_GROS"
              ? `${f.name} : trop volumineux (${err?.error?.message ?? "seuil dépassé"})`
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

  /** IA à la demande, jamais bloquante : enregistre juste la suggestion du flux. */
  suggerer(id: number): void {
    this.api.suggestionFlux(id).subscribe({
      next: () => this.ngOnInit(),
      error: (err) => (this.statutDepot = "Suggestion IA indisponible (repli déterministe à la validation) : " + (err?.error?.message ?? err.status)),
    });
  }

  /** Ouvre l'éditeur de répartition manuelle (pré-rempli depuis la suggestion si présente). */
  ouvrirEdition(f: any): void {
    if (!this.editionManuelle[f.id]) {
      const sug = f.suggestion ? this.parseSug(f.suggestion) : null;
      let lignes: LigneEdit[];
      if (Array.isArray(sug?.lignes) && sug.lignes.length) {
        lignes = sug.lignes
          .filter((l: any) => l.compteCode !== "512") // la contrepartie banque est recalculée à la validation
          .map((l: any) => ({
            compteCode: String(l.compteCode ?? ""),
            libelle: String(l.libelle ?? f.libelle),
            debit: Number(l.debit ?? 0),
            credit: Number(l.credit ?? 0),
          }));
      } else {
        const montantAbs = Math.abs(f.montant);
        const estJanvier = (f.date ?? "").split("/")[1] === "01"; // date au format JJ/MM/AAAA
        if (f.montant >= 0) {
          // produit : 7611 au crédit, banque 512 au débit — sauf en janvier : encaissement d'un PCA
          // constaté en N-1 (OD D 487 / C 7611 à la clôture) → écriture bancaire 2026 = D 512 / C 487
          lignes = estJanvier
            ? [{ compteCode: "487", libelle: `${f.libelle} — solde du PCA constaté en N-1`, debit: 0, credit: montantAbs }]
            : [{ compteCode: "7611", libelle: f.libelle, debit: 0, credit: montantAbs }];
        } else {
          lignes = [{ compteCode: "", libelle: f.libelle, debit: montantAbs, credit: 0 }];
        }
      }
      this.editionManuelle[f.id] = lignes;
    }
    this.editionOuverte[f.id] = !this.editionOuverte[f.id];
  }

  ajouterLigne(f: any): void {
    this.editionManuelle[f.id].push({ compteCode: "", libelle: "", debit: 0, credit: 0 });
  }

  supprimerLigne(f: any, i: number): void {
    this.editionManuelle[f.id].splice(i, 1);
  }

  /** Libellé PCG d'un compte à partir du plan de l'exercice. */
  libelleCompte(code: string): string {
    return this.comptes.find((c) => c.code === code)?.libelle ?? "";
  }

  /** Contrepartie banque (512) qui équilibre une liste de lignes — null si déjà équilibré (ex. reprise PCA 487/7611). */
  private ligneBanque(lignes: LigneEdit[]): LigneEdit | null {
    const totalD = lignes.reduce((a, l) => a + Number(l.debit || 0), 0);
    const totalC = lignes.reduce((a, l) => a + Number(l.credit || 0), 0);
    const diff = totalD - totalC;
    if (Math.abs(diff) < 0.005) return null;
    return diff > 0
      ? { compteCode: "512", libelle: "Banque", debit: 0, credit: Number(diff.toFixed(2)) }
      : { compteCode: "512", libelle: "Banque", debit: Number((-diff).toFixed(2)), credit: 0 };
  }

  /** Lignes affichées dans la colonne Suggestion : édition manuelle en cours si ouverte, sinon la suggestion enregistrée. */
  lignesAffichees(f: any): LigneEdit[] {
    if (this.editionOuverte[f.id] && this.editionManuelle[f.id]?.length) {
      const lignes = this.editionManuelle[f.id].filter((l) => l.compteCode);
      const banque = this.ligneBanque(lignes);
      return banque ? [...lignes, banque] : lignes;
    }
    const s = f.suggestion ? this.parseSug(f.suggestion) : null;
    return Array.isArray(s?.lignes) ? s.lignes : [];
  }

  /** AFF-09 : sélectionne toutes les lignes du même fournisseur / créancier / client. */
  memeTiers(): void {
    this.api.memesTiers(this.contexteId).subscribe((r: any) => {
      for (const f of r.flux) this.selection.add(f.id);
      this.statutDepot = `${r.flux.length} ligne(s) du même tiers sélectionnée(s).`;
    });
  }

  /** AFF-10/12 : suggestion depuis les justificatifs déposés (un ou N documents) — à la demande. */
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

  /**
   * Validation directe de la sélection : les répartitions saisies manuellement
   * (lignesParFlux) priment ; sinon la suggestion enregistrée, sinon le repli
   * déterministe serveur (règles + mock). Aucun appel IA dans ce chemin.
   */
  validerSelection(): void {
    const ids = [...this.selection];
    const lignesParFlux: Record<number, any[]> = {};
    for (const id of ids) {
      const lignes = this.editionManuelle[id];
      if (!lignes || !lignes.length) continue;
      const f = this.flux.find((x) => x.id === id);
      const lignesFiltrees = lignes
        .filter((l) => l.compteCode)
        .map((l) => ({
          compteCode: l.compteCode,
          libelle: l.libelle || f?.libelle || "",
          debit: Number(l.debit || 0),
          credit: Number(l.credit || 0),
        }));
      // contrepartie banque 512 qui équilibre l'écriture (null si déjà équilibré, ex. reprise PCA)
      const banque = this.ligneBanque(lignesFiltrees);
      lignesParFlux[id] = banque ? [...lignesFiltrees, banque] : lignesFiltrees;
    }
    this.api
      .validerSelection(this.exerciceId, ids, Object.keys(lignesParFlux).length ? lignesParFlux : undefined)
      .subscribe({
        next: (r: any) => {
          this.statutDepot = `${r.valides} flux affecté(s) — sources : ` +
            (r.details ?? []).map((d: any) => `${d.fluxId}:${d.source}`).join(", ");
          this.selection.clear();
          this.editionManuelle = {};
          this.editionOuverte = {};
          this.ngOnInit();
        },
        error: (err) => (this.statutDepot = "Validation impossible : " + (err?.error?.message ?? err.status)),
      });
  }
}
