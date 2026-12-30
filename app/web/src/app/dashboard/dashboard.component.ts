import { Component, OnInit } from "@angular/core";

import { CommonModule } from "@angular/common";

import { FormsModule } from "@angular/forms";

import { RouterLink } from "@angular/router";

import { ApiService } from "../api.service";

/** Maquette 01 — Tableau de bord : trésorerie, CA, créances/dettes, alertes + 3 graphiques SVG (TRV-05). */
@Component({
  selector: "app-dashboard",
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  template: `
    <header class="topbar">
      <h1>Tableau de bord</h1>
      <p class="muted" *ngIf="exercice">Exercice {{ exercice.annee }} — société {{ societe?.denomination }}</p>
      <label for="annee-filtre" class="sr-only">Année affichée</label>
      <select id="annee-filtre" [ngModel]="anneeSelectionnee" (ngModelChange)="changerAnnee($event)">
        <option *ngFor="let a of annees" [ngValue]="a">{{ a }}</option>
      </select>
      <button class="btn-small" (click)="charger()">↻ Rafraîchir</button>
    </header>

    <div class="cards" role="list">
      <div class="card" role="listitem">
        <h2>Trésorerie bancaire</h2>
        <p class="big">{{ tresorerie | number:'1.2-2' }} €</p>
        <p class="muted">{{ fluxEnAttente }} flux en attente d'affectation</p>
      </div>
      <div class="card" role="listitem">
        <h2>Chiffre d'affaires (exercice)</h2>
        <p class="big">{{ ca | number:'1.2-2' }} €</p>
        <p class="muted">Résultat : {{ resultat | number:'1.2-2' }} €</p>
      </div>
      <div class="card" role="listitem">
        <h2>Créances clients (411)</h2>
        <p class="big">{{ creances | number:'1.2-2' }} €</p>
      </div>
      <div class="card" role="listitem">
        <h2>Dettes fournisseurs (401/421)</h2>
        <p class="big">{{ dettes | number:'1.2-2' }} €</p>
      </div>
    </div>

    <!-- Graphique 1 : trésorerie mensuelle (compte 512), courbe cumulée -->
    <section aria-labelledby="t-tresorerie" class="graphique">
      <h2 id="t-tresorerie">Trésorerie mensuelle (compte 512) — année {{ anneeSelectionnee }}</h2>
      <svg *ngIf="courbe.length" viewBox="0 0 640 240" role="img" aria-label="Courbe du solde cumulé du compte 512 par mois de l'année affichée" class="svg-chart">
        <title>Trésorerie mensuelle</title>
        <path [attr.d]="airePath" fill="var(--ice-accent-ink)" opacity="0.12" />
        <path [attr.d]="lignePath" fill="none" stroke="var(--ice-accent-ink)" stroke-width="2.5" />
        <line [attr.x1]="30" [attr.y1]="yZero" [attr.x2]="610" [attr.y2]="yZero" stroke="var(--ice-line)" stroke-width="1" />
        <g *ngFor="let p of courbe">
          <circle [attr.cx]="p.x" [attr.cy]="p.y" r="3.5" fill="var(--ice-accent-ink)" />
          <text [attr.x]="p.x" [attr.y]="228" text-anchor="middle" class="axe">{{ p.label }}</text>
          <text [attr.x]="p.x" [attr.y]="p.y - 8" text-anchor="middle" class="valeur">{{ p.solde | number:'1.0-0' }} €</text>
        </g>
      </svg>
      <p *ngIf="!courbe.length" class="muted">Aucune écriture bancaire validée sur l'exercice.</p>
    </section>

    <!-- Graphique 2 : répartition des charges par poste (donut) -->
    <section aria-labelledby="t-charges" class="graphique">
      <h2 id="t-charges">Répartition des charges par poste — année {{ anneeSelectionnee }}</h2>
      <div class="donut-legende" *ngIf="chargesPostes.length">
        <svg viewBox="0 0 140 140" role="img" aria-label="Donut de la répartition des charges par poste" class="svg-donut">
          <title>Répartition des charges par poste</title>
          <circle cx="70" cy="70" r="50" fill="none" stroke="var(--ice-line)" stroke-width="22" />
          <circle *ngFor="let s of segmentsDonut" cx="70" cy="70" r="50" fill="none" [attr.stroke]="s.couleur"
                  stroke-width="22" [attr.stroke-dasharray]="s.dash" [attr.stroke-dashoffset]="s.offset"
                  transform="rotate(-90 70 70)" />
        </svg>
        <ul class="legende">
          <li *ngFor="let s of segmentsDonut">
            <span class="pastille" [style.background]="s.couleur"></span>
            <strong>{{ s.code }}</strong> {{ s.libelle }} — {{ s.montant | number:'1.2-2' }} € ({{ s.pct | number:'1.0-0' }} %)
          </li>
        </ul>
      </div>
      <p *ngIf="!chargesPostes.length" class="muted">Aucune charge validée sur l'exercice.</p>
    </section>

    <!-- Graphique 3 : comparaison exercice N vs N-1 (barres groupées) -->
    <section aria-labelledby="t-comp" class="graphique">
      <h2 id="t-comp">Comparaison {{ anneeN }} vs {{ anneeN1 || '—' }}</h2>
      <svg *ngIf="barres.length" viewBox="0 0 640 240" role="img" aria-label="Barres comparatives CA, charges et résultat entre l'exercice et l'exercice précédent" class="svg-chart">
        <title>Comparaison d'exercices</title>
        <line x1="30" [attr.y1]="yZeroComp" x2="610" [attr.y2]="yZeroComp" stroke="var(--ice-line)" stroke-width="1" />
        <g *ngFor="let b of barres">
          <text [attr.x]="b.xCentre" y="232" text-anchor="middle" class="axe">{{ b.label }}</text>
          <rect [attr.x]="b.xN" [attr.y]="b.yN" [attr.width]="36" [attr.height]="b.hN" fill="var(--ice-accent-ink)" />
          <rect [attr.x]="b.xN1" [attr.y]="b.yN1" [attr.width]="36" [attr.height]="b.hN1" fill="var(--ice-muted)" />
          <text [attr.x]="b.xN + 18" [attr.y]="b.yN - 6" text-anchor="middle" class="valeur">{{ b.vN | number:'1.0-0' }}</text>
          <text [attr.x]="b.xN1 + 18" [attr.y]="b.yN1 - 6" text-anchor="middle" class="valeur">{{ b.vN1 | number:'1.0-0' }}</text>
        </g>
        <text x="610" y="14" text-anchor="end" class="axe">{{ anneeN }} : bleu — {{ anneeN1 }} : gris</text>
      </svg>
      <p *ngIf="!barres.length" class="muted">Pas d'exercice précédent à comparer.</p>
    </section>

    <section aria-labelledby="t-aging" *ngIf="aging">
      <h2 id="t-aging">Aging des créances (411) et dettes (401) — lignes non lettrées (TRV-05)</h2>
      <table>
        <caption class="muted">Soldes par ancienneté à aujourd'hui</caption>
        <tr><th scope="col">Tranche</th><th scope="col" class="num">Créances</th><th scope="col" class="num">Dettes</th></tr>
        <tr *ngFor="let b of aging.creances.buckets; let i = index">
          <td>{{ b.tranche }} j</td>
          <td class="num">{{ b.montant | number: '1.2-2' }} €</td>
          <td class="num">{{ aging.dettes.buckets[i].montant | number: '1.2-2' }} €</td>
        </tr>
        <tr><th scope="row">Total</th><td class="num">{{ aging.creances.total | number: '1.2-2' }} €</td><td class="num">{{ aging.dettes.total | number: '1.2-2' }} €</td></tr>
      </table>
    </section>

    <section aria-labelledby="t-alertes">
      <h2 id="t-alertes">Alertes</h2>
      <ul>
        <li *ngFor="let a of alertes">{{ a }}</li>
        <li *ngIf="compteursJus && compteursJus.nonJustifiees > 0" class="warn">
          {{ compteursJus.nonJustifiees }} écriture(s) bancaire(s) non justifiée(s) (JUS-32) — <a routerLink="/ecritures">voir</a>
        </li>
        <li *ngIf="compteursJus && compteursJus.aTransmettre > 0">
          {{ compteursJus.aTransmettre }} lot(s) de justificatifs à transmettre (JUS-30)
        </li>
        <li *ngIf="!alertes.length && !compteursJus?.nonJustifiees && !compteursJus?.aTransmettre" class="muted">Aucune alerte.</li>
      </ul>
    </section>

    <p><a routerLink="/affectation">→ Affecter les flux bancaires</a></p>
    <p role="status" aria-live="polite" class="muted">{{ statut }}</p>
  `,
  styles: [`
    .cards { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 14px; margin: 14px 0 22px; }
    .card { background: var(--ice-surface); border: 1px solid var(--ice-line); border-radius: 10px; padding: 14px 16px; }
    .card h2 { font-size: 13px; margin: 0 0 6px; color: var(--ice-muted); text-transform: uppercase; letter-spacing: .05em; }
    .big { font-size: 22px; font-weight: 700; margin: 0; font-family: Consolas, monospace; }
    .graphique { background: var(--ice-surface); border: 1px solid var(--ice-line); border-radius: 10px; padding: 14px 16px; margin: 0 0 18px; }
    .graphique h2 { font-size: 14px; margin: 0 0 10px; }
    .svg-chart { width: 100%; height: auto; display: block; }
    .svg-donut { width: 180px; height: 180px; flex: none; }
    .axe { font-size: 10px; fill: var(--ice-muted); }
    .valeur { font-size: 10px; fill: var(--ice-ink); font-family: Consolas, monospace; }
    .donut-legende { display: flex; gap: 18px; align-items: center; flex-wrap: wrap; }
    .legende { list-style: none; margin: 0; padding: 0; font-size: 12.5px; }
    .legende li { margin: 3px 0; }
    .pastille { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-right: 6px; }
  `]
})
export class DashboardComponent implements OnInit {
  exercice: any = null;
  societe: any = null;
  /** Années constatées dans les écritures (alimentent le filtre d'année) + année de l'exercice. */
  annees: number[] = [];
  anneeSelectionnee: number | null = null;
  tresorerie = 0;
  fluxEnAttente = 0;
  ca = 0;
  resultat = 0;
  creances = 0;
  dettes = 0;
  alertes: string[] = [];
  statut = "";
  /** TRV-05 avancé : aging créances/dettes + alertes du tableau de bord. */
  aging: any = null;
  /** JUS-32 : compteurs de justification (écritures non justifiées, lots à transmettre). */
  compteursJus: { nonJustifiees: number; aTransmettre: number } | null = null;

