import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

/** Maquette 11 — Configuration (v1.11 dédoublonnée) : clés API (CFG-01…06), statut clé IA (DOC-07),
 *  conservation (BAN-09), 2FA TOTP, mot de passe, et paramètres de contrôle transverses (JUS-33, CFG-02).
 *  Infos société / normes / droits & rôles : voir la page Organisation. */
@Component({
  selector: "app-configuration",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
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

    <section aria-labelledby="t-integrateur">
      <h2 id="t-integrateur">Intégrateur bancaire universel (CFG-05, BAN-19)</h2>
      <p class="muted">Connexion de n'importe quel établissement via un intégrateur provider-agnostic (type EnableBanking, ou équivalent Powens/Bridge/Tink). Saisissez l'URL de l'API de l'intégrateur et votre clé API : elles sont stockées ensemble en JSON chiffré AES-256-GCM (service <code>BANQUE_INTEGRATEUR</code>), jamais renvoyées ni journalisées, aucune valeur codée en dur. Pour le consentement SCA (BAN-22), l'URL de retour doit être <strong>HTTPS publique</strong> : en déploiement local elle passe par le tunnel HTTPS (variable <code>INTEGRATEUR_URL_RETOUR</code> côté API — voir <code>docs/mise-en-production-mvp-local.md</code>).</p>
      <p *ngIf="statutIntegrateur !== null">Statut : <span class="badge" [class.ok]="statutIntegrateur" [class.ko]="!statutIntegrateur">{{ statutIntegrateur ? "configuré" : "non configuré" }}</span></p>
      <form (ngSubmit)="enregistrerIntegrateur()">
        <label for="integrateur-url">URL de l'API de l'intégrateur</label>
        <input id="integrateur-url" name="integrateurUrl" type="url" [(ngModel)]="integrateur.urlApi" placeholder="https://api.integrateur.exemple.fr" autocomplete="off" required />
        <label for="integrateur-cle">Clé API de l'intégrateur</label>
        <input id="integrateur-cle" name="integrateurCle" type="password" [(ngModel)]="integrateur.cleApi" autocomplete="new-password" required />
        <button type="submit" class="btn-primary">Enregistrer (chiffrée)</button>
      </form>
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

    <section aria-labelledby="t-controles">
      <h2 id="t-controles">Paramètres de contrôle transverses</h2>
      <form (ngSubmit)="enregistrerControles()" *ngIf="controles">
        <label for="c-jus33">Contrôle à la clôture — écritures bancaires non justifiées (JUS-33)</label>
        <select id="c-jus33" name="controleClotureJustificatifs" [(ngModel)]="controles.controleClotureJustificatifs">
          <option value="ALERTE">Alerte tracée (non bloquante)</option>
          <option value="BLOQUANT">Bloquant (clôture refusée)</option>
        </select>
        <label for="c-ia-bloquante">
          <input id="c-ia-bloquante" name="cleIaBloquante" type="checkbox" [(ngModel)]="controles.cleIaBloquante" />
          Clé API IA obligatoire : bloquer la puce IA si la clé est absente (CFG-02, DOC-07)
        </label>
        <button type="submit" class="btn-primary">Enregistrer</button>
      </form>
    </section>

    <section aria-labelledby="t-is" *ngIf="estAdmin">
      <h2 id="t-is">Barème de l'impôt sur les sociétés (HIS-11)</h2>
      <p class="muted">Paramètre légal <strong>national</strong> (indépendant de la société), mémorisé par année d'application dans la table <code>TrancheIS</code>. Chaque tranche a un taux, un plafond de bénéfice auquel s'applique ce taux (vide = illimité) et un seuil de CA HT max pour en bénéficier (vide = sans limite). Si aucune tranche n'est définie pour une année, le barème légal en vigueur s'applique.</p>
      <form (ngSubmit)="enregistrerBaremeIS()">
        <label for="is-annee">Année d'application</label>
        <input id="is-annee" name="baremeAnnee" type="number" [(ngModel)]="baremeAnnee" (change)="chargerBaremeIS()" required />
        <p class="muted" *ngIf="baremeParDefaut">Aucune tranche enregistrée pour {{ baremeAnnee }} : affichage du barème légal par défaut (non modifiable ici — définissez des tranches pour cette année).</p>
        <table *ngIf="tranchesIS.length">
          <thead>
            <tr><th>Ordre</th><th>Taux (%)</th><th>Plafond de bénéfice (€)</th><th>Seuil CA HT max (€)</th><th></th></tr>
          </thead>
          <tbody>
            <tr *ngFor="let t of tranchesIS; let i = index">
              <td><input name="ordre{{i}}" type="number" [(ngModel)]="t.ordre" required /></td>
              <td><input name="taux{{i}}" type="number" step="0.01" [(ngModel)]="t.taux" required /></td>
              <td><input name="plafond{{i}}" type="number" step="0.01" [(ngModel)]="t.plafondBenefice" placeholder="illimité" /></td>
              <td><input name="seuil{{i}}" type="number" step="0.01" [(ngModel)]="t.seuilCaHtMax" placeholder="sans limite" /></td>
              <td><button type="button" class="btn-small danger" (click)="tranchesIS.splice(i, 1)">Supprimer</button></td>
            </tr>
          </tbody>
        </table>
        <button type="button" class="btn-small" (click)="tranchesIS.push({ ordre: tranchesIS.length + 1, taux: 25, plafondBenefice: null, seuilCaHtMax: null })">Ajouter une tranche</button>
        <button type="submit" class="btn-primary">Enregistrer le barème {{ baremeAnnee }}</button>
      </form>
    </section>

    <section aria-labelledby="t-org">
      <h2 id="t-org">Informations de l'organisation</h2>
      <p class="muted">Depuis la v1.11, cette page ne contient plus les informations société/organisation, les normes comptables ni les droits &amp; rôles : ils sont exclusivement dans la page <a routerLink="/organisation">Organisation</a> (SFD §6.12, ORG-01/04/05 — pas de doublon).</p>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `
})
export class ConfigurationComponent implements OnInit {
  cle = { service: "IA", valeur: "" };
  /** CFG-05 intégrateur universel (BAN-19) : URL + clé composant le JSON {urlApi, cleApi}
   *  stocké chiffré sous le service BANQUE_INTEGRATEUR (route API existante, inchangée). */
  integrateur = { urlApi: "", cleApi: "" };
  statutIntegrateur: boolean | null = null;
  servicesStatut: { nom: string; present: boolean }[] = [];
  avertissement: string | null = null;
  conservation: any = null;
  totpSecret = "";
  totpOtpauth = "";
  code2fa = "";
  mdp = { ancien: "", nouveau: "", confirm: "" };
  statut = "";
  /** Paramètres de contrôle transverses (restés ici après le dédoublonnage v1.11). */
  controles: any = null;
  /** HIS-11 : barème IS paramétrable (édition réservée ADMINISTRATEUR). */
  estAdmin = false;
  baremeAnnee = new Date().getFullYear();
  baremeParDefaut = false;
  tranchesIS: any[] = [];

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.moi().subscribe({ next: (r: any) => (this.estAdmin = r?.role === "ADMINISTRATEUR") });
    this.chargerBaremeIS();
    this.api.clesStatut().subscribe({
      next: (r: any) => {
        this.servicesStatut = Object.entries(r.services ?? {}).map(([nom, present]) => ({ nom, present: !!present }));
        this.avertissement = r.avertissement;
        this.statutIntegrateur = !!(r.services?.["BANQUE_INTEGRATEUR"]);
      },
    });
    this.api.conservation().subscribe({ next: (r: any) => (this.conservation = r) });
    this.api.societe().subscribe({
      next: (r: any) => {
        this.controles = {
          controleClotureJustificatifs: r.societe?.controleClotureJustificatifs ?? "ALERTE",
          cleIaBloquante: !!r.societe?.cleIaBloquante,
        };
      },
      error: (e) => (this.statut = `Erreur chargement société : ${e.error?.message ?? e.message}`),
    });
  }

  chargerBaremeIS(): void {
    this.api.getBaremeIS(this.baremeAnnee).subscribe({
      next: (r: any) => {
        this.baremeParDefaut = !!r.parDefaut;
        this.tranchesIS = (r.tranches ?? []).map((t: any) => ({ ...t }));
      },
      error: (e) => (this.statut = `Erreur chargement barème IS : ${e.error?.message ?? e.message}`),
    });
  }

  enregistrerBaremeIS(): void {
    this.api.putBaremeIS(this.baremeAnnee, this.tranchesIS).subscribe({
      next: () => { this.statut = `Barème IS ${this.baremeAnnee} enregistré (tracé dans la piste d'audit)`; this.chargerBaremeIS(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }

  enregistrerControles(): void {
    if (!this.controles) return;
    this.api.updateSociete(this.controles).subscribe({
      next: () => (this.statut = "Paramètres de contrôle enregistrés (tracé dans la piste d'audit)"),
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
  /** CFG-05 intégrateur (BAN-19) : compose le JSON {urlApi, cleApi} et le stocke chiffré
   *  via la route Configuration existante PUT /configuration/cles/BANQUE_INTEGRATEUR. */
  enregistrerIntegrateur(): void {
    const urlApi = this.integrateur.urlApi.trim();
    const cleApi = this.integrateur.cleApi.trim();
    if (!urlApi || !cleApi) {
      this.statut = "URL de l'API et clé API de l'intégrateur requises";
      return;
    }
    this.api.setCle("BANQUE_INTEGRATEUR", JSON.stringify({ urlApi, cleApi })).subscribe({
      next: () => {
        this.statut = "Intégrateur enregistré (JSON {urlApi, cleApi} chiffré au repos, service BANQUE_INTEGRATEUR)";
        this.integrateur = { urlApi: "", cleApi: "" };
        this.ngOnInit();
      },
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
