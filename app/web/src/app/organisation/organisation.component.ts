import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { ApiService } from "../api.service";

/**
 * Maquette 15 — Page « Organisation » (SFD §6.12, ORG-01…06) : seule page portant les
 * informations société/organisation, le guide de comptabilité interne (lecture seule),
 * les normes comptables applicables et les droits & rôles éditables par le dirigeant.
 * (La page Configuration ne contient plus ces informations depuis la v1.11.)
 */
@Component({
  selector: "app-organisation",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <header class="topbar">
      <h1>Organisation</h1>
      <p class="muted" *ngIf="moi">Utilisateur actif : {{ moi.email }} — rôle {{ moi.role }} — société {{ societe?.denomination }}</p>
    </header>

    <section aria-labelledby="t-infos" *ngIf="societeForm">
      <h2 id="t-infos">Informations société (ORG-01)</h2>
      <form (ngSubmit)="enregistrerSociete()">
        <fieldset>
          <legend>Identité et régimes</legend>
          <label for="o-denom">Dénomination</label>
          <input id="o-denom" name="denomination" [(ngModel)]="societeForm.denomination" required />
          <label for="o-siren">SIREN / SIRET (9 ou 14 chiffres — récupération auto ORG-02)</label>
          <input id="o-siren" name="siren" [(ngModel)]="societeForm.siren" required pattern="[0-9]{9}|[0-9]{14}" inputmode="numeric" />
          <label for="o-adresse">Adresse du siège</label>
          <input id="o-adresse" name="adresse" [(ngModel)]="societeForm.adresse" />
          <label for="o-forme">Forme juridique</label>
          <input id="o-forme" name="formeJuridique" [(ngModel)]="societeForm.formeJuridique" />
          <label for="o-type">Type de société</label>
          <select id="o-type" name="typeSociete" [(ngModel)]="societeForm.typeSociete">
            <option value="NUMERIQUE">Société numérique (commerciale / prestations de services)</option>
            <option value="SCI">SCI (société civile immobilière)</option>
          </select>
          <label for="o-fiscal">Régime fiscal</label>
          <select id="o-fiscal" name="regimeFiscal" [(ngModel)]="societeForm.regimeFiscal">
            <option value="IS">IS — impôt sur les sociétés</option>
            <option value="IR">IR — impôt sur le revenu (transparence)</option>
          </select>
          <label for="o-tva">Régime de TVA</label>
          <select id="o-tva" name="regimeTva" [(ngModel)]="societeForm.regimeTva">
            <option value="REEL_NORMAL">Réel normal</option>
            <option value="REEL_SIMPLIFIE">Réel simplifié</option>
            <option value="FRANCHISE">Franchise en base (art. 293 B CGI)</option>
            <option value="NON_ASSUJETTI">Non assujetti</option>
          </select>
          <label for="o-ouv">Date d'ouverture de l'exercice (JJ/MM/AAAA)</label>
          <input id="o-ouv" name="dateOuvertureExercice" [(ngModel)]="societeForm.dateOuvertureExercice" required pattern="[0-9]{2}/[0-9]{2}/[0-9]{4}" />
          <label for="o-seuil">Seuil d'immobilisation (€ HT)</label>
          <input id="o-seuil" name="seuilImmobilisation" type="number" step="0.01" min="0" [(ngModel)]="societeForm.seuilImmobilisation" />
        </fieldset>
        <button type="submit" class="btn-primary">Enregistrer</button>
      </form>
    </section>

    <section aria-labelledby="t-guide">
      <h2 id="t-guide">Guide de comptabilité interne — lecture seule (ORG-03)</h2>
      <p class="muted">Document de travail interne ; les taux et formulaires fiscaux sont à vérifier chaque année auprès des sources officielles. Affiché en lecture seule ; le chargement se fait par fichier (rôle CLÔTURE).</p>
      <p *ngIf="moi?.role === 'CLOTURE'">
        <label for="fichier-guide">Charger le guide (HTML, PDF textuel ou TXT) :</label>
        <input id="fichier-guide" type="file" accept=".html,.pdf,.txt,.md,.csv,.xml" (change)="chargerGuide($event)" />
        <span class="muted" *ngIf="statutGuide">{{ statutGuide }}</span>
      </p>
      <pre class="guide" *ngIf="societe?.guideInterne">{{ societe.guideInterne }}</pre>
      <p class="muted" *ngIf="!societe?.guideInterne">Aucun guide chargé pour cette société.</p>
    </section>

    <section aria-labelledby="t-normes" *ngIf="normes">
      <h2 id="t-normes">Normes comptables applicables (ORG-04)</h2>
      <p class="muted">{{ normes.communes }}</p>
      <p><strong>Selon le type de société ({{ societe?.typeSociete }}) :</strong> {{ normes.applicables }}</p>
    </section>

    <section aria-labelledby="t-roles" *ngIf="utilisateurs.length">
      <h2 id="t-roles">Droits &amp; rôles — utilisateurs de la société (ORG-05)</h2>
      <p class="muted">Le dirigeant (rôle CLÔTURE) peut modifier le rôle des utilisateurs de sa société. Chaque modification est tracée dans la piste d'audit ; on ne peut pas modifier son propre rôle.</p>
      <table>
        <caption class="muted">Utilisateurs rattachés à la société — rôles éditables par le dirigeant</caption>
        <tr><th scope="col">Utilisateur</th><th scope="col">Rôle</th><th scope="col">Statut</th></tr>
        <tr *ngFor="let u of utilisateurs">
          <td>{{ u.email }} <span class="badge ok" *ngIf="moi && u.id === moi.id">vous</span></td>
          <td>
            <label class="sr-only" [for]="'role-' + u.id">Rôle de {{ u.email }}</label>
            <select [id]="'role-' + u.id" [ngModel]="u.role" (ngModelChange)="changerRole(u, $event)" [disabled]="moi && u.id === moi.id">
              <option value="SAISIE">SAISIE</option>
              <option value="VALIDATION">VALIDATION</option>
              <option value="CLOTURE">CLÔTURE</option>
            </select>
          </td>
          <td><span class="badge" [class.ok]="u.statut === 'ACTIF'">{{ u.statut }}</span></td>
        </tr>
      </table>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `,
})
export class OrganisationComponent implements OnInit {
  societe: any = null;
  societeForm: any = null;
  moi: any = null;
  normes: any = null;
  utilisateurs: any[] = [];
  statut = "";
  statutGuide = "";

  constructor(private api: ApiService) {}

  /** ORG-03 : chargement manuel du guide de comptabilité interne (fichier choisi par l'utilisateur). */
  chargerGuide(event: Event): void {
    const input = event.target as HTMLInputElement;
    const fichier = input.files?.[0];
    if (!fichier) return;
    this.statutGuide = `Chargement de ${fichier.name}…`;
    this.api.chargerGuide(fichier).subscribe({
      next: (r: any) => {
        this.statutGuide = `Guide chargé (${r.longueur} caractères extraits de ${fichier.name}).`;
        this.api.organisation().subscribe((o: any) => (this.societe = o.societe));
        input.value = "";
      },
      error: (e) => {
        this.statutGuide = "Chargement refusé : " + (e?.error?.message ?? e?.message ?? e?.status);
        input.value = "";
      },
    });
  }

  ngOnInit(): void {
    this.api.organisation().subscribe({
      next: (r: any) => {
        this.societe = r.societe;
        this.societeForm = { ...(r.societe ?? {}) };
        this.moi = r.moi;
        this.normes = r.normes;
        this.utilisateurs = r.utilisateurs ?? [];
      },
      error: (e) => (this.statut = `Erreur chargement : ${e.error?.message ?? e.message}`),
    });
  }

  enregistrerSociete(): void {
    if (!this.societeForm) return;
    this.api.updateSociete(this.societeForm).subscribe({
      next: (r: any) => {
        this.societe = r.societe;
        this.societeForm = { ...r.societe };
        this.statut = "Informations société enregistrées (tracé dans la piste d'audit)";
      },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }

  changerRole(u: any, role: string): void {
    this.api.setRoleUtilisateur(u.id, role).subscribe({
      next: () => (this.statut = `Rôle de ${u.email} → ${role} (tracé dans l'audit)`),
      error: (e) => {
        this.statut = `Erreur : ${e.error?.message ?? e.message}`;
        this.ngOnInit(); // restaure le rôle affiché
      },
    });
  }
}