  // Graphique 1 : courbe mensuelle du compte 512
  courbe: { x: number; y: number; solde: number; label: string }[] = [];
  lignePath = "";
  airePath = "";
  yZero = 200;

  // Graphique 2 : donut des charges
  chargesPostes: { code: string; libelle: string; montant: number; pct: number; couleur: string }[] = [];
  segmentsDonut: { couleur: string; dash: string; offset: number; code: string; libelle: string; montant: number; pct: number }[] = [];

  // Graphique 3 : barres N vs N-1
  anneeN = 0;
  anneeN1 = 0;
  barres: { label: string; xCentre: number; xN: number; xN1: number; yN: number; yN1: number; hN: number; hN1: number; vN: number; vN1: number }[] = [];
  yZeroComp = 200;

  private readonly PALETTE = ["#14648A", "#0F766E", "#C98A1B", "#9A3412", "#7C3AED", "#B91C1C", "#2E6B3C", "#0B5FFF", "#DB2777", "#6B7280"];
  private readonly MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
  private readonly POSTES: Record<string, string> = {
    "60": "Achats", "61": "Services extérieurs (1)", "62": "Services extérieurs (2)", "63": "Impôts et taxes",
    "64": "Charges de personnel", "65": "Autres charges", "66": "Charges financières", "67": "Charges exceptionnelles", "68": "Dotations",
  };

