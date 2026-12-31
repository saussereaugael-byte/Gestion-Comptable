import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

/** Maquette 18 — Connexion bancaire « intégrateur universel » (BAN-19…22, STD §9.6 lots 2–3) :
 *  catalogue des établissements PSD2 fourni par l'intégrateur, consentement SCA standardisé
 *  (aucun identifiant bancaire saisi dans l'application), comptes connectés et synchronisation.
 *  L'URL de l'API et la clé API de l'intégrateur se configurent dans l'écran Configuration
 *  (CFG-05, service BANQUE_INTEGRATEUR) — aucune valeur codée en dur. Les connecteurs natifs
 *  Qonto/Shine et le mode dégradé CSV/OFX/QIF restent sur l'écran /banque (BAN-20/21). */
@Component({
  selector: "app-integrateur",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar"><h1>Connexion bancaire — intégrateur universel</h1></header>
    <p class="muted">N'importe quel établissement · catalogue PSD2 · consentement SCA standardisé (BAN-19…22).
      <a routerLink="/banque">← Retour à l'écran Banque (connecteurs natifs, mode dégradé, rapprochement)</a></p>

    <section aria-labelledby="t-mode">
      <h2 id="t-mode">1 · Choisir le mode de connexion</h2>
      <ul>
        <li><strong>Intégrateur universel</strong> (cet écran) — catalogue des banques PSD2 françaises et européennes, consentement SCA chez l'intégrateur. <strong>Recommandé</strong> (BAN-19).</li>
        <li><a routerLink="/banque">Connecteur natif</a> — Qonto (clé API) ou Shine (OAuth2 par redirection), conservés en complément et en repli (BAN-20).</li>
        <li><a routerLink="/banque">Mode dégradé</a> — export comptable annualisé CSV/OFX/QIF + repli par chargement IA, quel que soit l'établissement (BAN-21).</li>
      </ul>
      <p class="muted">L'URL de l'API de l'intégrateur et la clé API se configurent dans <a routerLink="/configuration">Configuration (CFG-05)</a>, chiffrées au repos — aucune valeur codée en dur.</p>
    </section>

    <section aria-labelledby="t-catalogue">
      <h2 id="t-catalogue">2 · Catalogue des banques supportées par l'intégrateur</h2>
      <p *ngIf="integrateurNonConfigure" role="alert" class="error">
        Intégrateur non configuré — renseignez l'URL de l'API et la clé API dans
        <a routerLink="/configuration">l'écran Configuration (CFG-05)</a>, puis rechargez ce catalogue.
      </p>
      <p *ngIf="catalogueErreur && !integrateurNonConfigure" role="alert" class="error">{{ catalogueErreur }}</p>
      <ng-container *ngIf="!integrateurNonConfigure">
        <label for="recherche-banque">Rechercher un établissement</label>
        <input id="recherche-banque" name="recherche" type="search" [(ngModel)]="recherche" placeholder="Nom, code banque, pays…" autocomplete="off" />
        <p class="muted" *ngIf="chargementCatalogue">Chargement du catalogue chez l'intégrateur…</p>
        <table *ngIf="!chargementCatalogue && banquesFiltrees.length">
          <caption class="sr-only">Établissements supportés par l'intégrateur</caption>
          <tr><th scope="col">Établissement</th><th scope="col">Pays</th><th scope="col">Action</th></tr>
          <tr *ngFor="let b of banquesFiltrees">
            <td>{{ b.nom }}</td>
            <td>{{ b.pays ?? "—" }}</td>
            <td><button class="btn-small" (click)="connecter(b.id, b.nom)" [attr.aria-label]="'Connecter ' + b.nom + ' — consentement SCA chez la banque'">Connecter</button></td>
          </tr>
        </table>
        <p class="muted" *ngIf="!chargementCatalogue && !banquesFiltrees.length && !catalogueErreur">Aucun établissement ne correspond à la recherche.</p>
      </ng-container>
      <p class="muted">« Connecter » ouvre une <strong>session de consentement</strong> : redirection vers l'intégrateur puis vers la banque pour l'authentification forte (SCA) — <strong>aucun identifiant bancaire n'est saisi dans l'application</strong> (BAN-19/22).</p>
    </section>

    <section aria-labelledby="t-session">
      <h2 id="t-session">3 · Session de consentement en cours</h2>
      <p class="muted" *ngIf="!sessionsEnCours.length">Aucune session en cours. Après le consentement chez la banque, vous serez redirigé vers l'application via l'URL de retour — elle doit être <strong>HTTPS publique</strong> (tunnel HTTPS en déploiement local, DEP-02).</p>
      <table *ngIf="sessionsEnCours.length">
        <caption class="sr-only">Sessions de consentement en cours</caption>
        <tr><th scope="col">Établissement</th><th scope="col">Créée le</th><th scope="col">Statut</th></tr>
        <tr *ngFor="let c of sessionsEnCours">
          <td>{{ c.banque }}</td>
          <td>{{ c.createdAt | date: "dd/MM/yyyy HH:mm" }}</td>
          <td><span class="badge warn">EN ATTENTE — consentement SCA chez la banque</span></td>
        </tr>
      </table>
    </section>

    <section aria-labelledby="t-comptes">
      <h2 id="t-comptes">4 · Comptes connectés via l'intégrateur</h2>
      <label for="annee-integrateur">Année à synchroniser (BAN-18) — « Toutes les années » récupère tout l'historique disponible :</label>
      <select id="annee-integrateur" name="anneeIntegrateur" [(ngModel)]="anneeSelectionnee">
        <option [ngValue]="''">Toutes les années</option>
        <option *ngFor="let a of annees" [ngValue]="a">{{ a }}</option>
      </select>
      <p class="muted" *ngIf="!comptesIntegrateur.length">Aucun compte connecté via l'intégrateur pour l'instant — choisissez un établissement dans le catalogue ci-dessus.</p>
      <table *ngIf="comptesIntegrateur.length">
        <caption class="sr-only">Comptes connectés via l'intégrateur universel</caption>
        <tr><th scope="col">Établissement</th><th scope="col">Compte</th><th scope="col">Consentement SCA</th><th scope="col">Statut</th><th scope="col">Actions</th></tr>
        <tr *ngFor="let c of comptesIntegrateur">
          <td>{{ c.banque }}</td>
          <td>{{ masquerIban(c.compteIban) }}</td>
          <td>du {{ c.consentementDu }} → expire {{ c.consentementExpireLe }}</td>
          <td><span class="badge" [class.ok]="c.statut === 'ACTIF'" [class.warn]="c.statut !== 'ACTIF'">{{ c.statut }}</span></td>
          <td><button class="btn-small" (click)="synchroniser(c.id, c.banque)" [attr.aria-label]="'Synchroniser les écritures du compte ' + c.banque">Synchroniser</button></td>
        </tr>
      </table>
      <p class="muted">Renouvellement SCA tous les 90 jours (BAN-02) · anti-doublon à l'import (BAN-16) · filtre année (BAN-18) · virements internes détectés (BAN-07).</p>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `,
})
export class IntegrateurComponent implements OnInit {
  banques: any[] = [];
  recherche = "";
  chargementCatalogue = false;
  catalogueErreur: string | null = null;
  integrateurNonConfigure = false;
  connexions: any[] = [];
  annees: number[] = [];
  anneeSelectionnee: number | "" = "";
  statut = "";

