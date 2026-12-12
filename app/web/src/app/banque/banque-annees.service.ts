import { Injectable } from "@angular/core";
import { BehaviorSubject, Observable } from "rxjs";
import { tap } from "rxjs/operators";
import { ApiService } from "../api.service";

export interface AnneesConnecteur {
  annees: number[];
  plusAncienne: number | null;
}

const CLE_STOCKAGE = "compta_banque_annees_SHINE";

/**
 * BAN-18 : années réellement disponibles chez le connecteur Studio Shine, historisées
 * hors du composant Banque (détruit/recréé à chaque navigation) pour rester disponibles
 * dans le filtre « Année à charger » même si l'utilisateur a changé d'écran pendant
 * le chargement, et après rechargement de la page (persistance localStorage).
 */
@Injectable({ providedIn: "root" })
export class BanqueAnneesService {
  private readonly etat$ = new BehaviorSubject<AnneesConnecteur>(this.lireStockage());

  constructor(private api: ApiService) {}

  /** Années disponibles chez le connecteur, triées croissant (liste du filtre). */
  get anneesDisponibles(): number[] {
    return this.etat$.value.annees;
  }

  get plusAncienne(): number | null {
    return this.etat$.value.plusAncienne;
  }

  /** Flux des années disponibles (réactif) pour les écrans abonnés. */
  get anneesDisponibles$(): Observable<AnneesConnecteur> {
    return this.etat$.asObservable();
  }

  /**
   * Lance la récupération des années via le connecteur (loupe, lecture seule) et
   * historise le résultat dès réception — y compris si l'écran Banque a été quitté.
   */
  charger(fournisseur = "SHINE"): Observable<any> {
    return this.api.anneesDisponiblesBanque(fournisseur).pipe(
      tap((r: any) => {
        const annees = (r.annees ?? []).slice().sort((a: number, b: number) => a - b);
        this.definir(annees, r.plusAncienne ?? null);
      })
    );
  }

  definir(annees: number[], plusAncienne: number | null): void {
    this.etat$.next({ annees, plusAncienne });
    try {
      localStorage.setItem(CLE_STOCKAGE, JSON.stringify({ annees, plusAncienne } satisfies AnneesConnecteur));
    } catch {
      // stockage indisponible (navigation privée…) : on garde l'historique en mémoire
    }
  }

  private lireStockage(): AnneesConnecteur {
    try {
      const brut = localStorage.getItem(CLE_STOCKAGE);
      if (!brut) return { annees: [], plusAncienne: null };
      const p = JSON.parse(brut);
      return {
        annees: Array.isArray(p?.annees) ? p.annees.filter((a: unknown) => Number.isFinite(a)).map(Number) : [],
        plusAncienne: Number.isFinite(p?.plusAncienne) ? Number(p.plusAncienne) : null,
      };
    } catch {
      return { annees: [], plusAncienne: null };
    }
  }
}