  constructor(private api: ApiService) {}

  ngOnInit(): void {
    this.api.moi().subscribe({ next: (r: any) => (this.societe = r.user), error: () => {} });
    this.charger();
  }

  /** (Re)charge toutes les cartes et graphiques du tableau de bord. */
  charger(): void {
    this.statut = "";
    this.alertes = [];
    this.api.exercices().subscribe({
      next: (r: any) => {
        this.exercice = (r.exercices ?? [])[0];
        if (!this.exercice) return;
        // Filtre d'année : années réellement constatées dans les écritures, exercice en cours en tête
        const annees: number[] = r.anneesEcritures ?? [];
        if (!annees.includes(this.exercice.annee)) annees.unshift(this.exercice.annee);
        this.annees = annees;
        if (!this.anneeSelectionnee || !annees.includes(this.anneeSelectionnee)) {
          this.anneeSelectionnee = this.exercice.annee;
        }
        const id = this.exercice.id;
        this.chargerAnnee(id);
        this.api.balance(id).subscribe({
          next: (r: any) => {
            const lignes: any[] = r.balance ?? r.soldes ?? (Array.isArray(r) ? r : []); // l'API enveloppe dans { balance }
            const solde = (prefix: string) =>
              lignes
                .filter((c: any) => String(c.code).startsWith(prefix))
                .reduce((s: number, c: any) => s + (c.debit - c.credit), 0);
            this.creances = solde("411");
            this.dettes = -solde("401") - solde("421");
            this.tresorerie = solde("512");
          },
        });
        this.api.flux("A_AFFECTER").subscribe({
          next: (r: any) => (this.fluxEnAttente = (r.flux ?? []).length),
        });
        // TRV-05 avancé : aging + alertes ; JUS-32 : compteurs de justification
        this.api.agingTdb(id).subscribe({ next: (r: any) => {
          this.aging = r.aging;
          for (const a of r.alertes ?? []) this.alertes.push(a.message);
        }, error: () => {} });
        this.api.compteursJustification(id).subscribe({
          next: (r: any) => (this.compteursJus = r.compteurs),
          error: () => {},
        });
        // comparaison N vs première année passée constatée dans les écritures (ex. 2022)
        const anneesPassees = ((r.anneesEcritures ?? []) as number[]).filter((a) => a !== this.exercice.annee);
        this.api.comparaison([], anneesPassees).subscribe({
          next: (r: any) => this.calculerBarresComparaison(r.etats ?? []),
          error: () => (this.barres = []),
        });
        this.api.rappelsSCA().subscribe({
          next: (r: any) => {
            for (const rap of r.rappels ?? []) this.alertes.push(`SCA à renouveler (${rap.banque}, compte ${rap.compteIban}) : expire le ${rap.expireLe}`);
          },
          error: () => {},
        });
      },
      error: () => (this.statut = "Erreur de chargement"),
    });
  }

