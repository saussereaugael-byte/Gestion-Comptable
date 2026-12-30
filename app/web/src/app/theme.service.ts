import { Injectable } from "@angular/core";

/**
 * Visuels saisonniers : sélection automatique selon la date du jour
 * + switch manuel (choix persisté en localStorage).
 * Hiver (Iceberg) : 21/12 → 20/03 · Printemps : 20/03 → 21/06
 * Été : 21/06 → 23/09 · Automne : 23/09 → 21/12
 * Les 4 visuels sont conformes à la déclaration d'accessibilité (RGAA AA).
 */
export type Saison = "hiver" | "printemps" | "ete" | "automne";

export const SAISONS: { nom: Saison; label: string }[] = [
  { nom: "hiver", label: "Hiver (Iceberg)" },
  { nom: "printemps", label: "Printemps" },
  { nom: "ete", label: "Été" },
  { nom: "automne", label: "Automne" },
];

@Injectable({ providedIn: "root" })
export class ThemeService {
  private cle = "compta_theme";

  saisonDuJour(d: Date = new Date()): Saison {
    const m = d.getMonth() + 1;
    const j = d.getDate();
    if ((m === 12 && j >= 21) || (m <= 3 && j <= 20) || m === 1 || m === 2) return "hiver";
    if ((m === 3 && j >= 21) || (m === 4) || (m === 5) || (m === 6 && j <= 20)) return "printemps";
    if ((m === 6 && j >= 21) || m === 7 || m === 8 || (m === 9 && j <= 22)) return "ete";
    return "automne";
  }

  /** "auto" = saison du jour ; sinon thème choisi manuellement. */
  themeChoisi(): Saison | "auto" {
    const v = localStorage.getItem(this.cle);
    return v === "auto" || !v ? "auto" : (v as Saison);
  }

  appliquer(t: Saison | "auto"): Saison {
    const saison = t === "auto" ? this.saisonDuJour() : t;
    document.documentElement.dataset["theme"] = saison;
    return saison;
  }

  definir(t: Saison | "auto", persister = true): Saison {
    if (persister) localStorage.setItem(this.cle, t);
    return this.appliquer(t);
  }

  init(): Saison {
    return this.appliquer(this.themeChoisi());
  }

  /** Saison actuellement appliquée à l'interface (celle reproduite sur les exports PDF des États). */
  saisonActive(): Saison {
    const t = document.documentElement.dataset["theme"];
    return t === "printemps" || t === "ete" || t === "automne" || t === "hiver" ? t : this.saisonDuJour();
  }
}
