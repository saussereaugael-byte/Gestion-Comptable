import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { ActivatedRoute, NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from "@angular/router";
import { filter } from "rxjs";
import { FormsModule } from "@angular/forms";
import { ThemeService, SAISONS, Saison } from "./theme.service";
import { ApiService } from "./api.service";

/** Écrans du plan du site / moteur de recherche (ACC-04). */
const ECRANS: { path: string; label: string }[] = [
  { path: "/tableau-de-bord", label: "Tableau de bord" },
  { path: "/ecritures", label: "Écritures" },
  { path: "/ecritures/nouvelle", label: "Nouvelle écriture" },
  { path: "/balance", label: "Balance générale" },
  { path: "/affectation", label: "Affectation bancaire" },
  { path: "/od", label: "Opérations diverses" },
  { path: "/etats", label: "États financiers" },
  { path: "/banque", label: "Banque" },
  { path: "/factures", label: "Factures clients" },
  { path: "/fe", label: "Facturation électronique" },
  { path: "/tva", label: "TVA" },
  { path: "/edi", label: "EDI fiscal" },
  { path: "/comparaison", label: "Comparaison d'exercices" },
  { path: "/export-cr", label: "Export compte de résultats" },
  { path: "/organisation", label: "Organisation" },
  { path: "/configuration", label: "Configuration" },
  { path: "/accessibilite", label: "Déclaration d'accessibilité" },
];

@Component({
  selector: "app-root",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterOutlet, RouterLink, RouterLinkActive],
  template: `
    <a class="skip-link" href="#contenu">Aller au contenu principal</a>
    <header class="appbar">
      <nav aria-label="Navigation principale" class="appbar-nav">
        <a routerLink="/tableau-de-bord" routerLinkActive="active">Tableau de bord</a>
        <a routerLink="/ecritures" routerLinkActive="active">Écritures</a>
        <a routerLink="/affectation" routerLinkActive="active">Affectation</a>
        <a routerLink="/od" routerLinkActive="active">OD</a>
        <a routerLink="/etats" routerLinkActive="active">États</a>
        <a routerLink="/banque" routerLinkActive="active">Banque</a>
        <a routerLink="/factures" routerLinkActive="active">Factures</a>
        <a routerLink="/fe" routerLinkActive="active">FE</a>
        <a routerLink="/tva" routerLinkActive="active">TVA</a>
        <a routerLink="/edi" routerLinkActive="active">EDI</a>
        <a routerLink="/organisation" routerLinkActive="active">Organisation</a>
        <a routerLink="/configuration" routerLinkActive="active">Configuration</a>
        <a routerLink="/accessibilite" routerLinkActive="active">Accessibilité</a>
      </nav>
      <!-- AUT-02 : cloche de notification des demandes d'habilitation (rôle ADMINISTRATEUR) -->
      <div class="cloche" *ngIf="connecte && moi?.role === 'ADMINISTRATEUR'">
        <button type="button" class="btn-cloche" (click)="basculerDemandes()" aria-label="Demandes d'habilitation en attente" [attr.aria-expanded]="demandesOuvertes">
          🔔 <span class="badge warn" *ngIf="demandesEnAttente > 0">{{ demandesEnAttente }}</span>
        </button>
        <div class="demandes" *ngIf="demandesOuvertes">
          <p *ngIf="!demandes.length" class="muted">Aucune demande en attente.</p>
          <div *ngFor="let d of demandes" class="demande">
            <span>{{ d.email }} — {{ d.createdAt | date: 'dd/MM/yyyy' }}</span>
            <button type="button" class="btn-small" (click)="decider(d.id, 'VALIDER')">Valider</button>
            <button type="button" class="btn-small danger" (click)="decider(d.id, 'REFUSER')">Refuser</button>
          </div>
        </div>
      </div>
      <div class="compte" *ngIf="connecte">
        <span class="email">{{ api.emailUtilisateur }}</span>
        <button type="button" class="btn-deconnexion" (click)="seDeconnecter()">Se déconnecter</button>
      </div>
      <div class="theme-switch">
        <label for="theme-select" class="sr-only">Choisir le visuel (saisonnier)</label>
        <select id="theme-select" [value]="choix" (change)="changer($event)" aria-label="Visuel saisonnier">
          <option value="auto">Auto (saison du jour) — {{ saisonActuelle }}</option>
          <option *ngFor="let s of saisons" [value]="s.nom">{{ s.label }}</option>
        </select>
      </div>
      <div class="recherche-ecran">
        <label for="recherche" class="sr-only">Rechercher un écran</label>
        <input id="recherche" type="search" [(ngModel)]="recherche" (ngModelChange)="filtrerEcrans()"
               (keydown.enter)="allerAuPremier()" placeholder="Rechercher un écran…"
               aria-label="Rechercher un écran de l'application (Entrée pour ouvrir le premier résultat)" autocomplete="off" />
        <ul class="resultats-recherche" *ngIf="recherche.trim() && resultatsRecherche.length">
          <li *ngFor="let e of resultatsRecherche">
            <a [routerLink]="e.path" (click)="recherche = ''; resultatsRecherche = []">{{ e.label }}</a>
          </li>
        </ul>
        <p class="sr-only" role="status" aria-live="polite" *ngIf="recherche.trim() && !resultatsRecherche.length">Aucun écran ne correspond à « {{ recherche }} »</p>
      </div>
    </header>
    <nav aria-label="Fil d'Ariane" class="fil-ariane" *ngIf="pageActuelle">
      <ol>
        <li><a routerLink="/tableau-de-bord">Accueil</a></li>
        <li aria-current="page">{{ pageActuelle }}</li>
      </ol>
    </nav>
    <main id="contenu" tabindex="-1">
      <router-outlet />
    </main>
    <footer class="pied">
      <h2 class="sr-only">Plan du site</h2>
      <nav aria-label="Plan du site">
        <ul class="plan-site">
          <li *ngFor="let e of ecrans"><a [routerLink]="e.path">{{ e.label }}</a></li>
        </ul>
      </nav>
    </footer>
  `,
  styles: [`
    .skip-link { position: absolute; left: -9999px; top: 0; background: var(--ice-ink); color: #fff; padding: 10px 16px; z-index: 100; border-radius: 0 0 8px 0; }
    .skip-link:focus { left: 0; }
    .appbar { position: sticky; top: 0; z-index: 50; display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap; padding: 8px 20px; background: var(--ice-surface); border-bottom: 1px solid var(--ice-line); }
    .appbar-nav { display: flex; gap: 12px; flex-wrap: wrap; }
    .appbar-nav a { color: var(--ice-accent-ink); text-decoration: none; font-size: 13px; font-weight: 600; padding: 4px 6px; border-radius: 6px; }
    .appbar-nav a.active { background: var(--ice-note-bg); text-decoration: underline; }
    .appbar-nav a:focus-visible, .theme-switch select:focus-visible { outline: 3px solid var(--ice-accent); outline-offset: 2px; }
    .theme-switch select { padding: 6px 10px; font-size: 12px; font-weight: 600; border: 1px solid var(--ice-line); border-radius: 999px; background: var(--ice-surface); color: var(--ice-ink); cursor: pointer; }
    .compte { display: flex; align-items: center; gap: 8px; }
    .compte .email { font-size: 12px; font-weight: 600; color: var(--ice-muted); }
    .btn-deconnexion { padding: 6px 12px; font-size: 12px; font-weight: 600; border: 1px solid var(--ice-line); border-radius: 999px; background: var(--ice-surface); color: var(--ice-danger); cursor: pointer; }
    .btn-deconnexion:hover { border-color: var(--ice-danger); }
    .btn-deconnexion:focus-visible { outline: 3px solid var(--ice-accent); outline-offset: 2px; }
    main { padding: 0 20px 40px; max-width: 1200px; }
    .fil-ariane { padding: 6px 20px; font-size: 12px; color: var(--ice-muted); }
    .fil-ariane ol { list-style: none; display: flex; gap: 8px; margin: 0; padding: 0; }
    .fil-ariane li + li::before { content: "›"; margin-right: 8px; color: var(--ice-muted); }
    .fil-ariane a { color: var(--ice-accent-ink); }
    .recherche-ecran { position: relative; }
    .recherche-ecran input { padding: 6px 10px; font-size: 12px; border: 1px solid var(--ice-line); border-radius: 999px; background: var(--ice-surface); color: var(--ice-ink); }
    .recherche-ecran input:focus-visible { outline: 3px solid var(--ice-accent); outline-offset: 2px; }
    .resultats-recherche { position: absolute; right: 0; top: 110%; list-style: none; margin: 4px 0 0; padding: 6px; background: var(--ice-surface); border: 1px solid var(--ice-line); border-radius: 8px; min-width: 220px; z-index: 60; box-shadow: 0 6px 18px rgba(0,0,0,.15); }
    .resultats-recherche a { display: block; padding: 6px 8px; border-radius: 6px; color: var(--ice-accent-ink); text-decoration: none; font-size: 13px; }
    .resultats-recherche a:hover, .resultats-recherche a:focus-visible { background: var(--ice-note-bg); }
    .pied { border-top: 1px solid var(--ice-line); padding: 14px 20px 24px; }
    .plan-site { list-style: none; display: flex; flex-wrap: wrap; gap: 6px 18px; margin: 0; padding: 0; }
    .plan-site a { color: var(--ice-accent-ink); font-size: 12.5px; }
  `]
})
export class AppComponent implements OnInit {
  saisons = SAISONS;
  choix: Saison | "auto" = "auto";
  saisonActuelle: string = "";
  ecrans = ECRANS;
  recherche = "";
  resultatsRecherche: { path: string; label: string }[] = [];
  /** Libellé de l'écran courant pour le fil d'Ariane (titre de la route, sans le suffixe commun). */
  pageActuelle = "";
  /** AUT-02 : cloche admin — demandes d'habilitation en attente. */
  moi: any = null;
  demandesOuvertes = false;
  demandesEnAttente = 0;
  demandes: any[] = [];

