import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from "@angular/router";
import { ThemeService, SAISONS, Saison } from "./theme.service";
import { ApiService } from "./api.service";

@Component({
  selector: "app-root",
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive],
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
        <a routerLink="/configuration" routerLinkActive="active">Configuration</a>
        <a routerLink="/accessibilite" routerLinkActive="active">Accessibilité</a>
      </nav>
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
    </header>
    <main id="contenu" tabindex="-1">
      <router-outlet />
    </main>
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
  `]
})
export class AppComponent implements OnInit {
  saisons = SAISONS;
  choix: Saison | "auto" = "auto";
  saisonActuelle: string = "";

  constructor(private theme: ThemeService, public api: ApiService, private router: Router) {}

  get connecte(): boolean {
    return this.api.isLoggedIn;
  }

  /** Déconnexion manuelle : purge le token puis retour à l'écran de connexion (reconnexion). */
  seDeconnecter(): void {
    this.api.logout();
    this.router.navigate(["/login"], { queryParams: { deconnecte: "1" } });
  }

  ngOnInit(): void {
    this.choix = this.theme.themeChoisi();
    this.saisonActuelle = this.theme.appliquer(this.choix) ;
  }

  changer(ev: Event): void {
    const v = (ev.target as HTMLSelectElement).value as Saison | "auto";
    this.choix = v;
    this.saisonActuelle = this.theme.definir(v);
  }
}
