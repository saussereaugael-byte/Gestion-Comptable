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

interface ProfilRegul {
  id: number;
  nom: string;
  description: string;
  lignes: { compteCode: string; auxiliaire?: string; libelle: string; sens: "DEBIT" | "CREDIT" }[];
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

      <!-- Sélecteur de profil de régularisation prédéfini (pré-remplit les lignes) -->
      <section class="profil-section" *ngIf="profils.length > 0 && !ecritureId">
        <label for="profil">Profil de régularisation prédéfini :</label>
        <select id="profil" [(ngModel)]="profilSelectionne" name="profil" (ngModelChange)="appliquerProfil()">
          <option [ngValue]="null">— Aucun (saisie libre) —</option>
          <option *ngFor="let p of profils" [ngValue]="p">{{ p.nom }}</option>
        </select>
        <p class="muted" *ngIf="profilSelectionne">{{ profilSelectionne.description }}</p>
      </section>

      <table>
        <caption> Lignes de l'écriture (débit = crédit obligatoire)</caption>
        <tr><th scope="col">Compte</th><th scope="col">Auxiliaire</th><th scope="col">Libellé</th><th scope="col">Débit</th><th scope="col">Crédit</th><th scope="col"></th></tr>
        <tr *ngFor="let l of lignes; let i = index">
          <td>
            <button type="button" class="btn-small compte-btn" (click)="ouvrirSelecteur(i)"
              [attr.aria-label]="'Choisir le compte de la ligne ' + (i + 1)">
              {{ l.compteCode ? l.compteCode + ' — ' + libelleCompte(l.compteCode) : '— choisir un compte —' }}
            </button>
          </td>
          <td><input [(ngModel)]="l.auxiliaire" [name]="'aux' + i" placeholder="ex. 401FOURN"></td>
          <td><input [(ngModel)]="l.libelle" [name]="'lib' + i" required></td>
          <td><input type="number" step="0.01" min="0" [(ngModel)]="l.debit" [name]="'dr' + i"></td>
          <td><input type="number" step="0.01" min="0" [(ngModel)]="l.credit" [name]="'cr' + i"></td>
          <td><button type="button" class="btn-small danger" (click)="lignes.splice(i, 1)">✕</button></td>
        </tr>
      </table>
      <p>Total débit : {{ totalDebit() | number: '1.2-2' }} — Total crédit : {{ totalCredit() | number: '1.2-2' }}
        <span class="badge ok" *ngIf="equilibre()">équilibrée</span><span class="badge ko" *ngIf="!equilibre()">déséquilibrée</span></p>
      <button type="button" class="btn-small" (click)="ajouterLigne()">+ Ligne</button>
      <button type="submit" class="btn-primary" [disabled]="!equilibre() || !libelle">Enregistrer (brouillard)</button>
      <p class="error" *ngIf="error" role="alert">{{ error }}</p>
    </form>

    <!-- Pop-up de sélection de compte (identique à l'écran Affectation) -->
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
    .profil-section { margin: 12px 0; padding: 10px; background: var(--ice-hover, #f6f8fa); border-radius: 8px; }
    .compte-btn { min-width: 260px; text-align: left; }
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
  comptes: any[] = [];
  profils: ProfilRegul[] = [];
  profilSelectionne: ProfilRegul | null = null;
  /** Pop-up de sélection de compte : { index de la ligne, recherche, presel } ou null si fermée. */
  selecteur: { index: number; recherche: string; presel: number } | null = null;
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
    this.api.exercices().subscribe((r: any) => {
      this.exerciceId = r.exercices[0]?.id ?? 0;
      this.api.comptes(this.exerciceId).subscribe((c: any) => (this.comptes = c.comptes ?? c));
    });
    this.api.journaux().subscribe((r: any) => (this.journaux = r.journaux));
    // Charge les profils de régularisation prédéfinis
    this.api.profilsRegularisation().subscribe({
      next: (r: any) => (this.profils = r.profils ?? []),
      error: () => (this.profils = []),
    });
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

  /** Libellé PCG d'un compte à partir du plan de l'exercice. */
  libelleCompte(code: string): string {
    return this.comptes.find((c) => c.code === code)?.libelle ?? "";
  }

  /** Ouvre la pop-up de recherche de compte pour la ligne i. */
  ouvrirSelecteur(i: number): void {
    const courant = this.lignes[i]?.compteCode ?? "";
    this.selecteur = { index: i, recherche: courant, presel: 0 };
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
    const ligne = this.lignes[this.selecteur.index];
    if (ligne) {
      ligne.compteCode = c.code;
      if (!ligne.libelle) ligne.libelle = c.libelle;
    }
    this.selecteur = null;
  }

  /** Applique un profil de régularisation : remplace les lignes par la structure du profil (montants à 0). */
  appliquerProfil(): void {
    if (!this.profilSelectionne) return;
    const p = this.profilSelectionne;
    this.lignes = p.lignes.map((l) => ({
      compteCode: l.compteCode,
      auxiliaire: l.auxiliaire ?? "",
      libelle: l.libelle,
      debit: l.sens === "DEBIT" ? 0 : 0,
      credit: l.sens === "CREDIT" ? 0 : 0,
    }));
    if (!this.libelle) this.libelle = p.nom;
  }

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
