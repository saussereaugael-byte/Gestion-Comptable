import { Response } from "express";
import { prisma } from "./prisma";
import { AuthRequest } from "../auth";
import { aCleIA } from "../services/ia.service";
import { SAISONS_PDF, SaisonPdf } from "../services/pdf.service";

/**
 * Helpers partagés et constantes référentielles — chantier 4 (docs/plan-decoupage-server.md).
 * Centralise les fonctions utilitaires et constantes utilisées par plusieurs domaines, pour que
 * les futurs routeurs (routes/) les importent ici au lieu de les redéfinir.
 * Déplacés à l'identique depuis server.ts (comportement inchangé) ; seuls les types de
 * paramètres `res` sont typés via `Response` (équivalent à `express.Response`, sans effet runtime).
 *
 * Reste à extraire (incréments suivants) : le cluster PDF `sectionBilanPdf` / `fmtEurPdf` /
 * `fmtPctPdf` (contient des espaces insécables U+202F — à déplacer avec le routeur exports,
 * en préservant les octets) et les middlewares globaux (`http/middlewares.ts`).
 */

// ---------- Constantes référentielles (référentiel société) ----------
export const TYPES_SOCIETE = ["NUMERIQUE", "SCI"];
export const REGIMES_FISCAUX = ["IS", "IR"];
export const REGIMES_TVA = ["REEL_NORMAL", "REEL_SIMPLIFIE", "FRANCHISE", "NON_ASSUJETTI"];

// ---------- Helpers métier purs ----------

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

// ---------- Helpers d'appartenance à la société (isolation multi-sociétés) ----------

/** Retourne l'exercice s'il appartient à la société, sinon null. */
export async function exerciceDeLaSociete(exerciceId: number, societeId: number) {
  const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  return ex && ex.societeId === societeId ? ex : null;
}

/** Répond 403 si l'exercice n'appartient pas à la société ; retourne false dans ce cas, true sinon. */
export async function exigeExerciceDeLaSociete(exerciceId: number, societeId: number, res: any): Promise<boolean> {
  if (!(await exerciceDeLaSociete(exerciceId, societeId))) {
    res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    return false;
  }
  return true;
}

// ---------- Helpers IA / configuration ----------

/** DOC-07 / CFG-02 : bloque (422) les appels à la puce IA si la clé IA est requise et absente. */
export async function gardeCleIA(req: AuthRequest, res: Response): Promise<boolean> {
  const societe = await prisma.societe.findUnique({ where: { id: req.user!.societeId } });
  if (societe?.cleIaBloquante && !(await aCleIA(req.user!.societeId))) {
    res.status(422).json({ code: "CLE_IA_MANQUANTE", message: "Clé API IA non configurée (CFG-02) et mode bloquant actif — configurez la clé IA dans Configuration" });
    return false;
  }
  return true;
}

// ---------- Helpers exports PDF (HIS-05) ----------

/** Infos société pour l'encart PDF (dénomination, SIREN, adresse, n° de TVA déduit du SIREN). */
export async function infosSocietePdf(societeId: number) {
  const societe = await prisma.societe.findUniqueOrThrow({ where: { id: societeId } });
  const siren = societe.siren ?? "";
  const cleTva = siren ? String((12 + (3 * (Number(siren) % 97))) % 97).padStart(2, "0") : "";
  return {
    societe,
    siren,
    bloc: { nom: societe.denomination, siren, adresse: societe.adresse ?? undefined, tva: cleTva ? `FR${cleTva}${siren}` : undefined },
  };
}

/** Années à exporter : `annees` explicite, sinon année de la page (filtre `annee` ou exercice) + N-1. */
export async function anneesExport(req: { query: Record<string, unknown> }, exerciceId: number): Promise<number[]> {
  const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } });
  const anneePage = req.query.annee && Number.isFinite(Number(req.query.annee)) ? Number(req.query.annee) : ex.annee;
  const liste = String(req.query.annees ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.length > 0)
    .map(Number)
    .filter((n) => Number.isFinite(n));
  return liste.length ? liste : [anneePage, anneePage - 1];
}
