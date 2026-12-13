import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { RouterLink } from "@angular/router";
import { ApiService } from "../api.service";

@Component({
  selector: "app-od",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Opérations diverses (OD)</h1>
      <nav aria-label="Navigation principale">
        <a routerLink="/ecritures">Écritures</a>
        <a routerLink="/affectation">Affectation bancaire</a>
        <a routerLink="/etats">États & clôture</a>
        <a routerLink="/balance">Balance</a>
      </nav>
    </header>

    <section aria-labelledby="t-modeles">
      <h2 id="t-modeles">OD récurrentes (OD-02)</h2>
      <p class="muted">Les modèles génèrent une écriture en brouillard, modifiable avant validation. La génération périodique est déclenchée manuellement ici (tâche planifiée en cible).</p>
      <button class="btn-primary" (click)="executer()">Exécuter les OD dues</button>
      <table>
        <caption class="sr-only">Modèles d'OD récurrentes</caption>
        <tr><th scope="col">Nom</th><th scope="col">Fréquence</th><th scope="col">Prochaine date</th><th scope="col"></th><th scope="col"></th></tr>
        <tr *ngFor="let m of modeles">
          <td>{{ m.nom }}</td>
          <td>{{ m.frequence }}</td>
          <td>{{ m.prochaineDate }}</td>
          <td><button class="btn-small" (click)="generer(m.id)">Générer</button></td>
          <td><button class="btn-small" (click)="supprimer(m.id)" [attr.aria-label]="'Supprimer le modèle ' + m.nom">Supprimer</button></td>
        </tr>
      </table>
    </section>

    <section aria-labelledby="t-nouveau">
      <h2 id="t-nouveau">Nouveau modèle d'OD</h2>
      <form (ngSubmit)="creer()">
        <label for="nom">Nom du modèle</label>
        <input id="nom" name="nom" [(ngModel)]="nouveau.nom" required />
        <label for="freq">Fréquence</label>
        <select id="freq" name="freq" [(ngModel)]="nouveau.frequence">
          <option value="MENSUELLE">Mensuelle</option>
          <option value="TRIMESTRIELLE">Trimestrielle</option>
          <option value="SEMESTRIELLE">Semestrielle</option>
          <option value="ANNUELLE">Annuelle</option>
        </select>
        <label for="date">Prochaine date (JJ/MM/AAAA)</label>
        <input id="date" name="date" [(ngModel)]="nouveau.prochaineDate" required placeholder="05/01/2027" />
        <label for="lignes">Lignes (JSON : compteCode, libelle, debit, credit)</label>
        <textarea id="lignes" name="lignes" rows="4" [(ngModel)]="lignesJson"></textarea>
        <button type="button" class="btn-ia" (click)="suggestionIA()">IA — Suggérer les lignes</button>
        <button type="submit" class="btn-primary">Enregistrer le modèle</button>
      </form>
      <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
    </section>

    <section aria-labelledby="t-regul">
      <h2 id="t-regul">OD de régularisation guidées (OD-03)</h2>
      <label for="type">Type de régularisation</label>
      <select id="type" [(ngModel)]="typeRegul" (change)="majComptes()">
        <option *ngFor="let t of typesRegul" [value]="t">{{ t }}</option>
      </select>
      <p class="muted">Comptes attendus : {{ comptesAttendus }}</p>
      <button class="btn-primary" (click)="regulariser()">Créer l'OD de régularisation (brouillard)</button>
    </section>

    <section aria-labelledby="t-profils">
      <h2 id="t-profils">Profils de régularisation prédéfinis</h2>
      <p class="muted">Structures d'OD préenregistrées (comptes débiteur/créditeur). Retrouvez-les dans le formulaire « Nouvelle écriture » pour ne saisir que les montants et le libellé.</p>
      <table *ngIf="profils.length > 0">
        <caption class="sr-only">Profils de régularisation enregistrés</caption>
        <tr><th scope="col">Nom</th><th scope="col">Description</th><th scope="col">Structure (comptes)</th><th scope="col"></th></tr>
        <tr *ngFor="let p of profils">
          <td>{{ p.nom }}</td>
          <td>{{ p.description }}</td>
          <td>
            <span *ngFor="let l of p.lignes; let last = last">
              {{ l.compteCode }} ({{ l.sens === 'DEBIT' ? 'D' : 'C' }}){{ !last ? ' / ' : '' }}
            </span>
          </td>
          <td><button class="btn-small" (click)="supprimerProfil(p.id)" [attr.aria-label]="'Supprimer le profil ' + p.nom">Supprimer</button></td>
        </tr>
      </table>
      <p *ngIf="profils.length === 0" class="muted">Aucun profil enregistré.</p>
      <details>
        <summary>➕ Nouveau profil de régularisation</summary>
        <form (ngSubmit)="creerProfil()">
          <label for="pnom">Nom du profil</label>
          <input id="pnom" name="pnom" [(ngModel)]="nouveauProfil.nom" required placeholder="ex. Dotation amortissement" />
          <label for="pdesc">Description</label>
          <input id="pdesc" name="pdesc" [(ngModel)]="nouveauProfil.description" placeholder="ex. Dotation annuelle aux amortissements" />
          <label for="plignes">Lignes (JSON : compteCode, libelle, sens DEBIT/CREDIT)</label>
          <textarea id="plignes" name="plignes" rows="4" [(ngModel)]="profilLignesJson"></textarea>
          <button type="submit" class="btn-primary">Enregistrer le profil</button>
        </form>
      </details>
    </section>
  `,
  styles: [`
    /* Boutons d'action OD : couleurs épinglées (fond sombre + texte blanc) pour garantir
       la lisibilité quel que soit le thème saisonnier actif. */
    .btn-primary { background: #14648A; color: #FFFFFF; }
    .btn-primary:hover { background: #0F4C6E; color: #FFFFFF; }
    .btn-ia { background: #FFFFFF; color: #0F766E; border: 1px solid #0F766E; border-radius: 8px; padding: 8px 16px; font-weight: 600; cursor: pointer; }
  `],
})
export class OdComponent implements OnInit {
  modeles: any[] = [];
  exerciceId = 0;
  nouveau = { nom: "", frequence: "MENSUELLE", prochaineDate: "" };
  lignesJson = `[{"compteCode":"613","libelle":"Loyer","debit":1000,"credit":0},{"compteCode":"512","libelle":"Banque","debit":0,"credit":1000}]`;
  statut = "";
  typesRegul: string[] = [];
  typeRegul = "CCA";
  comptesAttendus = "";
  regularisations: Record<string, { libelle: string; comptes: string[] }> = {};
  profils: any[] = [];
  nouveauProfil = { nom: "", description: "" };
  profilLignesJson = `[{"compteCode":"6811","libelle":"Dotation aux amortissements","sens":"DEBIT"},{"compteCode":"281","libelle":"Amortissements des immobilisations","sens":"CREDIT"}]`;

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe((r: any) => {
      this.exerciceId = r.exercices[0]?.id ?? 0;
      this.charger();
    });
    this.api.odRegularisations().subscribe((r: any) => {
      this.regularisations = r.regularisations;
      this.typesRegul = Object.keys(r.regularisations);
      this.majComptes();
    });
    this.chargerProfils();
  }

  charger(): void {
    this.api.odModeles().subscribe((r: any) => (this.modeles = r.modeles));
  }

  chargerProfils(): void {
    this.api.profilsRegularisation().subscribe({
      next: (r: any) => (this.profils = r.profils ?? []),
      error: () => (this.profils = []),
    });
  }

  creerProfil(): void {
    let lignes: any[];
    try {
      lignes = JSON.parse(this.profilLignesJson);
    } catch {
      this.statut = "Lignes invalides : JSON attendu.";
      return;
    }
    this.api.creerProfilRegularisation({ ...this.nouveauProfil, lignes }).subscribe({
      next: () => {
        this.statut = "Profil enregistré.";
        this.nouveauProfil = { nom: "", description: "" };
        this.chargerProfils();
      },
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }

  supprimerProfil(id: number): void {
    this.api.supprimerProfilRegularisation(id).subscribe({
      next: () => { this.statut = "Profil supprimé."; this.chargerProfils(); },
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }

  majComptes(): void {
    this.comptesAttendus = this.regularisations[this.typeRegul]?.comptes.join(", ") ?? "";
  }

  creer(): void {
    let lignes: any[];
    try {
      lignes = JSON.parse(this.lignesJson);
    } catch {
      this.statut = "Lignes invalides : JSON attendu.";
      return;
    }
    this.api.creerModele({ ...this.nouveau, lignes }).subscribe({
      next: () => { this.statut = "Modèle enregistré."; this.charger(); },
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }

  generer(id: number): void {
    this.api.genererModele(id, this.exerciceId).subscribe({
      next: (r: any) => { this.statut = `OD générée en brouillard (${r.ecriture.numero}), modifiable avant validation. Prochaine date : ${r.prochaineDate}.`; this.charger(); },
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }

  executer(): void {
    this.api.executerModeles(this.exerciceId).subscribe({
      next: (r: any) => { this.statut = `${r.generees} OD due(s) générée(s) en brouillard.`; this.charger(); },
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }

  supprimer(id: number): void {
    this.api.supprimerModele(id).subscribe(() => this.charger());
  }

  suggestionIA(): void {
    this.api.odSuggestion(this.nouveau.nom || "OD").subscribe({
      next: (r: any) => {
        this.lignesJson = JSON.stringify(r.suggestion.lignes, null, 2);
        this.statut = "Suggestion IA (à la demande, non bloquante) : " + r.suggestion.rule;
      },
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }

  regulariser(): void {
    let lignes: any[];
    try {
      lignes = JSON.parse(this.lignesJson);
    } catch {
      this.statut = "Lignes invalides : JSON attendu.";
      return;
    }
    this.api.odRegularisation(this.exerciceId, this.typeRegul, lignes).subscribe({
      next: (r: any) => (this.statut = `OD de régularisation créée en brouillard (${r.ecriture.numero}).`),
      error: (e) => (this.statut = "Erreur : " + (e?.error?.message ?? e.status)),
    });
  }
}
