import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * JUS — SFD §6.14 (JUS-10/11, RG9) + v1.11 (JUS-26/27/28) + v1.12 (JUS-16/17).
 *
 * RG9 : `Ecriture.statutJustification` recalculé à chaque rattachement/détachement/
 * suppression de pièce ET à chaque création/modification des lignes de l'écriture.
 *   - EXONEREE si journal != BQ (512/BQ),
 *     ou si une ligne impute le compte 455 (versement d'associé, détection auto JUS-26),
 *     ou si exonerationJustificatif = vrai (dérogation manuelle JUS-27) ;
 *   - JUSTIFIEE si au moins une pièce est rattachée (écriture, ligne via flux, ou justificatif commun) ;
 *   - NON_JUSTIFIEE sinon.
 * JUS-17 : une pièce rattachée volontairement à une écriture exonérée ne change pas l'état EXONEREE.
 */

export type StatutJustification = "JUSTIFIEE" | "NON_JUSTIFIEE" | "EXONEREE";

export async function recalculerStatutJustification(ecritureId: number): Promise<StatutJustification | null> {
  const e = await prisma.ecriture.findUnique({
    where: { id: ecritureId },
    include: {
      journal: true,
      lignes: { include: { compte: true } },
      pieces: true, // rattachement principal (Piece.ecritureId)
      piecesCom: true, // justificatif commun (PIECE_ECRITURE, JUS-20)
    },
  });
  if (!e) return null;

  let statut: StatutJustification;
  if (e.journal.code !== "BQ") {
    statut = "EXONEREE"; // OD et autres journaux (JUS-02)
  } else if (e.lignes.some((l) => l.compte.code.startsWith("455"))) {
    statut = "EXONEREE"; // JUS-26 : versement d'associé → compte courant 455
  } else if (e.exonerationJustificatif) {
    statut = "EXONEREE"; // JUS-27 : dérogation manuelle
  } else {
    const flux = await prisma.fluxBancaire.findFirst({ where: { ecritureId: e.id }, include: { pieces: true } });
    const nbPieces = e.pieces.length + e.piecesCom.length + (flux?.pieces.length ?? 0);
    statut = nbPieces > 0 ? "JUSTIFIEE" : "NON_JUSTIFIEE";
  }

  if (statut !== e.statutJustification) {
    await prisma.ecriture.update({ where: { id: e.id }, data: { statutJustification: statut } });
  }
  return statut;
}

/** Recalcule toutes les écritures impactées par une pièce (principale, flux lié, ou liaison PIECE_ECRITURE). */
export async function recalculerJustificationsPiece(pieceId: number): Promise<void> {
  const p = await prisma.piece.findUnique({ where: { id: pieceId }, include: { ecritures: true, flux: true } });
  if (!p) return;
  const ids = new Set<number>();
  if (p.ecritureId) ids.add(p.ecritureId);
  for (const e of p.ecritures) ids.add(e.id);
  if (p.flux?.ecritureId) ids.add(p.flux.ecritureId);
  for (const id of ids) await recalculerStatutJustification(id);
}

/** Recalcule l'écriture liée à un flux bancaire (après affectation/correction). */
export async function recalculerJustificationFlux(fluxId: number): Promise<void> {
  const f = await prisma.fluxBancaire.findUnique({ where: { id: fluxId } });
  if (f?.ecritureId) await recalculerStatutJustification(f.ecritureId);
}

/** JUS-32 : compteurs du tableau de bord — écritures 512 non justifiées (exonérées exclues) + pièces en attente de transmission. */
export async function compteursJustification(societeId: number, exerciceId?: number) {
  const whereEcriture = {
    exercice: { societeId },
    ...(exerciceId ? { exerciceId } : {}),
    statutJustification: "NON_JUSTIFIEE",
    journal: { code: "BQ" },
  } as const;
  const nonJustifiees = await prisma.ecriture.count({ where: whereEcriture });
  const aTransmettre = await prisma.lotTransmission.count({
    where: { societeId, statut: "A_TRANSMETTRE" },
  });
  return { nonJustifiees, aTransmettre };
}

/** JUS-33 : liste des écritures 512 NON_JUSTIFIEE d'un exercice (contrôle à la clôture). */
export async function nonJustifieesExercice(exerciceId: number): Promise<number> {
  return prisma.ecriture.count({
    where: { exerciceId, journal: { code: "BQ" }, statutJustification: "NON_JUSTIFIEE" },
  });
}
