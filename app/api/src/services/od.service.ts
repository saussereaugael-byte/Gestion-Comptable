import { PrismaClient } from "@prisma/client";
import { creerEcriture, LigneInput, audit } from "./compta.service";

const prisma = new PrismaClient();

export interface ModeleODInput {
  nom: string;
  frequence?: string;
  prochaineDate: string;
  journalCode?: string;
  lignes: LigneInput[];
}

const FREQUENCES: Record<string, number> = {
  MENSUELLE: 1,
  TRIMESTRIELLE: 3,
  SEMESTRIELLE: 6,
  ANNUELLE: 12,
};

function ajouteMois(date: string, mois: number): string {
  const [j, m, a] = date.split("/").map(Number);
  const d = new Date(a, m - 1 + mois, j);
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function aujourdhui(): string {
  const d = new Date();
  return `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
}

function parseDate(d: string): number {
  const [j, m, a] = d.split("/").map(Number);
  return (a || 0) * 10000 + (m || 0) * 100 + (j || 0);
}

export async function creerModele(societeId: number, input: ModeleODInput) {
  if (!input.nom || !input.prochaineDate || !Array.isArray(input.lignes) || input.lignes.length === 0) {
    throw new Error("nom, prochaineDate et lignes requis");
  }
  if (!FREQUENCES[input.frequence ?? "MENSUELLE"]) throw new Error("Fréquence inconnue (MENSUELLE | TRIMESTRIELLE | SEMESTRIELLE | ANNUELLE)");
  return prisma.modeleOD.create({
    data: {
      societeId,
      nom: input.nom,
      frequence: input.frequence ?? "MENSUELLE",
      prochaineDate: input.prochaineDate,
      journalCode: input.journalCode ?? "OD",
      lignes: JSON.stringify(input.lignes),
    },
  });
}

export async function listerModeles(societeId: number) {
  return prisma.modeleOD.findMany({ where: { societeId }, orderBy: { id: "asc" } });
}

export async function modeleDeLaSociete(id: number, societeId: number) {
  const m = await prisma.modeleOD.findUnique({ where: { id } });
  return m && m.societeId === societeId ? m : null;
}

export async function supprimerModele(id: number, societeId: number, utilisateurId?: number) {
  const m = await modeleDeLaSociete(id, societeId);
  if (!m) throw new Error("Modèle introuvable");
  await prisma.modeleOD.delete({ where: { id } });
  await audit(utilisateurId, "SUPPRESSION_MODELE_OD", `modele:${id}`);
}

/**
 * OD-02 : génère une écriture BROUILLARD à partir du modèle (modifiable avant
 * validation), à la date demandée (défaut : prochaineDate), puis avance la date.
 */
export async function genererDepuisModele(id: number, societeId: number, exerciceId: number, utilisateurId?: number, date?: string) {
  const m = await modeleDeLaSociete(id, societeId);
  if (!m) throw new Error("Modèle introuvable");
  if (!m.actif) throw new Error("Modèle inactif");
  const lignes: LigneInput[] = JSON.parse(m.lignes);
  const dateGen = date ?? m.prochaineDate;
  const e = await creerEcriture(
    exerciceId,
    {
      journalCode: m.journalCode,
      date: dateGen,
      libelle: `${m.nom} (générée automatiquement — modifiable avant validation)`,
      origine: "OD",
      lignes,
    },
    utilisateurId
  );
  const prochaine = ajouteMois(m.prochaineDate, FREQUENCES[m.frequence]);
  await prisma.modeleOD.update({ where: { id }, data: { prochaineDate: prochaine } });
  await audit(utilisateurId, "GENERATION_OD_MODELE", `modele:${id} -> ecriture:${e.id}`);
  return { ecriture: e, prochaineDate: prochaine };
}

/** Génère toutes les OD récurrentes dues (tâche planifiée / bouton « Exécuter les OD dues »). */
export async function executerModelesDus(societeId: number, exerciceId: number, utilisateurId?: number) {
  const today = parseDate(aujourdhui());
  const dus = (await listerModeles(societeId)).filter((m) => m.actif && parseDate(m.prochaineDate) <= today);
  const generees = [];
  for (const m of dus) {
    generees.push(await genererDepuisModele(m.id, societeId, exerciceId, utilisateurId));
  }
  return { generees: generees.length, details: generees.map((g) => g.ecriture.id) };
}

// ---------- OD-03 : OD de régularisation guidées ----------

export const REGULARISATIONS: Record<string, { libelle: string; comptes: string[] }> = {
  CCA: { libelle: "Charges constatées d'avance (486)", comptes: ["486", "6xx charge concernée"] },
  PCA: { libelle: "Produits constatés d'avance (487)", comptes: ["487", "7xx produit concerné"] },
  FNP: { libelle: "Factures non parvenues (4181)", comptes: ["4181", "6xx charge / 44x TVA"] },
  FAE: { libelle: "Factures à établir (4187)", comptes: ["4187", "7xx produit / 44x TVA"] },
  TVA: { libelle: "Régularisation de TVA (4458)", comptes: ["4458", "445x TVA"] },
};

/**
 * OD-03 : crée une OD de régularisation guidée (brouillard, modifiable avant
 * validation). Si aucune ligne n'est fournie, le guidage renvoie les comptes attendus.
 */
export async function odRegularisation(
  societeId: number,
  exerciceId: number,
  type: string,
  lignes: LigneInput[] | undefined,
  utilisateurId?: number,
  date?: string
) {
  const def = REGULARISATIONS[type];
  if (!def) {
    throw new Error(`Type de régularisation inconnu (${Object.keys(REGULARISATIONS).join(" | ")})`);
  }
  if (!lignes || lignes.length === 0) {
    throw new Error(`Lignes requises pour ${def.libelle} — comptes attendus : ${def.comptes.join(", ")}`);
  }
  const e = await creerEcriture(
    exerciceId,
    {
      journalCode: "OD",
      date: date ?? aujourdhui(),
      libelle: `Régularisation guidée — ${def.libelle}`,
      origine: "OD",
      lignes,
    },
    utilisateurId
  );
  await audit(utilisateurId, "OD_REGULARISATION", `ecriture:${e.id} type:${type}`);
  return e;
}

// ---------- OD-05 : puce IA à la demande sur le formulaire OD ----------

const MOTS_OD: [RegExp, LigneInput[], string][] = [
  [/SALAIRE|PAIE/i, [
    { compteCode: "6411", libelle: "Salaires", debit: 1, credit: 0 },
    { compteCode: "421", libelle: "Personnel — rémunérations dues", debit: 0, credit: 1 },
  ], "Salaires (mock IA : 6411 / 421)"],
  [/AMORTISSEMENT|DOTATION/i, [
    { compteCode: "6811", libelle: "Dotation aux amortissements", debit: 1, credit: 0 },
    { compteCode: "281", libelle: "Amortissements des immobilisations", debit: 0, credit: 1 },
  ], "Dotation aux amortissements (mock IA : 6811 / 281)"],
  [/LOYER/i, [
    { compteCode: "613", libelle: "Loyers", debit: 1, credit: 0 },
    { compteCode: "512", libelle: "Banque", debit: 0, credit: 1 },
  ], "Loyer (mock IA : 613 / 512)"],
  [/COTISATIONS|SOCIAL/i, [
    { compteCode: "645", libelle: "Cotisations sociales", debit: 1, credit: 0 },
    { compteCode: "431", libelle: "Sécurité sociale", debit: 0, credit: 1 },
  ], "Cotisations sociales (mock IA : 645 / 431)"],
];

/** OD-05 : suggestion de lignes pour un formulaire OD — déclenchée par la puce IA, jamais automatique. */
export function suggestionOD(libelle: string, montant?: number): { lignes: LigneInput[]; source: string; rule: string } {
  for (const [re, lignes, label] of MOTS_OD) {
    if (re.test(libelle)) {
      const m = montant ?? 1;
      return {
        source: "IA_MOCK",
        rule: label,
        lignes: lignes.map((l) => ({ ...l, debit: l.debit * m, credit: l.credit * m, libelle: `${l.libelle} — ${libelle}` })),
      };
    }
  }
  return {
    source: "ATTENTE",
    rule: "Aucun mot-clé reconnu — à compléter manuellement",
    lignes: [
      { compteCode: "471", libelle: `${libelle} (en attente de qualification)`, debit: montant ?? 0, credit: 0 },
      { compteCode: "512", libelle: "Banque", debit: 0, credit: montant ?? 0 },
    ],
  };
}
