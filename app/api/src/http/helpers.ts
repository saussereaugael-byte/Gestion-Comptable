import { SAISONS_PDF, SaisonPdf } from "../services/pdf.service";

/**
 * Helpers partagés et constantes référentielles — chantier 4, étape 0
 * (docs/plan-decoupage-server.md). Centralise les fonctions utilitaires et constantes
 * utilisées par plusieurs domaines, pour que les futurs routeurs (routes/) les importent
 * ici au lieu de les redéfinir. Déplacés à l'identique depuis server.ts (comportement inchangé).
 *
 * Note : les helpers dépendant de prisma (exerciceDeLaSociete, gardeCleIA, infosSocietePdf,
 * anneesExport, exigeExerciceDeLaSociete, sectionBilanPdf) et les helpers PDF à caractères
 * spéciaux (fmtEurPdf, fmtPctPdf) sont extraits dans un incrément suivant, pour limiter le
 * risque de cette première étape.
 */

// Constantes référentielles (référentiel société).
export const TYPES_SOCIETE = ["NUMERIQUE", "SCI"];
export const REGIMES_FISCAUX = ["IS", "IR"];
export const REGIMES_TVA = ["REEL_NORMAL", "REEL_SIMPLIFIE", "FRANCHISE", "NON_ASSUJETTI"];

/** TRV-05 : tranche d'ancienneté d'une créance/dette (aging), en jours. */
export function trancheAnciennete(jours: number): string {
  if (jours <= 30) return "0-30";
  if (jours <= 60) return "31-60";
  if (jours <= 90) return "61-90";
  return ">90";
}

/** HIS-05 : thème saisonnier demandé sur un export PDF (hiver|printemps|ete|automne), sinon undefined. */
export function themeRequete(req: { query: Record<string, unknown> }): string | undefined {
  return SAISONS_PDF.includes(String(req.query.theme) as SaisonPdf) ? String(req.query.theme) : undefined;
}