  constructor(private theme: ThemeService, public api: ApiService, private router: Router, private route: ActivatedRoute) {}

  get connecte(): boolean {
    return this.api.isLoggedIn;
  }

  /** AUT-02/03 : cloche — liste les demandes EN_ATTENTE et applique la décision de l'administrateur. */
  rafraichirDemandes(): void {
    if (this.moi?.role !== "ADMINISTRATEUR") return;
    this.api.demandesAdmin().subscribe({
      next: (r: any) => {
        this.demandes = r.demandes ?? [];
        this.demandesEnAttente = r.enAttente ?? this.demandes.length;
      },
      error: () => undefined,
    });
  }

  basculerDemandes(): void {
    this.demandesOuvertes = !this.demandesOuvertes;
    if (this.demandesOuvertes) this.rafraichirDemandes();
  }

  decider(id: number, decision: "VALIDER" | "REFUSER"): void {
    this.api.decisionDemande(id, decision).subscribe({
      next: () => this.rafraichirDemandes(),
      error: () => undefined,
    });
  }

  /** Déconnexion manuelle : purge le token puis retour à l'écran de connexion (reconnexion). */
  seDeconnecter(): void {
    this.api.logout();
    this.router.navigate(["/login"], { queryParams: { deconnecte: "1" } });
  }

