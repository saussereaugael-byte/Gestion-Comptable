import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { forkJoin } from "rxjs";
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
        <button class="btn-primary" (click)="ouvrirRepartitionMasse()" [disabled]="selection.size === 0"
          aria-label="Affecter la même répartition (compte) à toutes les lignes sélectionnées">
          ✏️ Répartition sur la sélection ({{ selection.size }})
        </button>
        <button class="btn-small" (click)="memeTiers()" [disabled]="!contexteId"
          aria-label="Sélectionner toutes les lignes du même fournisseur, créancier ou client (déterministe, sans IA)">
          ☑ Même fournisseur / tiers
        </button>
        <button class="btn-ia" (click)="suggererDocument()" [disabled]="selection.size === 0"
          aria-label="Suggérer l'affectation à partir des justificatifs déposés (à la demande, non bloquant)">
          Suggérer l'affectation (document)
        </button>
      </nav>
    </header>
    <p class="muted">Flux importés à affecter — cliquez « ✏️ Répartition » pour choisir vous-même les comptes et la répartition de chaque flux, puis « Valider la sélection ». L'assistant (règles + IA) n'est sollicité qu'à la demande, jamais automatiquement (SFD AFF-03).</p>
    <p>
      <label for="filtre-statut">Afficher :</label>
      <select id="filtre-statut" [(ngModel)]="filtreStatut" (ngModelChange)="chargerFlux()">
        <option value="A_AFFECTER">À affecter</option>
        <option value="AFFECTE">Affectés (corrigibles)</option>
        <option value="">Tous</option>
      </select>
      <label for="filtre-tiers">Fournisseur / client :</label>
      <input id="filtre-tiers" type="text" [(ngModel)]="filtreTiers" placeholder="Filtrer par tiers (ex. SCPI, FEDERAL…)" aria-label="Filtrer les flux par fournisseur ou client" />
      <label for="filtre-annee">Année :</label>
      <select id="filtre-annee" [(ngModel)]="filtreAnnee" (ngModelChange)="chargerFlux()">
        <option [ngValue]="null">Toutes</option>
        <option *ngFor="let a of annees" [ngValue]="a">{{ a }}</option>
      </select>
    </p>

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
        <th scope="col" class="tri" (click)="basculerTriDate()" [attr.aria-label]="'Trier par date (' + (triDate === 'desc' ? 'du plus récent au plus ancien' : 'du plus ancien au plus récent') + ')'" tabindex="0" (keydown.enter)="basculerTriDate()">
          Date
          <span class="chevrons" aria-hidden="true"><span class="chev" [class.actif]="triDate === 'asc'">▲</span><span class="chev" [class.actif]="triDate === 'desc'">▼</span></span>
        </th><th scope="col">Libellé</th><th scope="col" class="num">Montant</th>
        <th scope="col">Pièce</th><th scope="col">Statut</th><th scope="col">Justification (JUS-10/12)</th><th scope="col">Suggestion</th><th scope="col">Affectation</th>
      </tr>
      <tr *ngFor="let f of fluxAffiches()" [class.selected]="contexteId === f.id">
        <td><input type="checkbox" [checked]="selection.has(f.id)" (change)="toggle(f.id)" [attr.aria-label]="'Sélectionner le flux ' + f.reference"></td>
        <td><input type="radio" name="contexte" [checked]="contexteId === f.id" (change)="choisirContexte(f.id)" [attr.aria-label]="'Choisir comme contexte le flux ' + f.reference"></td>
        <td>{{ f.date }}</td>
        <td>{{ f.libelle }}</td>
        <td class="num">{{ f.montant | number: '1.2-2' }} €</td>
        <td>{{ f.pieceNom ? '📎 ' + f.pieceNom : '—' }}</td>
        <td>
          <span class="badge" [class.ok]="f.statut === 'AFFECTE'" [class.warn]="f.statut === 'A_AFFECTER'">{{ f.statut }}</span>
        </td>
        <td>
          <ng-container *ngIf="f.ecriture as ecr">
            <span class="badge"
                  [class.ok]="ecr.statutJustification === 'JUSTIFIEE'"
                  [class.ko]="ecr.statutJustification === 'NON_JUSTIFIEE'"
                  [class.neutral]="ecr.statutJustification === 'EXONEREE'">
              {{ ecr.statutJustification === 'JUSTIFIEE' ? 'Justifiée' : ecr.statutJustification === 'NON_JUSTIFIEE' ? 'Non justifiée' : 'Exonérée' + (ecr.exonerationJustificatif ? ' (versement associé → 455)' : '') }}
            </span>
            <!-- JUS-27 : dérogation manuelle si la détection auto (compte 455) ne s'applique pas -->
            <label *ngIf="ecr.statutJustification === 'NON_JUSTIFIEE'" class="small">
              <input type="checkbox" [checked]="ecr.exonerationJustificatif"
                     (change)="basculerExoneration(ecr)" />
              Exonérer cette écriture (versement d'associé)
            </label>
          </ng-container>
          <span *ngIf="!f.ecriture" class="muted">—</span>
        </td>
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
          <button *ngIf="f.statut === 'AFFECTE'" class="btn-small" (click)="corriger(f)"
            [attr.aria-label]="'Corriger cette affectation (flux ' + f.reference + ')'">↩ Corriger</button>
          <ng-container *ngIf="f.statut !== 'AFFECTE'">
          <button class="btn-small" (click)="suggerer(f.id)" [attr.aria-label]="'Suggestion IA à la demande pour le flux ' + f.reference">IA</button>
          <button class="btn-small" (click)="ouvrirEdition(f)" [attr.aria-label]="'Saisir manuellement la répartition du flux ' + f.reference">✏️ Répartition</button>
          <div *ngIf="editionOuverte[f.id]" class="ventilation">
            <p class="muted">Répartition manuelle — la contrepartie banque (512) est ajoutée automatiquement pour équilibrer l'écriture :</p>
            <p class="muted" *ngIf="f.montant >= 0">Flux entrant (revenu) : saisir le compte de produit (classe 7) ou client (411) au <strong>crédit</strong> — la banque 512 passera au <strong>débit</strong>.</p>
            <p class="muted" *ngIf="f.montant < 0">Flux sortant (charge) : saisir le compte de charge (classe 6) au <strong>débit</strong> — la banque 512 passera au <strong>crédit</strong>.</p>
            <div *ngFor="let l of editionManuelle[f.id]; let i = index" class="ligne-edit">
              <button type="button" class="btn-small compte-btn" (click)="ouvrirSelecteur(f, i)"
                [attr.aria-label]="'Choisir le compte de la ligne ' + (i + 1)">
                {{ l.compteCode ? l.compteCode + ' — ' + libelleCompte(l.compteCode) : '— choisir un compte —' }}
              </button>
              <input type="text" [(ngModel)]="l.libelle" placeholder="libellé" [attr.aria-label]="'Libellé de la ligne ' + (i + 1)" />
              <input type="number" step="0.01" min="0" [(ngModel)]="l.debit" placeholder="débit" [attr.aria-label]="'Débit de la ligne ' + (i + 1)" />
              <input type="number" step="0.01" min="0" [(ngModel)]="l.credit" placeholder="crédit" [attr.aria-label]="'Crédit de la ligne ' + (i + 1)" />
              <button class="btn-small" (click)="supprimerLigne(f, i)" [attr.aria-label]="'Supprimer la ligne ' + (i + 1)">✕</button>
            </div>
            <button class="btn-small" (click)="ajouterLigne(f)">+ Ajouter une ligne</button>
          </div>
          </ng-container>
        </td>
      </tr>
    </table>

    <div class="modale-fond" *ngIf="masseOuverte" role="dialog" aria-modal="true" aria-label="Affecter une répartition à toutes les lignes sélectionnées">
      <div class="modale">
        <h2>Répartition sur {{ selection.size }} ligne(s) sélectionnée(s)</h2>
        <p class="muted">Le compte choisi est imputé sur chaque flux sélectionné (montant = montant du flux : au débit si sortie, au crédit si entrée). La contrepartie banque 512 équilibre automatiquement l'écriture.</p>
        <input type="text" [(ngModel)]="selecteurMasse.recherche" (ngModelChange)="onRechercheMasse()" (keydown)="onToucheClavierMasse($event)"
          placeholder="Rechercher un compte (n° ou libellé, ex. 606, fournitures…) — ↑/↓ pour naviguer, Entrée pour choisir"
          aria-label="Rechercher un compte pour la répartition de masse" class="recherche-compte" />
        <ul class="resultats">
          <li *ngFor="let c of comptesFiltresMasse(); let i = index" [class.presel]="i === selecteurMasse.presel">
            <button type="button" (click)="choisirCompteMasse(c)" (mouseenter)="selecteurMasse.presel = i">{{ c.code }} — {{ c.libelle }}</button>
          </li>
          <li *ngIf="comptesFiltresMasse().length === 0" class="muted">Aucun compte ne correspond.</li>
        </ul>
        <p>Compte : <strong>{{ compteMasse ? compteMasse + ' — ' + libelleCompte(compteMasse) : '— choisir un compte —' }}</strong></p>
        <input type="text" [(ngModel)]="libelleMasse" placeholder="libellé des lignes (optionnel, sinon libellé du flux)" aria-label="Libellé des lignes de la répartition de masse" />
        <p>
          <button class="btn-primary" (click)="appliquerRepartitionMasse()" [disabled]="!compteMasse || selection.size === 0">
            Appliquer à {{ selection.size }} ligne(s)
          </button>
          <button type="button" class="btn-small" (click)="fermerRepartitionMasse()">Annuler</button>
        </p>
      </div>
    </div>

    <div class="modale-fond" *ngIf="selecteur" role="dialog" aria-modal="true" aria-label="Choisir un compte comptable">
      <div class="modale">
        <h2>Choisir un compte</h2>
        <input type="text" [(ngModel)]="selecteur.recherche" (ngModelChange)="onRecherche()" (keydown)="onToucheClavier($event)"
          placeholder="Rechercher par n° ou libellé (ex. 7611, dividende, loyer…) — ↑/↓ pour naviguer, Entrée pour choisir"
          aria-label="Rechercher un compte (flèches haut/bas pour naviguer, Entrée pour valider)" class="recherche-compte" />
        <ul class="resultats">
          <li *ngFor="let c of comptesFiltres(); let i = index" [class.presel]="i === selecteur.presel">
            <button type="button" (click)="choisirCompte(c)" (mouseenter)="selecteur.presel = i">{{ c.code }} — {{ c.libelle }}</button>
          </li>
          <li *ngIf="comptesFiltres().length === 0" class="muted">Aucun compte ne correspond.</li>
        </ul>
        <p class="muted">{{ comptesFiltres().length }} compte(s) affiché(s) (max 50) sur {{ comptes.length }}</p>
        <button type="button" class="btn-small" (click)="selecteur = null">Annuler</button>
      </div>
    </div>
  `,
  styles: [`
    th.tri { cursor: pointer; user-select: none; white-space: nowrap; }
    th.tri:hover { background: #0e2a42; }
    .chevrons { display: inline-flex; flex-direction: column; margin-left: 4px; vertical-align: middle; line-height: 1; }
    .chev { font-size: 9px; color: #7d93a8; }
    .chev.actif { color: #fff; }
    .sous-tableau { border-collapse: collapse; margin-top: 4px; font-size: 12px; }
    .sous-tableau th, .sous-tableau td { border: 1px solid var(--ice-border, #d0d7de); padding: 2px 6px; text-align: left; }
    .sous-tableau .num { text-align: right; font-family: Consolas, monospace; }
    .sous-tableau thead th { font-weight: 600; }
    .compte-btn { min-width: 220px; text-align: left; }
    .modale-fond { position: fixed; inset: 0; background: rgba(0,0,0,.45); display: flex; align-items: center; justify-content: center; z-index: 1000; }
    .modale { background: var(--ice-bg, #fff); color: var(--ice-text, #111); border-radius: 8px; padding: 16px; width: min(640px, 92vw); max-height: 80vh; display: flex; flex-direction: column; box-shadow: 0 8px 30px rgba(0,0,0,.35); }
    .modale h2 { margin: 0 0 8px; font-size: 18px; }
    .recherche-compte { width: 100%; padding: 8px; font-size: 15px; margin-bottom: 8px; }
    .resultats { list-style: none; margin: 0 0 8px; padding: 0; overflow-y: auto; }
    .resultats li button { display: block; width: 100%; text-align: left; padding: 6px 8px; background: none; border: none; cursor: pointer; font-size: 14px; }
    .resultats li button:hover, .resultats li button:focus { background: var(--ice-hover, #eef2f5); }
    .resultats li.presel button { background: var(--ice-hover, #dbe7f0); font-weight: 600; }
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
  filtreStatut = "A_AFFECTER";
  filtreTiers = "";
  filtreAnnee: number | null = null;
  annees: number[] = [];
  editionOuverte: Record<number, boolean> = {};
  editionManuelle: Record<number, LigneEdit[]> = {};
  /** Pop-up de sélection de compte : { fluxId, index de la ligne, recherche, presel } ou null si fermée. */
  selecteur: { fluxId: number; index: number; recherche: string; presel: number } | null = null;
  /** Modale « répartition sur la sélection » : compte unique appliqué à tous les flux cochés. */
  masseOuverte = false;
  selecteurMasse = { recherche: "", presel: 0 };
  compteMasse = "";
  libelleMasse = "";

  constructor(private api: ApiService) {}

  /** JUS-27 : case « Exonérer cette écriture (versement d'associé) » — dérogation tracée en piste d'audit. */
  basculerExoneration(ecr: any): void {
    const cible = !ecr.exonerationJustificatif;
    this.api.exonerationEcriture(ecr.id, cible, cible ? "versement d'associé non détecté automatiquement" : "").subscribe({
      next: (r: any) => {
        ecr.exonerationJustificatif = cible;
        ecr.statutJustification = r.statutJustification ?? (cible ? "EXONEREE" : ecr.statutJustification);
      },
      error: () => undefined,
    });
  }

  ngOnInit(): void {
    this.api.exercices().subscribe((r: any) => {
      this.exerciceId = r.exercices[0]?.id ?? 0;
      this.annees = r.anneesEcritures ?? [];
      this.api.comptes(this.exerciceId).subscribe((c: any) => (this.comptes = c.comptes ?? c));
      this.chargerFlux();
    });
  }

  chargerFlux(): void {
    this.api.flux(this.filtreStatut || undefined, this.filtreAnnee ?? undefined).subscribe((x: any) => {
      this.flux = x.flux;
      // Le filtre « Année » porte sur les flux bancaires eux-mêmes : un flux non encore
      // affecté n'a généré aucune écriture, son année ne figure donc pas dans anneesEcritures.
      if (Array.isArray(x.anneesFlux)) this.annees = x.anneesFlux;
      if (!this.contexteId && this.flux.length > 0) this.choisirContexte(this.flux[0].id);
    });
  }

  /** Tri date : « desc » = du plus récent au plus ancien (défaut, en haut le plus récent). */
  triDate: "asc" | "desc" = "desc";

  basculerTriDate(): void {
    this.triDate = this.triDate === "desc" ? "asc" : "desc";
  }

  /** Clé de tri chronologique pour une date JJ/MM/AAAA. */
  private cleDate(d: string): string {
    const [j, m, a] = (d ?? "").split("/");
    return `${a ?? ""}-${m ?? ""}-${j ?? ""}`;
  }

  /** Flux filtrés par le texte fournisseur/client (tiers ou libellé), insensible à la casse,
   *  triés par date selon le tri demandé (défaut : plus récent en haut). */
  fluxAffiches(): any[] {
    const q = this.filtreTiers.trim().toLowerCase();
    const filtres = q
      ? this.flux.filter((f) =>
          (f.tiers ?? "").toLowerCase().includes(q) || (f.libelle ?? "").toLowerCase().includes(q)
        )
      : [...this.flux];
    const sens = this.triDate === "desc" ? -1 : 1;
    return filtres.sort((a, b) => sens * (this.cleDate(a.date).localeCompare(this.cleDate(b.date)) || (b.id - a.id) * sens));
  }

  /**
   * Correction d'une affectation : l'API annule l'écriture par OD inverse si elle est
   * validée, la supprime sans OD si elle est encore en brouillard, puis remet le flux
   * en « à affecter » (la suggestion est conservée pour préremplir la correction).
   */
  corriger(f: any): void {
    this.statutDepot = `Correction de l'affectation de ${f.reference ?? f.id}…`;
    this.api.corrigerFlux(f.id).subscribe({
      next: () => {
        this.statutDepot = `Affectation de ${f.reference ?? f.id} annulée — le flux repasse en « à affecter », corrigez la répartition puis validez.`;
        this.chargerFlux();
      },
      error: (err) => (this.statutDepot = "Correction impossible : " + (err?.error?.message ?? err.status)),
    });
  }

  parseSug(s: string): any {
    try { return JSON.parse(s); } catch { return { source: "?" }; }
  }

  toggle(id: number): void {
    this.selection.has(id) ? this.selection.delete(id) : this.selection.add(id);
  }

  toggleAll(e: any): void {
    if (e.target.checked) this.fluxAffiches().forEach((f) => this.selection.add(f.id));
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

  /** Ouvre la pop-up de recherche de compte pour la ligne i du flux f. */
  ouvrirSelecteur(f: any, i: number): void {
    const courant = this.editionManuelle[f.id]?.[i]?.compteCode ?? "";
    this.selecteur = { fluxId: f.id, index: i, recherche: courant, presel: 0 };
  }

  /** Recherche modifiée : si la saisie correspond exactement au n° d'un compte (ex. « 616 »), ce compte est
   *  présélectionné sans clic — Entrée valide alors directement ; si un seul compte correspond, il est choisi directement. */
  onRecherche(): void {
    if (!this.selecteur) return;
    const filtres = this.comptesFiltres();
    const q = this.selecteur.recherche.trim().toLowerCase();
    const exact = filtres.findIndex((c) => String(c.code).toLowerCase() === q);
    this.selecteur.presel = exact >= 0 ? exact : 0;
    if (filtres.length === 1) this.choisirCompte(filtres[0]);
  }

  /** Navigation clavier dans la pop-up : ↑/↓ déplacent la présélection, Entrée choisit, Échap ferme. */
  onToucheClavier(e: KeyboardEvent): void {
    if (!this.selecteur) return;
    const filtres = this.comptesFiltres();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      this.selecteur.presel = Math.min(this.selecteur.presel + 1, filtres.length - 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.selecteur.presel = Math.max(this.selecteur.presel - 1, 0);
    } else if (e.key === "Enter") {
      e.preventDefault();
      const c = filtres[this.selecteur.presel];
      if (c) this.choisirCompte(c);
    } else if (e.key === "Escape") {
      e.preventDefault();
      this.selecteur = null;
    }
  }

  /** Comptes filtrés par le texte de recherche (n° ou libellé), max 50. */
  comptesFiltres(): any[] {
    const q = (this.selecteur?.recherche ?? "").trim().toLowerCase();
    if (!q) return this.comptes.slice(0, 50);
    return this.comptes
      .filter((c) => c.code.toLowerCase().includes(q) || (c.libelle ?? "").toLowerCase().includes(q))
      .slice(0, 50);
  }

  /** Affecte le compte choisi à la ligne en cours et ferme la pop-up. */
  choisirCompte(c: any): void {
    if (!this.selecteur) return;
    const ligne = this.editionManuelle[this.selecteur.fluxId]?.[this.selecteur.index];
    if (ligne) ligne.compteCode = c.code;
    this.selecteur = null;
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

  /** AFF-10/12 : suggestion depuis les justificatifs déposés (un ou N documents) — à la demande.
   *  On envoie les pièces du contexte (radio) ET celles rattachées à chaque flux sélectionné :
   *  la facture déposée peut être sur n'importe quel flux sélectionné, pas forcément le contexte. */
  suggererDocument(): void {
    const ids = [...this.selection];
    const pieceIdsContexte = this.pieces.map((p: any) => p.id);
    forkJoin(ids.map((id) => this.api.pieces(id))).subscribe({
      next: (listes: any[]) => {
        const pieceIds = [...new Set([...pieceIdsContexte, ...listes.flat().map((p: any) => p.id)])];
        this.api.suggestionDocument(ids, pieceIds).subscribe({
          next: (r: any) => {
            this.statutDepot = `${r.suggestions.length} suggestion(s) depuis le document.` +
              (r.avertissements?.length ? " Avertissements : " + r.avertissements.join(" | ") : "");
            this.ngOnInit();
          },
          error: (err) => (this.statutDepot = "Suggestion impossible : " + (err?.error?.message ?? err.status)),
        });
      },
      error: () => {
        // repli : pièces du contexte seul
        this.api.suggestionDocument(ids, pieceIdsContexte).subscribe({
          next: (r: any) => {
            this.statutDepot = `${r.suggestions.length} suggestion(s) depuis le document.` +
              (r.avertissements?.length ? " Avertissements : " + r.avertissements.join(" | ") : "");
            this.ngOnInit();
          },
          error: (err) => (this.statutDepot = "Suggestion impossible : " + (err?.error?.message ?? err.status)),
        });
      },
    });
  }

  // ---------- Répartition de masse sur la sélection ----------

  ouvrirRepartitionMasse(): void {
    this.masseOuverte = true;
    this.selecteurMasse = { recherche: "", presel: 0 };
    this.compteMasse = "";
    this.libelleMasse = "";
  }
  fermerRepartitionMasse(): void {
    this.masseOuverte = false;
  }

  comptesFiltresMasse(): any[] {
    const q = this.selecteurMasse.recherche.trim().toLowerCase();
    const base = q
      ? this.comptes.filter((c) => String(c.code).toLowerCase().includes(q) || String(c.libelle ?? "").toLowerCase().includes(q))
      : this.comptes;
    return base.slice(0, 50);
  }
  onRechercheMasse(): void {
    const filtres = this.comptesFiltresMasse();
    const q = this.selecteurMasse.recherche.trim().toLowerCase();
    const exact = filtres.findIndex((c) => String(c.code).toLowerCase() === q);
    this.selecteurMasse.presel = exact >= 0 ? exact : 0;
    if (filtres.length === 1) this.choisirCompteMasse(filtres[0]);
  }
  onToucheClavierMasse(e: KeyboardEvent): void {
    const filtres = this.comptesFiltresMasse();
    if (e.key === "ArrowDown") {
      e.preventDefault();
      this.selecteurMasse.presel = Math.min(this.selecteurMasse.presel + 1, filtres.length - 1);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      this.selecteurMasse.presel = Math.max(this.selecteurMasse.presel - 1, 0);
    } else if (e.key === "Enter" && filtres[this.selecteurMasse.presel]) {
      e.preventDefault();
      this.choisirCompteMasse(filtres[this.selecteurMasse.presel]);
    } else if (e.key === "Escape") {
      this.fermerRepartitionMasse();
    }
  }
  choisirCompteMasse(c: any): void {
    this.compteMasse = String(c.code);
    this.selecteurMasse.recherche = `${c.code} — ${c.libelle}`;
  }

  /** Applique le compte choisi à tous les flux sélectionnés : montant du flux au débit (sortie) ou crédit (entrée), contrepartie 512 auto. */
  appliquerRepartitionMasse(): void {
    if (!this.compteMasse || this.selection.size === 0) return;
    const ids = [...this.selection];
    const lignesParFlux: Record<number, any[]> = {};
    for (const id of ids) {
      const f = this.flux.find((x) => x.id === id);
      if (!f) continue;
      const m = Math.abs(Number(f.montant ?? 0));
      const ligne = {
        compteCode: this.compteMasse,
        libelle: this.libelleMasse.trim() || f.libelle || "",
        debit: f.montant < 0 ? m : 0,
        credit: f.montant >= 0 ? m : 0,
      };
      const banque = this.ligneBanque([ligne]);
      lignesParFlux[id] = banque ? [ligne, banque] : [ligne];
    }
    this.statutDepot = `Affectation du compte ${this.compteMasse} sur ${ids.length} ligne(s)…`;
    this.api.validerSelection(this.exerciceId, ids, lignesParFlux).subscribe({
      next: (r: any) => {
        this.statutDepot = `${r.valides} flux affecté(s) avec le compte ${this.compteMasse} — sources : ` +
          (r.details ?? []).map((d: any) => `${d.fluxId}:${d.source}`).join(", ");
        this.selection.clear();
        this.editionManuelle = {};
        this.editionOuverte = {};
        this.fermerRepartitionMasse();
        this.ngOnInit();
      },
      error: (err) => (this.statutDepot = "Affectation impossible : " + (err?.error?.message ?? err.status)),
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
