import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { ApiService } from "../api.service";

/** Maquette 11 — Configuration : clés API (CFG-01…06), statut clé IA (DOC-07), conservation (BAN-09), 2FA TOTP, paramètres société. */
@Component({
  selector: "app-configuration",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <header class="topbar"><h1>Configuration</h1></header>

    <section aria-labelledby="t-cles">
      <h2 id="t-cles">Clés API des services externes (CFG-01…06)</h2>
      <p class="muted">Saisie masquée, chiffrement au repos AES-256-GCM, jamais renvoyées ni journalisées. Aucune clé n'est codée en dur dans l'application.</p>
      <form (ngSubmit)="enregistrerCle()">
        <label for="service">Service</label>
        <select id="service" name="service" [(ngModel)]="cle.service">
          <option value="IA">IA — assistant de saisie (obligatoire, CFG-02)</option>
          <option value="BANQUE">Agrégation bancaire (open banking, CFG-05)</option>
          <option value="FACTURATION">Facturation électronique (CFG-03)</option>
          <option value="EDI">Administration fiscale — télétransmission (CFG-04)</option>
        </select>
        <label for="valeur">Valeur de la clé</label>
        <input id="valeur" name="valeur" type="password" [(ngModel)]="cle.valeur" autocomplete="new-password" required />
        <button type="submit" class="btn-primary">Enregistrer (chiffrée)</button>
      </form>
      <h3>Statut des clés (DOC-07)</h3>
      <ul>
        <li *ngFor="let s of servicesStatut">
          <span class="badge" [class.ok]="s.present" [class.ko]="!s.present">{{ s.nom }} : {{ s.present ? "configurée" : "manquante" }}</span>
        </li>
      </ul>
      <p class="muted" *ngIf="avertissement" role="alert">{{ avertissement }}</p>
    </section>

    <section aria-labelledby="t-2fa">
      <h2 id="t-2fa">Authentification forte — 2FA TOTP</h2>
      <button class="btn-small" (click)="init2fa()">Générer un secret TOTP</button>
      <div *ngIf="totpSecret">
        <p>Scannez l'URL otpauth dans votre application d'authentification :</p>
        <p><code>{{ totpOtpauth }}</code></p>
        <label for="code2fa">Code à 6 chiffres</label>
        <input id="code2fa" name="code2fa" [(ngModel)]="code2fa" placeholder="123456" />
        <button class="btn-small" (click)="activer2fa()">Activer la 2FA</button>
        <button class="btn-small danger" (click)="desactiver2fa()">Désactiver la 2FA</button>
      </div>
    </section>

    <section aria-labelledby="t-mdp">
      <h2 id="t-mdp">Mon mot de passe</h2>
      <p class="muted">Compte créé avec un mot de passe temporaire : définissez le vôtre ici (12 caractères minimum).</p>
      <form (ngSubmit)="changerMdp()">
        <label for="mdp-ancien">Mot de passe actuel</label>
        <input id="mdp-ancien" name="mdp-ancien" type="password" [(ngModel)]="mdp.ancien" autocomplete="current-password" required />
        <label for="mdp-nouveau">Nouveau mot de passe</label>
        <input id="mdp-nouveau" name="mdp-nouveau" type="password" [(ngModel)]="mdp.nouveau" autocomplete="new-password" required minlength="12" />
        <label for="mdp-confirm">Confirmer le nouveau mot de passe</label>
        <input id="mdp-confirm" name="mdp-confirm" type="password" [(ngModel)]="mdp.confirm" autocomplete="new-password" required />
        <button type="submit" class="btn-primary">Changer mon mot de passe</button>
      </form>
    </section>

    <section aria-labelledby="t-conservation">
      <h2 id="t-conservation">Conservation des données (BAN-09)</h2>
      <p *ngIf="conservation">Durée de conservation : {{ conservation.dureeConservationAnnees }} ans — conforme : {{ conservation.conforme ? "oui" : "non" }}.</p>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `
})
export class ConfigurationComponent implements OnInit {
  cle = { service: "IA", valeur: "" };
  servicesStatut: { nom: string; present: boolean }[] = [];
  avertissement: string | null = null;
  conservation: any = null;
  totpSecret = "";
  totpOtpauth = "";
  code2fa = "";
  mdp = { ancien: "", nouveau: "", confirm: "" };
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.clesStatut().subscribe({
      next: (r: any) => {
        this.servicesStatut = Object.entries(r.services ?? {}).map(([nom, present]) => ({ nom, present: !!present }));
        this.avertissement = r.avertissement;
      },
    });
    this.api.conservation().subscribe({ next: (r: any) => (this.conservation = r) });
  }

  changerMdp(): void {
    if (this.mdp.nouveau !== this.mdp.confirm) {
      this.statut = "Les deux nouveaux mots de passe ne correspondent pas";
      return;
    }
    this.api.changerMotDePasse(this.mdp.ancien, this.mdp.nouveau).subscribe({
      next: () => { this.statut = "Mot de passe changé"; this.mdp = { ancien: "", nouveau: "", confirm: "" }; },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  enregistrerCle(): void {
    this.api.setCle(this.cle.service, this.cle.valeur).subscribe({
      next: () => { this.statut = `Clé ${this.cle.service} enregistrée (chiffrée au repos)`; this.cle.valeur = ""; this.ngOnInit(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  init2fa(): void {
    this.api.totpInit().subscribe({
      next: (r: any) => { this.totpSecret = r.secret; this.totpOtpauth = r.otpauth; this.statut = "Secret généré — à saisir dans l'app d'authentification"; },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  activer2fa(): void {
    this.api.totpActiver(this.totpSecret, this.code2fa).subscribe({
      next: () => { this.statut = "2FA activée — le code sera exigé à la connexion"; this.totpSecret = ""; },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  desactiver2fa(): void {
    this.api.totpDesactiver(this.code2fa).subscribe({
      next: () => { this.statut = "2FA désactivée"; },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
}
