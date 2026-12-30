import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { Router, RouterLink, ActivatedRoute } from "@angular/router";
import { forkJoin } from "rxjs";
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
    <div class="layout" [class.avec-source]="ecrituresSource.length > 0">
    <form (ngSubmit)="submit()">
      <div class="grid3">
        <div><label for="journal">Journal</label>
          <select id="journal" [(ngModel)]="journalCode" name="journal">
            <option *ngFor="let j of journaux" [value]="j.code">{{ j.code }} — {{ j.libelle }}</option>
          </select></div>
        <div><label for="date">Date (JJ/MM/AAAA)</label><input id="date" [(ngModel)]="date" name="date" required></div>
        <div class="col-libelle"><label for="libelle">Libellé</label><input id="libelle" [(ngModel)]="libelle" name="libelle" required></div>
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
        <tr><th scope="col">Compte</th><th scope="col">Auxiliaire</th><th scope="col">Libellé</th><th scope="col" class="num col-montant">Débit</th><th scope="col" class="num col-montant">Crédit</th><th scope="col"></th></tr>
        <tr *ngFor="let l of lignes; let i = index">
          <td>
            <button type="button" class="btn-small compte-btn" (click)="ouvrirSelecteur(i)"
              [attr.aria-label]="'Choisir le compte de la ligne ' + (i + 1)">
              {{ l.compteCode ? l.compteCode + ' — ' + libelleCompte(l.compteCode) : '— choisir un compte —' }}
            </button>
          </td>
          <td><input [(ngModel)]="l.auxiliaire" [name]="'aux' + i" placeholder="ex. 401FOURN"></td>
          <td><input [(ngModel)]="l.libelle" [name]="'lib' + i" required></td>
          <td class="num col-montant"><input class="montant" type="number" step="0.01" min="0" [(ngModel)]="l.debit" [name]="'dr' + i"></td>
          <td class="num col-montant"><input class="montant" type="number" step="0.01" min="0" [(ngModel)]="l.credit" [name]="'cr' + i"></td>
          <td><button type="button" class="btn-small danger" (click)="lignes.splice(i, 1)">✕</button></td>
        </tr>
      </table>
      <p>Total débit : {{ totalDebit() | number: '1.2-2' }} — Total crédit : {{ totalCredit() | number: '1.2-2' }}
        <span class="badge ok" *ngIf="equilibre()">équilibrée</span><span class="badge ko" *ngIf="!equilibre()">déséquilibrée</span></p>
      <button type="button" class="btn-small" (click)="ajouterLigne()">+ Ligne</button>
      <button type="submit" class="btn-primary">Enregistrer (brouillard)</button>
      <p class="error" *ngIf="error" role="alert">{{ error }}</p>
    </form>

    <!-- Pop-up de validation : liste les champs obligatoires manquants avant création -->
    <div class="modale-fond" *ngIf="erreursValidation.length > 0" role="alertdialog" aria-modal="true" aria-label="Champs obligatoires manquants">
      <div class="modale">
        <h2>Enregistrement impossible</h2>
        <p>Champs obligatoires manquants ou invalides :</p>
        <ul>
          <li *ngFor="let e of erreursValidation">{{ e }}</li>
        </ul>
        <button type="button" class="btn-primary" (click)="erreursValidation = []">OK</button>
      </div>
    </div>

    <!-- Écriture(s) sélectionnée(s) en amont (query param « source », id séparés par des virgules) :
         affichée(s) en lecture seule à droite pour guider la saisie de l'OD de régularisation.
         Tous les panneaux sont regroupés dans .col-source pour occuper UNIQUEMENT la colonne de
         droite du grid (sinon le placement auto répartirait les asides sur les 2 colonnes et un
         panneau recouvrirait le bouton « Enregistrer »). -->
    <div class="col-source" *ngIf="ecrituresSource.length > 0">
    <!-- Vision consolidée par compte à extourner (affichée seulement si plusieurs écritures sources) :
         l'OD d'extourne se saisit par compte mouvementé, pas par écriture d'origine. -->
    <aside class="panneau-source" *ngIf="ecrituresSource.length > 1" aria-label="Vision consolidée par compte à extourner (lecture seule)">
      <h2>Vision consolidée par compte à extourner</h2>
      <p class="muted">{{ ecrituresSource.length }} écritures sélectionnées — totaux par compte (et auxiliaire) :</p>
      <table>
        <caption class="sr-only">Totaux par compte des écritures sélectionnées (lecture seule)</caption>
        <tr><th scope="col">Compte</th><th scope="col">Auxiliaire</th><th scope="col" class="num col-montant">Débit</th><th scope="col" class="num col-montant">Crédit</th></tr>
        <tr *ngFor="let c of consolideSource()">
          <td>{{ c.compteCode }} — {{ libelleCompte(c.compteCode) }}</td>
          <td>{{ c.auxiliaire || '—' }}</td>
          <td class="num col-montant">{{ c.debit > 0 ? (c.debit | number: '1.2-2') : '' }}</td>
          <td class="num col-montant">{{ c.credit > 0 ? (c.credit | number: '1.2-2') : '' }}</td>
        </tr>
      </table>
    </aside>
    <aside class="panneau-source" *ngFor="let src of ecrituresSource" [attr.aria-label]="'Écriture à régulariser ' + src.numero + ' (lecture seule)'">
      <h2>Écriture à extourner</h2>
      <p class="muted">
        N° {{ src.numero }} — {{ src.date }} — journal {{ src.journal?.code }} — {{ src.libelle }}
      </p>
      <table>
        <caption class="sr-only">Lignes de l'écriture {{ src.numero }} (lecture seule)</caption>
        <tr><th scope="col">Compte</th><th scope="col">Auxiliaire</th><th scope="col">Libellé</th><th scope="col" class="num col-montant">Débit</th><th scope="col" class="num col-montant">Crédit</th></tr>
        <tr *ngFor="let l of src.lignes">
          <td>{{ l.compte?.code }} — {{ l.compte?.libelle }}</td>
          <td>{{ l.auxiliaire || '—' }}</td>
          <td>{{ l.libelle }}</td>
          <td class="num col-montant">{{ l.debit > 0 ? (l.debit | number: '1.2-2') : '' }}</td>
          <td class="num col-montant">{{ l.credit > 0 ? (l.credit | number: '1.2-2') : '' }}</td>
        </tr>
      </table>
    </aside>
    <p class="muted panneau-source">Saisissez à gauche l'OD de régularisation : extournez le(s) compte(s) d'attente
      (486 CCA / 487 PCA / 4181…) et imputer la charge (classe 6) ou le produit (classe 7) de l'autre côté — une seule OD peut extourner plusieurs écritures.</p>
    </div>
    </div>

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
    /* Répartition de la ligne d'en-tête ajustée : journal et date compacts, libellé large (même ligne). */
    .grid3 { grid-template-columns: minmax(240px, 1fr) minmax(200px, 0.8fr) 3fr; }
    /* Colonnes Débit/Crédit assez larges pour afficher jusqu'à « 10 000 » (6 caractères)
       sans troncature : 80px min en monospace, aligné à droite, spinners de l'input number masqués. */
    .col-montant { min-width: 80px; }
    .col-montant input.montant, td.col-montant { font-family: Consolas, monospace; text-align: right; }
    .col-montant input.montant::-webkit-outer-spin-button,
    .col-montant input.montant::-webkit-inner-spin-button { -webkit-appearance: none; margin: 0; }
    .col-montant input.montant { -moz-appearance: textfield; appearance: textfield; }
    .layout { display: grid; grid-template-columns: 1fr; gap: 16px; align-items: start; width: 100%; }
    @media (min-width: 900px) {
      /* Colonne de droite avec largeur minimale garantie (430px) pour contenir les tableaux
         des écritures à extourner sans déborder sur le formulaire. */
      .layout.avec-source { grid-template-columns: minmax(0, 3fr) minmax(430px, 2fr); }
    }
    .col-source { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
    .panneau-source { background: var(--ice-hover, #f6f8fa); border: 1px solid var(--ice-border, #d0d7de); border-radius: 8px; padding: 12px; overflow-x: auto; min-width: 0; }
    .panneau-source h2 { margin: 0 0 6px; font-size: 16px; }
    .panneau-source table { width: 100%; border-collapse: collapse; font-size: 12px; margin: 6px 0; }
    .panneau-source th, .panneau-source td { border: 1px solid var(--ice-border, #d0d7de); padding: 4px 6px; text-align: left; }
    /* En lecture seule, mêmes 80px que la saisie. */
    .panneau-source .col-montant { min-width: 80px; }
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
  /** Écriture(s) sélectionnée(s) sur l'écran Écritures (query param « source », id séparés par
   *  des virgules) : affichées en lecture seule à droite du formulaire pour guider la saisie de
   *  l'OD de régularisation. Le formulaire lui-même reste vierge (« nouvelle écriture en blanc »). */
  ecrituresSource: any[] = [];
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
    // (« source » exclu : ce n'est pas un filtre de liste, juste le contexte de régularisation)
    this.route.queryParamMap.subscribe((qp) => {
      const p: Record<string, any> = {};
      qp.keys.forEach((k) => { if (k !== "source") p[k] = qp.get(k); });
      this.retourParams = p;
    });
    this.api.exercices().subscribe((r: any) => {
      // exercice transmis par l'écran de départ (redirection États/Balance) prioritaire sur le défaut
      const exParam = Number(this.route.snapshot.queryParamMap.get("exerciceId") ?? 0);
      this.exerciceId = exParam || (r.exercices[0]?.id ?? 0);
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
      // Nouvelle écriture « en blanc » : si des écritures sources sont passées (sélection en amont,
      // id séparés par des virgules), on les charge uniquement pour les afficher en lecture seule
      // à droite — le formulaire reste vierge. Une OD multi-lignes peut extourner plusieurs écritures.
      this.ajouterLigne();
      this.ajouterLigne();
      const sourceBrut = this.route.snapshot.queryParamMap.get("source") ?? "";
      const sourceIds = sourceBrut.split(",").map((s) => Number(s.trim())).filter((n) => Number.isFinite(n) && n > 0);
      if (sourceIds.length > 0) {
        forkJoin(sourceIds.map((id) => this.api.getEcriture(id))).subscribe({
          next: (rs: any[]) => {
            this.ecrituresSource = rs.map((r) => r.ecriture);
            // OD « en lien » avec la (les) écriture(s) sélectionnée(s) : pré-remplit les lignes avec
            // l'inverse de la vision consolidée (écriture source équilibrée → son inverse aussi, le
            // bouton « Enregistrer (brouillard) » est opérant immédiatement). L'utilisateur ajuste
            // ensuite les comptes de charge/produit et le libellé.
            const consolide = this.consolideSource();
            const lignesVides = this.lignes.length > 0 && this.lignes.every((l) => !l.compteCode && !l.debit && !l.credit);
            if (consolide.length > 0 && (lignesVides || this.lignes.length === 0)) {
              this.lignes = consolide.map((c) => ({
                compteCode: c.compteCode,
                auxiliaire: c.auxiliaire ?? "",
                libelle: this.libelleCompte(c.compteCode),
                debit: c.credit, // sens inversé : ce qui était au crédit passe au débit
                credit: c.debit,
              }));
              if (!this.libelle.trim()) {
                this.libelle = "Régularisation OD — " + this.ecrituresSource.map((s) => s.numero).join(", ");
              }
            }
          },
          error: () => (this.ecrituresSource = []),
        });
      }
    }
  }

  ajouterLigne(): void {
    this.lignes.push({ compteCode: "", auxiliaire: "", libelle: "", debit: 0, credit: 0 });
  }

  /** Vision consolidée par compte (et auxiliaire) des écritures sources : sommes débit/crédit.
   *  Affichée quand plusieurs écritures sont sélectionnées — l'OD d'extourne se saisit par
   *  compte mouvementé (ex. 486 au total), pas par écriture d'origine. */
  consolideSource(): any[] {
    const map = new Map<string, any>();
    for (const src of this.ecrituresSource) {
      for (const l of src.lignes ?? []) {
        const cle = `${l.compte?.code ?? ""}|${l.auxiliaire ?? ""}`;
        const cur = map.get(cle) ?? { compteCode: l.compte?.code ?? "", auxiliaire: l.auxiliaire ?? "", debit: 0, credit: 0 };
        cur.debit += Number(l.debit || 0);
        cur.credit += Number(l.credit || 0);
        map.set(cle, cur);
      }
    }
    return [...map.values()].sort((a, b) => String(a.compteCode).localeCompare(String(b.compteCode)));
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

  /** Champs obligatoires manquants/invalides — si non vide, submit() ouvre la pop-up au lieu d'appeler l'API. */
  erreursValidation: string[] = [];

  /** Validation des champs obligatoires avant appel API : retourne la liste des problèmes. */
  validerChampsObligatoires(): string[] {
    const errs: string[] = [];
    if (!this.libelle.trim()) errs.push("Libellé de l'écriture");
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(this.date.trim())) errs.push("Date au format JJ/MM/AAAA (ex. 12/12/2026)");
    if (!this.journalCode) errs.push("Journal");
    if (this.lignes.length === 0) errs.push("Au moins une ligne d'écriture");
    this.lignes.forEach((l, i) => {
      if (!l.compteCode) errs.push(`Ligne ${i + 1} : compte non choisi`);
      if (!l.libelle.trim()) errs.push(`Ligne ${i + 1} : libellé de ligne vide`);
    });
    const d = this.totalDebit(), c = this.totalCredit();
    if (this.lignes.length > 0 && (d === 0 && c === 0)) errs.push("Montants : au moins un débit ou crédit > 0");
    if (Math.abs(d - c) >= 0.005) errs.push(`Équilibrage : total débit ${d.toFixed(2)} ≠ total crédit ${c.toFixed(2)}`);
    return errs;
  }

  submit(): void {
    this.error = "";
    this.erreursValidation = this.validerChampsObligatoires();
    if (this.erreursValidation.length > 0) return; // pop-up affichée, aucun appel API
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
      next: () => {
        // En création, si l'écriture saisie est datée hors de l'année actuellement filtrée,
        // on lève le filtre « annee » au retour : sinon l'écriture créée resterait invisible (HIS-07).
        const params = { ...this.retourParams };
        const anneeSaisie = Number((this.date ?? "").split("/")[2]);
        if (!this.ecritureId && params["annee"] && anneeSaisie && Number(params["annee"]) !== anneeSaisie) {
          delete params["annee"];
        }
        this.router.navigate(["/ecritures"], { queryParams: params });
      },
      error: (e) => (this.error = e.error?.message ?? "Erreur"),
    });
  }
}