  /** Recherche client-side sur le catalogue (nom, pays, identifiant). */
  get banquesFiltrees(): any[] {
    const q = this.recherche.trim().toLowerCase();
    if (!q) return this.banques;
    return this.banques.filter((b) => `${b.nom} ${b.pays ?? ""} ${b.id}`.toLowerCase().includes(q));
  }

  /** Connexions dont le consentement SCA est en cours (BAN-22). */
  get sessionsEnCours(): any[] {
    return this.connexions.filter((c) => c.statut === "EN_ATTENTE_CONSENTEMENT");
  }

  /** Comptes connectés via l'intégrateur : referenceExterne renseigné (RG10, lot 1). */
  get comptesIntegrateur(): any[] {
    return this.connexions.filter((c) => !!c.referenceExterne);
  }

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.chargerCatalogue();
    this.chargerConnexions();
    this.api.exercices().subscribe({ next: (r: any) => (this.annees = (r.exercices ?? []).map((e: any) => e.annee)) });
  }

  chargerCatalogue(): void {
    this.chargementCatalogue = true;
    this.catalogueErreur = null;
    this.integrateurNonConfigure = false;
    this.api.integrateurBanques().subscribe({
      next: (r: any) => {
        this.banques = r.banques ?? [];
        this.chargementCatalogue = false;
      },
      error: (e) => {
        this.chargementCatalogue = false;
        if (e?.error?.code === "INTEGRATEUR_NON_CONFIGURE") {
          this.integrateurNonConfigure = true;
        } else {
          this.catalogueErreur = `Erreur chargement du catalogue : ${e.error?.message ?? e.message}`;
        }
      },
    });
  }

  chargerConnexions(): void {
    this.api.banqueConnexions().subscribe({ next: (r: any) => (this.connexions = r.connexions ?? []) });
  }

  /** BAN-22 : ouvre une session de consentement chez l'intégrateur puis redirige le navigateur
   *  vers l'URL SCA renvoyée (pattern identique à la connexion OAuth Shine de l'écran /banque). */
  connecter(banqueId: string, nom: string): void {
    this.statut = `${nom} : ouverture de la session de consentement chez l'intégrateur…`;
    this.api.integrateurSession(banqueId).subscribe({
      next: (r: any) => {
        this.statut = `${nom} : session créée — redirection vers le consentement SCA…`;
        window.location.href = r.urlRedirection;
      },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }

  /** Lot 3 : synchronise les écritures d'un compte connecté via l'intégrateur
   *  (anti-doublon BAN-16, filtre année BAN-18, virements internes BAN-07). */
  synchroniser(connexionId: number, banque: string): void {
    const annee = this.anneeSelectionnee === "" ? undefined : this.anneeSelectionnee;
    this.statut = `${banque} : synchronisation via l'intégrateur${annee ? ` (année ${annee})` : ""}…`;
    this.api.integrateurSynchroniser(connexionId, annee).subscribe({
      next: (r: any) => {
        this.statut = `${banque} : ${r.importes ?? 0} importée(s), ${r.doublons ?? 0} doublon(s), ${r.dejaEnComptabilite ?? 0} déjà en comptabilité, ${r.virementsInternes ?? 0} virement(s) interne(s) rattaché(s)`;
        this.chargerConnexions();
      },
      error: (e) => (this.statut = `Erreur synchro : ${e.error?.message ?? e.message}`),
    });
  }

  /** IBAN masqué pour l'affichage (seuls le préfixe pays et les 4 derniers chiffres restent visibles). */
  masquerIban(iban: string): string {
    const brut = (iban ?? "").replace(/\s+/g, "");
    if (brut.length <= 8) return brut;
    return `${brut.slice(0, 4)} •••• ${brut.slice(-4)}`;
  }
}