  /** Change l'année affichée et recalcule les deux graphiques filtrés (trésorerie + charges). */
  changerAnnee(a: number): void {
    this.anneeSelectionnee = Number(a);
    if (this.exercice) this.chargerAnnee(this.exercice.id);
  }

  /** (Re)charge le compte de résultat et le grand-livre du 512 filtrés sur l'année sélectionnée. */
  private chargerAnnee(exerciceId: number): void {
    const annee = this.anneeSelectionnee ?? undefined;
    this.api.compteDeResultat(exerciceId, annee).subscribe({
      next: (r: any) => {
        const cr = r.compteDeResultat ?? r; // l'API enveloppe dans { compteDeResultat }
        this.ca = cr.totalProduits ?? 0;
        this.resultat = cr.resultat ?? 0;
        this.calculerChargesPostes(cr.lignes ?? []);
      },
    });
    // grand-livre 512 SANS filtre d'année : les lignes des années passées servent à calculer
    // le solde d'ouverture (solde reporté au 31/12/N-1) d'où démarre la courbe de l'année affichée
    this.api.grandLivre(exerciceId, "512").subscribe({
      next: (r: any) => this.calculerCourbeTresorerie((r.grandLivre ?? r ?? []) as any[]),
      error: () => (this.courbe = []),
    });
  }

  /** Graphique 1 : solde cumulé du 512 par mois de l'année affichée (dernier solde du mois, reporté).
   *  La courbe démarre du solde reporté de l'année précédente (31/12/N-1, ex. RAN de clôture d'année)
   *  et non de 0 ; la ligne est lissée (Catmull-Rom → courbes de Bézier) pour un effet courbe. */
  private calculerCourbeTresorerie(lignes: any[]): void {
    const annee = this.anneeSelectionnee;
    if (!annee) return;
    // solde d'ouverture = dernier solde du 512 antérieur au 01/01/annee (lignes triées chronologiquement)
    let courant = 0;
    for (const l of lignes) {
      const d = String(l.date ?? "");
      if (Number(d.split("/")[2]) < annee) courant = Number(l.solde ?? 0);
    }
    const parMois = new Map<number, number>();
    for (const l of lignes) {
      if (!String(l.date ?? "").endsWith(`/${annee}`)) continue; // cohérent avec la comptabilisation limitée à l'année de l'exercice
      const m = Number(String(l.date).split("/")[1]);
      parMois.set(m, Number(l.solde ?? 0)); // lignes triées chronologiquement : le dernier solde du mois l'emporte
    }
    const soldes: number[] = [];
    const pts: { x: number; y: number; solde: number; label: string }[] = [];
    for (let m = 1; m <= 12; m++) {
      if (parMois.has(m)) courant = parMois.get(m)!;
      soldes.push(courant);
      pts.push({ x: 0, y: 0, solde: courant, label: this.MOIS[m - 1] });
    }
    const min = Math.min(0, ...soldes);
    const max = Math.max(0, ...soldes);
    const span = max - min || 1;
    const y = (v: number) => 200 - ((v - min) / span) * 170; // zone 20..190
    this.yZero = y(0);
    pts.forEach((p, i) => {
      p.x = 30 + i * (580 / 11);
      p.y = y(p.solde);
    });
    this.courbe = pts;
    this.lignePath = this.lisser(pts);
    this.airePath = `${this.lignePath} L${pts[11].x.toFixed(1)},${this.yZero.toFixed(1)} L${pts[0].x.toFixed(1)},${this.yZero.toFixed(1)} Z`;
  }

