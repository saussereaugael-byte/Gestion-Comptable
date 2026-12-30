import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/** Tranche du barème IS : un taux, un plafond de bénéfice pour ce taux, un seuil de CA HT max. */
export interface TrancheIS {
  ordre: number;
  seuilCaHtMax: number | null; // CA HT max pour entrer dans la tranche (null = sans limite)
  taux: number; // % d'IS
  plafondBenefice: number | null; // bénéfice max à ce taux (null = illimité)
}

/**
 * Barème légal IS en vigueur par défaut (2025/2026) — utilisé si aucune tranche
 * en table ne couvre l'année demandée. Paramètre LÉGAL national (pas par société).
 */
export const TRANCHES_IS_DEFAUT: TrancheIS[] = [
  { ordre: 1, seuilCaHtMax: 10695000, taux: 15, plafondBenefice: 42500 }, // PME : 15 % jusqu'à 42 500 € si CA HT < 10 695 000 €
  { ordre: 2, seuilCaHtMax: null, taux: 25, plafondBenefice: null }, // taux normal 25 %
];

/** Tranches IS effectives pour une année : dernières tranches en table avec anneeApplication <= annee. */
export async function tranchesISPourAnnee(annee: number): Promise<TrancheIS[]> {
  const lignes = await prisma.trancheIS.findMany({
    where: { anneeApplication: { lte: annee } },
    orderBy: [{ anneeApplication: "desc" }, { ordre: "asc" }],
  });
  const parAnnee = new Map<number, TrancheIS[]>();
  for (const l of lignes) {
    const t = (parAnnee.get(l.anneeApplication) ?? []);
    t.push({ ordre: l.ordre, seuilCaHtMax: l.seuilCaHtMax, taux: l.taux, plafondBenefice: l.plafondBenefice });
    parAnnee.set(l.anneeApplication, t);
  }
  const anneeCouverte = [...parAnnee.keys()].sort((a, b) => b - a)[0];
  return anneeCouverte !== undefined ? parAnnee.get(anneeCouverte)! : TRANCHES_IS_DEFAUT;
}

/** Remplace toutes les tranches d'une année d'application (upsert par ordre). */
export async function definirTranchesIS(anneeApplication: number, tranches: TrancheIS[]): Promise<void> {
  await prisma.trancheIS.deleteMany({ where: { anneeApplication } });
  for (const t of tranches) {
    await prisma.trancheIS.create({
      data: {
        anneeApplication,
        ordre: t.ordre,
        seuilCaHtMax: t.seuilCaHtMax,
        taux: t.taux,
        plafondBenefice: t.plafondBenefice,
      },
    });
  }
}

/**
 * IS dû sur un résultat bénéficiaire pour une année, selon le barème (tranches) :
 * on entre dans la 1ʳᵉ tranche dont le seuil de CA HT est respecté, le taux s'applique
 * jusqu'à son plafond de bénéfice, le reliquat passe à la tranche suivante.
 */
export function calculIS(resultat: number, caHT: number, tranches: TrancheIS[] = TRANCHES_IS_DEFAUT): number {
  if (resultat <= 0) return 0;
  const round2 = (v: number) => Math.round(v * 100) / 100;
  const triees = [...tranches].sort((a, b) => a.ordre - b.ordre);
  const premiere = triees.find((t) => t.seuilCaHtMax === null || caHT < t.seuilCaHtMax);
  if (!premiere) return round2(resultat * (triees[triees.length - 1]?.taux ?? 25) / 100);
  let impot = 0;
  let reste = resultat;
  let courante: TrancheIS | undefined = premiere;
  while (reste > 0 && courante) {
    const plafond = courante.plafondBenefice ?? reste;
    const part = Math.min(reste, plafond);
    impot += part * (courante.taux / 100);
    reste -= part;
    courante = triees.find((t) => t.ordre > courante!.ordre && (t.seuilCaHtMax === null || caHT < t.seuilCaHtMax));
  }
  return round2(impot);
}
