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
        <a routerLink="/ecritures/nouvelle" class="btn-primary" [queryParams]="nouvelleEcritureParams">+ Nouvelle écriture</a>
        <button class="btn-small" (click)="memeAuxiliaire()" [disabled]="selection.size === 0">
          ☑ Même fournisseur / client
        </button>
        <button class="btn-primary" (click)="validerMasse()" [disabled]="selection.size === 0">
          Valider la sélection ({{ selection.size }})
        </button>
        <!-- JUS-36 : justification en masse — on dépose une PJ puis on la rattache à toute la sélection -->
        <button class="btn-primary" (click)="inputPj.click()" [disabled]="selection.size === 0"
          aria-label="Justifier la sélection : déposer une pièce justificative rattachée à toutes les écritures sélectionnées">
          📎 Justifier la sélection ({{ selection.size }})
        </button>
        <input #inputPj type="file" class="sr-only" (change)="justifierSelection(inputPj)" aria-hidden="true" tabindex="-1" />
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
      <label for="filtre-justification">Justification (JUS-13) :</label>
      <select id="filtre-justification" [(ngModel)]="filtreJustification" (ngModelChange)="chargerEcritures()">
        <option [ngValue]="null">Toutes</option>
        <option value="NON_JUSTIFIEE">Non justifiées</option>
        <option value="JUSTIFIEE">Justifiées</option>
        <option value="EXONEREE">Exonérées</option>
      </select>
    </p>
    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
    <table>
      <caption class="sr-only">Liste des écritures de l'exercice</caption>
      <tr>
        <th scope="col"><input type="checkbox" aria-label="Tout sélectionner" (change)="toggleAll($event)"></th>
        <th scope="col">N°</th>
        <th scope="col" class="tri" (click)="basculerTriDate()" [attr.aria-label]="'Trier par date (' + (triDate === 'desc' ? 'du plus récent au plus ancien' : 'du plus ancien au plus récent') + ')'" tabindex="0" (keydown.enter)="basculerTriDate()">
          Date
          <span class="chevrons" aria-hidden="true"><span class="chev" [class.actif]="triDate === 'asc'">▲</span><span class="chev" [class.actif]="triDate === 'desc'">▼</span></span>
        </th><th scope="col">Journal</th><th scope="col">Libellé</th>
        <th scope="col">Compte affecté (hors banque)</th><th scope="col">Tiers</th>
        <th scope="col">Statut</th><th scope="col">Justification (JUS-10/12)</th><th scope="col" class="num">Montant</th><th scope="col"></th>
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
        <td>
          <span class="badge"
                [class.ok]="e.statutJustification === 'JUSTIFIEE'"
                [class.ko]="e.statutJustification === 'NON_JUSTIFIEE'"
                [class.neutral]="e.statutJustification === 'EXONEREE'">
            {{ e.statutJustification === 'JUSTIFIEE' ? 'Justifiée' : e.statutJustification === 'NON_JUSTIFIEE' ? 'Non justifiée' : (e.exonerationJustificatif || lignesEn455(e) ? 'Exonérée (versement associé → 455)' : 'Exonérée') }}
          </span>
        </td>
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
  /** exerciceId transmis par la page de départ (États/Balance) — prioritaire sur l'exercice par défaut. */
  exerciceIdParam: number | null = null;
  annees: number[] = [];
  /** JUS-13 : filtre par état de justification (NON_JUSTIFIEE / JUSTIFIEE / EXONEREE). */
  filtreJustification: string | null = null;

  constructor(private api: ApiService, private route: ActivatedRoute) {}

  ngOnInit(): void {
    // préfiltres éventuels depuis l'URL (ex. clic sur un montant du compte de résultat : ?compte=62&annee=2022&exerciceId=1)
    this.route.queryParamMap.subscribe((qp) => {
      this.filtreCompte = qp.get("compte") ?? this.filtreCompte;
      this.filtreTiers = qp.get("aux") ?? this.filtreTiers;
      const a = qp.get("annee");
      if (a) this.filtreAnnee = Number(a);
      const ex = qp.get("exerciceId");
      if (ex && Number.isFinite(Number(ex))) this.exerciceIdParam = Number(ex);
    });
    this.api.exercices().subscribe((r: any) => {
      // le filtre de départ (redirection depuis États/Balance) prime sur l'exercice par défaut
      this.exerciceId = this.exerciceIdParam ?? r.exercices[0]?.id ?? 0;
      this.annees = r.anneesEcritures ?? [];
      this.chargerEcritures();
    });
  }

  /** Filtres courants transmis dans l'URL du formulaire d'édition pour être conservés au retour. */
  get filtresQueryParams(): Record<string, any> {
    const q: Record<string, any> = {};
    if (this.exerciceId) q["exerciceId"] = this.exerciceId;
    if (this.filtreTiers.trim()) q["aux"] = this.filtreTiers.trim();
    if (this.filtreCompte.trim()) q["compte"] = this.filtreCompte.trim();
    if (this.filtreAnnee) q["annee"] = this.filtreAnnee;
    return q;
  }

  /** Query params du bouton « + Nouvelle écriture » : les filtres courants, plus les id des
   *  écritures sélectionnées (une ou plusieurs, séparés par des virgules) en « source » — le
   *  formulaire d'OD affiche alors ces écritures en lecture seule à droite, pour guider la
   *  régularisation (extourne des comptes d'attente 486/487/4181… vers charge/produit, une OD
   *  multi-lignes pouvant extourner plusieurs écritures en une seule fois). Le formulaire reste vierge. */
  get nouvelleEcritureParams(): Record<string, any> {
    const q: Record<string, any> = { ...this.filtresQueryParams };
    if (this.selection.size > 0) q["source"] = [...this.selection].sort((a, b) => a - b).join(",");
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

  /** Écritures filtrées par le texte fournisseur/client (auxiliaire ou libellé), insensible à la casse,
   *  triées par date selon le tri demandé (défaut : plus récent en haut). */
  ecrituresAffichees(): any[] {
    const q = this.filtreTiers.trim().toLowerCase();
    let filtres = q
      ? this.ecritures.filter((e) =>
          this.auxiliaireDe(e).toLowerCase().includes(q) || (e.libelle ?? "").toLowerCase().includes(q)
        )
      : [...this.ecritures];
    // JUS-13 : filtre « non justifiées » / état de justification
    if (this.filtreJustification) filtres = filtres.filter((e) => e.statutJustification === this.filtreJustification);
    const sens = this.triDate === "desc" ? -1 : 1;
    return filtres.sort((a, b) => sens * (this.cleDate(a.date).localeCompare(this.cleDate(b.date)) || (b.id - a.id) * sens));
  }

  /** JUS-28 : badge « versement associé → 455 » si une ligne impute le compte 455. */
  lignesEn455(e: any): boolean {
    return (e.lignes ?? []).some((l: any) => String(l.compte?.code ?? "").startsWith("455"));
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
  /** JUS-36 : dépose la PJ choisie puis la rattache à toutes les écritures sélectionnées
   *  (bouton « Justifier la sélection ») — chaque écriture passe JUSTIFIEE. */
  justifierSelection(input: HTMLInputElement): void {
    const fichier = input.files?.[0];
    if (!fichier || this.selection.size === 0) return;
    const ids = [...this.selection];
    this.statut = `Dépôt de ${fichier.name} puis justification de ${ids.length} écriture(s)…`;
    this.api.uploadPiece(fichier, undefined, undefined, "JUSTIFICATIF_COMMUN").subscribe({
      next: (r: any) => {
        const pieceId = r.piece.id;
        this.api.justifierSelection(ids, pieceId).subscribe({
          next: (r2: any) => {
            this.statut = `${r2.justifiees.length} écriture(s) justifiée(s) par ${fichier.name} (JUS-36)`;
            for (const id of r2.justifiees) this.majStatutLocal(id, this.ecritures.find((e) => e.id === id)?.statut ?? "");
            // met à jour le badge de justification localement
            for (const e of this.ecritures) if (r2.justifiees.includes(e.id)) e.statutJustification = "JUSTIFIEE";
            this.selection.clear();
            input.value = "";
          },
          error: (err) => (this.statut = "Justification refusée : " + (err?.error?.message ?? err?.message ?? err?.status)),
        });
      },
      error: (err) => {
        this.statut = "Dépôt de la pièce refusé : " + (err?.error?.message ?? err?.message ?? err?.status);
        input.value = "";
      },
    });
  }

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