  /** Lissage Catmull-Rom : chemin SVG en courbes de Bézier cubiques passant par tous les points. */
  private lisser(pts: { x: number; y: number }[]): string {
    if (pts.length === 0) return "";
    if (pts.length === 1) return `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    let d = `M${pts[0].x.toFixed(1)},${pts[0].y.toFixed(1)}`;
    for (let i = 0; i < pts.length - 1; i++) {
      const p0 = pts[Math.max(0, i - 1)];
      const p1 = pts[i];
      const p2 = pts[i + 1];
      const p3 = pts[Math.min(pts.length - 1, i + 2)];
      const c1x = p1.x + (p2.x - p0.x) / 6;
      const c1y = p1.y + (p2.y - p0.y) / 6;
      const c2x = p2.x - (p3.x - p1.x) / 6;
      const c2y = p2.y - (p3.y - p1.y) / 6;
      d += ` C${c1x.toFixed(1)},${c1y.toFixed(1)} ${c2x.toFixed(1)},${c2y.toFixed(1)} ${p2.x.toFixed(1)},${p2.y.toFixed(1)}`;
    }
    return d;
  }

  /** Graphique 2 : donut des charges par poste (2 premiers chiffres du compte). */
  private calculerChargesPostes(lignesCR: any[]): void {
    const parPoste = new Map<string, { montant: number; libelle: string }>();
    let total = 0;
    for (const l of lignesCR) {
      const code = String(l.code ?? "");
      if (code[0] !== "6") continue;
      const g = code.slice(0, 2);
      const cur = parPoste.get(g) ?? { montant: 0, libelle: this.POSTES[g] ?? l.libelle ?? g };
      cur.montant += Number(l.montant ?? 0);
      parPoste.set(g, cur);
      total += Number(l.montant ?? 0);
    }
    const postes = [...parPoste.entries()]
      .map(([code, v], i) => ({ code, libelle: v.libelle, montant: v.montant, pct: total ? (v.montant / total) * 100 : 0, couleur: this.PALETTE[i % this.PALETTE.length] }))
      .filter((p) => p.montant > 0)
      .sort((a, b) => b.montant - a.montant);
    this.chargesPostes = postes;
    const C = 2 * Math.PI * 50;
    let offset = 0;
    this.segmentsDonut = postes.map((p) => {
      const dash = `${(p.pct / 100) * C} ${C}`;
      const seg = { couleur: p.couleur, dash, offset: -offset, code: p.code, libelle: p.libelle, montant: p.montant, pct: p.pct };
      offset += (p.pct / 100) * C;
      return seg;
    });
  }

  /** Graphique 3 : barres groupées CA / charges / résultat, exercice N vs N-1. */
  private calculerBarresComparaison(etats: any[]): void {
    if (!etats.length) { this.barres = []; return; }
    const n = etats[0];
    const n1 = etats[1] ?? null;
    this.anneeN = n.annee;
    this.anneeN1 = n1?.annee ?? 0;
    const lignes = [
      { label: "CA", vN: n.totalProduits ?? 0, vN1: n1?.totalProduits ?? 0 },
      { label: "Charges", vN: n.totalCharges ?? 0, vN1: n1?.totalCharges ?? 0 },
      { label: "Résultat", vN: n.resultat ?? 0, vN1: n1?.resultat ?? 0 },
    ];
    const maxAbs = Math.max(1, ...lignes.flatMap((l) => [Math.abs(l.vN), Math.abs(l.vN1)]));
    const yZero = 200;
    this.yZeroComp = yZero;
    const echelle = 170 / maxAbs;
    this.barres = lignes.map((l, i) => {
      const xCentre = 90 + i * 200;
      const hN = Math.abs(l.vN) * echelle;
      const hN1 = Math.abs(l.vN1) * echelle;
      return {
        label: l.label,
        xCentre,
        xN: xCentre - 42,
        xN1: xCentre + 6,
        yN: l.vN >= 0 ? yZero - hN : yZero,
        yN1: l.vN1 >= 0 ? yZero - hN1 : yZero,
        hN,
        hN1,
        vN: l.vN,
        vN1: l.vN1,
      };
    });
  }
}
