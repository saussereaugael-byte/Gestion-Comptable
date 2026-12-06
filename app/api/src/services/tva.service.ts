import { PrismaClient } from "@prisma/client";
import { audit } from "./compta.service";

const prisma = new PrismaClient();

/**
 * TVA activable / désactivable + déclarations (SFD §6.7, TVA-01…06).
 * Propagation de bout en bout (TVA-06) : le régime de la société pilote la
 * saisie, les factures (FE), les déclarations (CA3/CA12) et l'EDI (EDI-09).
 */

export const REGIMES_TVA = ["REEL_NORMAL", "REEL_SIMPLIFIE", "FRANCHISE", "NON_ASSUJETTI"] as const;
export type RegimeTva = (typeof REGIMES_TVA)[number];

export const TVA_INACTIVE = (r: string) => r === "FRANCHISE" || r === "NON_ASSUJETTI";

export const MENTION_TVA_OFF =
  "TVA non applicable, art. 293 B du CGI"; // franchise en base (TVA-02)

export async function parametreTva(societeId: number) {
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: societeId } });
  return {
    regime: s.regimeTva as RegimeTva,
    dateEffet: s.tvaDateEffet ?? s.dateOuvertureExercice,
    actif: !TVA_INACTIVE(s.regimeTva),
    mentionFacture: TVA_INACTIVE(s.regimeTva) ? MENTION_TVA_OFF : null,
  };
}

/** TVA-01/03 : (ré)activation avec prise d'effet à la date choisie. */
export async function setParametreTva(
  societeId: number,
  regime: string,
  dateEffet: string,
  utilisateurId?: number
) {
  if (!REGIMES_TVA.includes(regime as RegimeTva)) throw new Error("Régime TVA inconnu");
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(dateEffet)) throw new Error("dateEffet JJ/MM/AAAA requise");
  const s = await prisma.societe.update({
    where: { id: societeId },
    data: { regimeTva: regime, tvaDateEffet: dateEffet },
  });
  await audit(utilisateurId, "PARAM_TVA", `regime:${regime} effet:${dateEffet}`);
  return parametreTva(societeId);
}

/** TVA-04 : type de déclaration selon le régime. */
export function typeDeclaration(regime: string, periode: string): "CA3" | "CA12" {
  if (regime === "REEL_SIMPLIFIE") return "CA12";
  return /^\d{4}$/.test(periode) ? "CA12" : "CA3"; // réel normal : CA3 mensuelle/trimestrielle
}

/**
 * TVA-04 : calcul depuis la comptabilité (aucune ressaisie).
 * CA HT = comptes 70x (crédit - débit) ; TVA collectée 44571 ;
 * TVA déductible 44566 (ABS) + 44551 (immo) ; TVA-05 : acompte 4451, autoliquidation 44552.
 */
export async function calculerDeclaration(societeId: number, exerciceId: number, periode: string) {
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: societeId } });
  if (TVA_INACTIVE(s.regimeTva)) {
    throw Object.assign(
      new Error("TVA non applicable, art. 293 B du CGI (franchise en base / non assujetti) : aucune déclaration générée (TVA-02, EDI-09)"),
      { status: 422 }
    );
  }
  const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  if (!ex || ex.societeId !== societeId) throw Object.assign(new Error("Exercice introuvable"), { status: 404 });
  if (!/^(\d{4}(-\d{2})?)$/.test(periode)) throw Object.assign(new Error("periode AAAA ou AAAA-MM requise"), { status: 400 });

  const annee = Number(periode.slice(0, 4));
  if (ex.annee !== annee) throw Object.assign(new Error("Période hors exercice"), { status: 422 });

  const lignes = await prisma.ligneEcriture.findMany({
    where: {
      ecriture: { exerciceId, statut: "VALIDEE", date: { startsWith: periode.length === 4 ? String(annee) : undefined } },
      compte: { code: { startsWith: periode.length === 4 ? "" : "" } },
    },
    include: { compte: true, ecriture: true },
  });
  // filtre période sur la date JJ/MM/AAAA
  const dansPeriode = lignes.filter((l) => {
    const a = Number(l.ecriture.date.slice(6, 10));
    if (a !== annee) return false;
    if (periode.length === 7) return l.ecriture.date.slice(3, 5) === periode.slice(5, 7);
    return true;
  });

  const solde = (codes: string[], sens: "debit" | "credit") =>
    dansPeriode
      .filter((l) => codes.some((c) => l.compte.code === c || l.compte.code.startsWith(c)))
      .reduce((acc, l) => acc + (sens === "debit" ? l.debit - l.credit : l.credit - l.debit), 0);

  const caHt = solde(["70"], "credit");
  const tvaCollectee = solde(["44571"], "credit");
  const tvaDeductible = solde(["44566", "44551"], "debit");
  const acompte = solde(["4451"], "debit"); // TVA-05 : acomptes versés
  const autoliquidation = solde(["44552"], "debit"); // TVA-05 : autoliquidation
  const tvaDue = Math.max(0, tvaCollectee - tvaDeductible);
  const creditTva = Math.max(0, tvaDeductible - tvaCollectee);
  const soldeAPayer = Math.max(0, tvaDue - acompte);

  const type = typeDeclaration(s.regimeTva, periode);
  const detail = {
    periode,
    regime: s.regimeTva,
    lignes: {
      caHt: { compte: "70x", montant: caHt },
      tvaCollectee: { compte: "44571", montant: tvaCollectee },
      tvaDeductibleAbs: { compte: "44566", montant: solde(["44566"], "debit") },
      tvaDeductibleImmo: { compte: "44551", montant: solde(["44551"], "debit") },
      autoliquidation: { compte: "44552", montant: autoliquidation },
      acompteVerse: { compte: "4451", montant: acompte },
    },
    tvaDue,
    creditTva,
    soldeAPayer,
  };

  const d = await prisma.declarationTva.upsert({
    where: { exerciceId_periode: { exerciceId, periode } },
    update: { caHt, tvaCollectee, tvaDeductible, tvaDue, creditTva, acompte, solde: soldeAPayer, detail: JSON.stringify(detail), type },
    create: {
      societeId, exerciceId, periode, type,
      caHt, tvaCollectee, tvaDeductible, tvaDue, creditTva, acompte, solde: soldeAPayer,
      detail: JSON.stringify(detail),
    },
  });
  return d;
}

export async function validerDeclaration(societeId: number, id: number, utilisateurId?: number) {
  const d = await prisma.declarationTva.findUnique({ where: { id } });
  if (!d || d.societeId !== societeId) throw Object.assign(new Error("Déclaration introuvable"), { status: 404 });
  const maj = await prisma.declarationTva.update({ where: { id }, data: { statut: "VALIDEE" } });
  await audit(utilisateurId, "VALIDATION_TVA", `declaration:${id} periode:${d.periode}`);
  return maj;
}

export async function listerDeclarations(societeId: number, exerciceId?: number) {
  return prisma.declarationTva.findMany({
    where: { societeId, ...(exerciceId ? { exerciceId } : {}) },
    orderBy: [{ periode: "desc" }, { id: "desc" }],
  });
}
