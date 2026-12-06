import { Component, OnInit } from "@angular/core";
import { CommonModule } from "@angular/common";
import { FormsModule } from "@angular/forms";
import { ApiService } from "../api.service";

/** Maquette 10 — EDI fiscal annuel : liasse depuis exercice clôturé, validation, envoi + AR, export dégradé, calendrier (EDI-01…09). */
@Component({
  selector: "app-edi",
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <header class="topbar"><h1>EDI fiscal annuel</h1></header>

    <section aria-labelledby="t-liasse">
      <h2 id="t-liasse">Liasse fiscale (EDI-01/02/03)</h2>
      <form (ngSubmit)="generer()">
        <label for="exercice">Exercice clôturé</label>
        <select id="exercice" name="exercice" [(ngModel)]="exerciceId">
          <option *ngFor="let e of exercicesClotures" [value]="e.id">{{ e.annee }} (clôturé le {{ e.dateCloture }})</option>
        </select>
        <label for="type">Formulaire</label>
        <select id="type" name="type" [(ngModel)]="type">
          <option value="2050">2050 — Bilan</option>
          <option value="2065">2065 — Résultat (IS)</option>
          <option value="2035">2035 — Résultat (IR)</option>
          <option value="2044">2044 — SCI à l'IR</option>
          <option value="2072">2072 — SCI à l'IS</option>
        </select>
        <button type="submit" class="btn-primary">Générer depuis la comptabilité</button>
      </form>
      <table>
        <caption class="sr-only">Liasses EDI générées</caption>
        <tr><th scope="col">Formulaire</th><th scope="col">Exercice</th><th scope="col">Statut</th><th scope="col">Accusé</th><th scope="col">Actions</th></tr>
        <tr *ngFor="let l of liasses">
          <td>{{ l.type }}</td>
          <td>{{ l.exerciceId }}</td>
          <td><span class="badge" [class.ok]="l.statut === 'ACCEPTE' || l.statut === 'VALIDE'" [class.warn]="l.statut === 'DEPOSE'" [class.ko]="l.statut === 'REJET'">{{ l.statut }}</span></td>
          <td><code *ngIf="l.accuse">{{ l.accuse }}</code></td>
          <td>
            <button class="btn-small" (click)="valider(l.id)" *ngIf="l.statut === 'BROUILLON'">Valider (EDI-08)</button>
            <button class="btn-small" (click)="envoyer(l.id)" *ngIf="l.statut === 'VALIDE'">Envoyer (EDI-05)</button>
            <button class="btn-small" (click)="export(l.id, 'edi')">Export EDI</button>
            <button class="btn-small" (click)="export(l.id, 'pdf')">PDF</button>
          </td>
        </tr>
      </table>
      <p class="muted" *ngIf="controles" >Contrôles (EDI-03) : bilan équilibré = {{ controles.totalBilanEquilibre ? "OK" : "ÉCART" }}, résultat cohérent = {{ controles.resultatCoherent ? "OK" : "ÉCART" }}, SIREN = {{ controles.sirenRenseigne ? "OK" : "ÉCART" }}<span *ngIf="controles.ecarts?.length"> — {{ controles.ecarts.join(' ; ') }}</span></p>
    </section>

    <section aria-labelledby="t-calendrier">
      <h2 id="t-calendrier">Calendrier fiscal & rappels (EDI-07)</h2>
      <ul>
        <li *ngFor="let e of echeances">{{ e.objet }} — échéance {{ e.echeance }} (rappels {{ e.rappels.join(', ') }})</li>
        <li *ngIf="!echeances.length" class="muted">Aucune échéance (TVA désactivée → aucun formulaire TVA, EDI-09).</li>
      </ul>
    </section>

    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `
})
export class EdiComponent implements OnInit {
  exercices: any[] = [];
  exercicesClotures: any[] = [];
  exerciceId = 0;
  type = "2050";
  liasses: any[] = [];
  controles: any = null;
  echeances: any[] = [];
  statut = "";

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.exercices().subscribe({
      next: (r: any) => {
        this.exercices = r.exercices ?? [];
        this.exercicesClotures = this.exercices.filter((e: any) => e.verrouille);
        this.exerciceId = this.exercicesClotures[0]?.id ?? this.exercices[0]?.id ?? 0;
        this.charger();
      },
    });
    this.api.ediCalendrier().subscribe({ next: (r: any) => (this.echeances = r.echeances ?? []) });
  }

  charger(): void {
    this.api.ediLiasses().subscribe({ next: (r: any) => (this.liasses = r.liasses ?? []) });
  }
  generer(): void {
    this.api.ediGenerer(this.exerciceId, this.type).subscribe({
      next: (r: any) => { this.controles = r.controles; this.statut = `Liasse ${this.type} générée (aucune ressaisie)`; this.charger(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  valider(id: number): void {
    this.api.ediValider(id).subscribe({ next: () => { this.statut = "Liasse validée (circuit expert, EDI-08)"; this.charger(); } });
  }
  envoyer(id: number): void {
    this.api.ediEnvoyer(id).subscribe({
      next: (r: any) => { this.statut = `Envoyée — accusé ${r.accuse} (mode ${r.mode})`; this.charger(); },
      error: (e) => (this.statut = `Erreur : ${e.error?.message ?? e.message}`),
    });
  }
  export(id: number, format: "edi" | "pdf"): void {
    (this.api.ediExport(id, format) as any).subscribe({
      next: (blob: any) => {
        const url = URL.createObjectURL(format === "pdf" ? blob : new Blob([blob], { type: "text/plain" }));
        const a = document.createElement("a");
        a.href = url;
        a.download = format === "pdf" ? "liasse.pdf" : "liasse.edi.txt";
        a.click();
        URL.revokeObjectURL(url);
        this.statut = `Export ${format} téléchargé (mode dégradé EDI-06)`;
      },
    });
  }
}