  ngOnInit(): void {
    this.choix = this.theme.themeChoisi();
    this.saisonActuelle = this.theme.appliquer(this.choix) ;
    // AUT-02 : rôle de l'utilisateur connecté (affichage de la cloche administrateur).
    // La session est restaurée au bootstrap (APP_INITIALIZER → restaurerSession, cookie HttpOnly).
    if (this.connecte) {
      this.api.moi().subscribe({ next: (r: any) => { this.moi = r.user; this.rafraichirDemandes(); }, error: () => undefined });
    }
    // Fil d'Ariane : titre de la route active la plus profonde (ACC-04)
    const majFil = () => {
      let r: ActivatedRoute | null = this.route.root;
      let titre = "";
      while (r) {
        if (r.firstChild) r = r.firstChild;
        else {
          const t = r.snapshot.title ?? r.snapshot.data?.["title"];
          if (t) titre = String(t);
          r = null;
        }
      }
      this.pageActuelle = titre.replace(/ — Gestion comptable TPE\/PME$/, "");
    };
    majFil();
    this.router.events.pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd)).subscribe(majFil);
  }

  /** Moteur de recherche d'écran (ACC-04) : filtre les écrans du plan du site. */
  filtrerEcrans(): void {
    const q = this.recherche.trim().toLowerCase();
    this.resultatsRecherche = q
      ? ECRANS.filter((e) => e.label.toLowerCase().includes(q)).slice(0, 8)
      : [];
  }

  /** Entrée dans la recherche : ouvre le premier écran correspondant. */
  allerAuPremier(): void {
    if (this.resultatsRecherche.length) {
      this.router.navigate([this.resultatsRecherche[0].path]);
      this.recherche = "";
      this.resultatsRecherche = [];
    }
  }

  changer(ev: Event): void {
    const v = (ev.target as HTMLSelectElement).value as Saison | "auto";
    this.choix = v;
    this.saisonActuelle = this.theme.definir(v);
  }
}
