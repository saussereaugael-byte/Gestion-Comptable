import { PrismaClient } from "@prisma/client";
import { creerEcriture, LigneInput } from "./compta.service";

const prisma = new PrismaClient();

/**
 * Suggestion d'affectation (MVP : déterministe, fondée sur les règles de la société
 * + un mock « IA » par mots-clés ; la vraie IA sera branchée via la clé API en Configuration).
 */
export async function suggestionPourFlux(fluxId: number, societeId: number): Promise<{ lignes: LigneInput[]; source: string; rule: string }> {
  const flux = await prisma.fluxBancaire.findUnique({ where: { id: fluxId } });
  if (!flux || flux.societeId !== societeId) throw new Error("Flux introuvable");

  const regles = await prisma.regleAffectation.findMany({ where: { societeId, actif: true } });
  const lib = flux.libelle.toUpperCase();

  // 1. Règles enregistrées (critère libelle_contient)
  for (const r of regles) {
    if (r.critere === "libelle_contient" && lib.includes(r.valeur.toUpperCase())) {
      const lignes: LigneInput[] = [
        { compteCode: r.compteCode, libelle: flux.libelle, debit: Math.abs(flux.montant), credit: 0 },
        { compteCode: "512", libelle: "Banque", debit: 0, credit: Math.abs(flux.montant) },
      ];
      return { lignes, source: "REGLE", rule: r.nom };
    }
  }

  // 2. Mock IA par mots-clés (remplacé par l'appel API IA en production)
  const motsCles: [RegExp, string, string][] = [
    [/ABONNEMENT|SAAS|LOGICIEL/i, "6511", "Redevance informatique (mock IA)"],
    [/ASSURANCE|PRIME/i, "616", "Prime d'assurance (mock IA)"],
    [/FRAIS BANCAIRE|COMMISSION/i, "627", "Services bancaires (mock IA)"],
    [/TELECOM|INTERNET/i, "6155", "Fournitures d'entretien (mock IA)"],
    [/HONORAIRE|COMPTABLE|NOTAIRE/i, "6226", "Honoraires (mock IA)"],
    [/VIREMENT RECU|VIR INST/i, "411", "Client (mock IA)"],
  ];
  for (const [re, compte, label] of motsCles) {
    if (re.test(flux.libelle)) {
      const lignes: LigneInput[] =
        flux.montant < 0
          ? [
              { compteCode: compte, libelle: flux.libelle, debit: Math.abs(flux.montant), credit: 0 },
              { compteCode: "512", libelle: "Banque", debit: 0, credit: Math.abs(flux.montant) },
            ]
          : [
              { compteCode: "512", libelle: "Banque", debit: Math.abs(flux.montant), credit: 0 },
              { compteCode: compte, auxiliaire: compte === "411" ? "411CLIENT" : undefined, libelle: flux.libelle, debit: 0, credit: Math.abs(flux.montant) },
            ];
      return { lignes, source: "IA_MOCK", rule: label };
    }
  }

  // 3. Défaut : compte d'attente
  const lignes: LigneInput[] = [
    { compteCode: "471", libelle: flux.libelle + " (en attente de qualification)", debit: Math.abs(flux.montant), credit: 0 },
    { compteCode: "512", libelle: "Banque", debit: 0, credit: Math.abs(flux.montant) },
  ];
  return { lignes, source: "ATTENTE", rule: "Aucune règle ni mot-clé reconnu — compte d'attente 471" };
}

export async function affecterFlux(fluxId: number, societeId: number, exerciceId: number, lignes: LigneInput[], utilisateurId: number) {
  const flux = await prisma.fluxBancaire.findUnique({ where: { id: fluxId } });
  if (!flux || flux.societeId !== societeId) throw new Error("Flux introuvable");
  if (flux.statut === "AFFECTE") throw new Error("Flux déjà affecté");

  const ecriture = await creerEcriture(
    exerciceId,
    {
      journalCode: "BQ",
      date: flux.date,
      libelle: flux.libelle,
      origine: "BANQUE",
      lignes,
    },
    utilisateurId
  );

  const updated = await prisma.fluxBancaire.update({
    where: { id: fluxId },
    data: { statut: "AFFECTE", ecritureId: ecriture.id },
  });
  return { flux: updated, ecriture };
}

export async function validerSelection(societeId: number, exerciceId: number, ids: number[], utilisateurId: number) {
  const results = [];
  for (const id of ids) {
    const flux = await prisma.fluxBancaire.findUnique({ where: { id } });
    if (!flux || flux.societeId !== societeId || flux.statut === "AFFECTE") continue;
    const sug = flux.suggestion
      ? JSON.parse(flux.suggestion)
      : await suggestionPourFlux(id, societeId);
    const r = await affecterFlux(id, societeId, exerciceId, sug.lignes, utilisateurId);
    results.push({ fluxId: id, ecritureId: r.ecriture.id, source: sug.source });
  }
  return { valides: results.length, details: results };
}

export async function enregistrerSuggestion(fluxId: number, societeId: number): Promise<any> {
  const sug = await suggestionPourFlux(fluxId, societeId);
  await prisma.fluxBancaire.update({
    where: { id: fluxId },
    data: { suggestion: JSON.stringify(sug) },
  });
  return sug;
}
