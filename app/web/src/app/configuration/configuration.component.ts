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

    <section aria-labelledby="t-societe">
      <h2 id="t-societe">Paramètres société (CFG-07/08)</h2>
      <p class="muted">Dénomination, SIREN, forme juridique, régimes et type de société pilotent les états, les formulaires EDI proposés et les contrôles (CFG-09). Modification réservée au rôle CLOTURE, tracée dans la piste d'audit.</p>
      <form (ngSubmit)="enregistrerSociete()" *ngIf="societeForm">
        <fieldset>
          <legend>Identité et régimes</legend>
          <label for="s-denomination">Dénomination</label>
          <input id="s-denomination" name="denomination" [(ngModel)]="societeForm.denomination" required />
          <label for="s-siren">SIREN (9 chiffres)</label>
          <input id="s-siren" name="siren" [(ngModel)]="societeForm.siren" required pattern="[0-9]{9}" inputmode="numeric" />
          <label for="s-forme">Forme juridique</label>
          <input id="s-forme" name="formeJuridique" [(ngModel)]="societeForm.formeJuridique" />
          <label for="s-type">Type de société (CFG-08)</label>
          <select id="s-type" name="typeSociete" [(ngModel)]="societeForm.typeSociete">
            <option value="NUMERIQUE">Société numérique (commerciale / prestations de services)</option>
            <option value="SCI">SCI (société civile immobilière)</option>
          </select>
          <label for="s-fiscal">Régime fiscal</label>
          <select id="s-fiscal" name="regimeFiscal" [(ngModel)]="societeForm.regimeFiscal">
            <option value="IS">IS — impôt sur les sociétés</option>
            <option value="IR">IR — impôt sur le revenu (transparence)</option>
          </select>
          <label for="s-tva">Régime de TVA</label>
          <select id="s-tva" name="regimeTva" [(ngModel)]="societeForm.regimeTva">
            <option value="REEL_NORMAL">Réel normal (CA3 mensuelle/trimestrielle)</option>
            <option value="REEL_SIMPLIFIE">Réel simplifié (CA12 annuelle)</option>
            <option value="FRANCHISE">Franchise en base (art. 293 B CGI)</option>
            <option value="NON_ASSUJETTI">Non assujetti</option>
          </select>
        </fieldset>
        <fieldset>
          <legend>Paramètres comptables</legend>
          <label for="s-ouverture">Date d'ouverture de l'exercice en cours (JJ/MM/AAAA)</label>
          <input id="s-ouverture" name="dateOuvertureExercice" [(ngModel)]="societeForm.dateOuvertureExercice" required pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}" />
          <label for="s-seuil">Seuil d'immobilisation (€)</label>
          <input id="s-seuil" name="seuilImmobilisation" type="number" step="0.01" min="0" [(ngModel)]="societeForm.seuilImmobilisation" required />
          <label for="s-conservation">Durée de conservation des données (ans, BAN-09)</label>
          <input id="s-conservation" name="dureeConservationAn" type="number" min="1" step="1" [(ngModel)]="societeForm.dureeConservationAn" required />
          <label for="s-guide">Guide de comptabilité interne (markdown)</label>
          <textarea id="s-guide" name="guideInterne" rows="4" [(ngModel)]="societeForm.guideInterne"></textarea>
        </fieldset>
        <button type="submit" class="btn-primary">Enregistrer les paramètres société</button>
      </form>

      <h3>Normes comptables françaises applicables (CFG-09)</h3>
      <ul>
        <li *ngFor="let n of normesApplicables()">{{ n }}</li>
      </ul>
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
  societeForm: any = null;

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.clesStatut().subscribe({
      next: (r: any) => {
        this.servicesStatut = Object.entries(r.services ?? {}).map(([nom, present]) => ({ nom, present: !!present }));
        this.avertissement = r.avertissement;
      },
    });
    this.api.conservation().subscribe({ next: (r: any) => (this.conservation = r) });
    this.api.societe().subscribe({
      next: (r: any) => (this.societeForm = { ...(r.societe ?? {}) }),
      error: (e) => (this.statut = `Erreur chargement société : ${e.error?.message ?? e.message}`),
    });
  }

  /** CFG-09 : normes comptables françaises applicables selon le type de société et les régimes choisis. */
  normesApplicables(): string[] {
    const s = this.societeForm ?? {};
    const normes = [
      "PCG — règlement ANC n° 2014-03 modifié (comptes, écritures, états)",
      "Piste d'audit et export FEC (art. L.47 A LPF ; NF Z 42-020 / NF 20-306)",
      "Conservation des pièces 10 ans (art. L.123-22 C. com.)",
      "Facturation électronique (art. 289 CGI, réforme 2026-2027)",
    ];
    if (s.typeSociete === "SCI") {
      normes.push(
        s.regimeFiscal === "IS"
          ? "SCI à l'IS : liasse fiscale 2072 (+ 2050-SD)"
          : "SCI à l'IR (transparence) : déclaration 2044 des revenus fonciers",
        "TVA selon le type de location : nue non assujettie, meublée assujettie (CA3/CA12)",
        "Comptes spécifiques SCI : 26/27 (titres), 61/70 (loyers), inventaire des biens détenus"
      );
    } else {
      normes.push(
        s.regimeFiscal === "IS"
          ? "Société numérique à l'IS : liasse 2050-2059 (réel normal) ou 2033 (simplifié), déclaration 2065"
          : "Société numérique à l'IR : déclaration 2035 / 2042",
        "Compte de résultat par nature (classes 6/7) avec soldes intermédiaires de gestion"
      );
    }
    normes.push(
      s.regimeTva === "FRANCHISE"
        ? "TVA : franchise en base — mention art. 293 B CGI, CA3/CA12"
        : s.regimeTva === "NON_ASSUJETTI"
          ? "TVA : non assujetti — aucune déclaration CA3/CA12"
          : "TVA : régime réel (CA3 mensuelle/trimestrielle ou CA12 annuelle selon le régime)"
    );
    return normes;
  }

  enregistrerSociete(): void {
    if (!this.societeForm) return;
    this.api.updateSociete(this.societeForm).subscribe({
      next: (r: any) => { this.societeForm = { ...r.societe }; this.statut = "Paramètres société enregistrés (modification tracée dans l'audit)"; },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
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
