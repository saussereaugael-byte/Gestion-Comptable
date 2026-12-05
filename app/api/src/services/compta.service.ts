import { createHash } from "crypto";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export interface LigneInput {
  compteCode: string;
  auxiliaire?: string;
  libelle: string;
  debit: number;
  credit: number;
  analytique?: string;
}

export interface EcritureInput {
  journalCode: string;
  date: string; // JJ/MM/AAAA
  libelle: string;
  origine?: string;
  lignes: LigneInput[];
}

function empreinte(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

async function audit(utilisateurId: number | undefined, action: string, entite: string): Promise<void> {
  const dernier = await prisma.auditLog.findFirst({ orderBy: { id: "desc" } });
  const prev = dernier?.empreintePrecedente ?? "GENESIS";
  const h = empreinte(`${prev}|${utilisateurId ?? "?"}|${action}|${entite}|${new Date().toISOString()}`);
  await prisma.auditLog.create({
    data: { utilisateurId, action, entite, empreintePrecedente: h },
  });
}

export async function numeroEcriture(exerciceId: number, journalCode: string): Promise<string> {
  const count = await prisma.ecriture.count({ where: { exerciceId } });
  return `${journalCode}-${String(count + 1).padStart(5, "0")}`;
}

export async function creerEcriture(exerciceId: number, input: EcritureInput, utilisateurId?: number) {
  const exercice = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  if (!exercice) throw new Error("Exercice introuvable");
  if (exercice.verrouille) throw new Error("Exercice verrouillé");

  const totalDebit = input.lignes.reduce((s, l) => s + l.debit, 0);
  const totalCredit = input.lignes.reduce((s, l) => s + l.credit, 0);
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`Écriture déséquilibrée : débit ${totalDebit} ≠ crédit ${totalCredit}`);
  }
  for (const l of input.lignes) {
    if (l.debit < 0 || l.credit < 0 || (l.debit > 0 && l.credit > 0)) {
      throw new Error("Ligne invalide : un seul sens (débit ou crédit) positif");
    }
  }

  const journal = await prisma.journal.findFirst({ where: { code: input.journalCode } });
  if (!journal) throw new Error("Journal introuvable");

  const numero = await numeroEcriture(exerciceId, input.journalCode);
  const ecriture = await prisma.ecriture.create({
    data: {
      exerciceId,
      journalId: journal.id,
      numero,
      date: input.date,
      libelle: input.libelle,
      origine: input.origine ?? "MANUELLE",
      statut: "BROUILLARD",
      lignes: {
        create: await Promise.all(
          input.lignes.map(async (l) => {
            const compte = await prisma.compte.findUnique({
              where: { exerciceId_code: { exerciceId, code: l.compteCode } },
            });
            if (!compte) throw new Error(`Compte ${l.compteCode} inconnu dans le plan de l'exercice`);
            return {
              compteId: compte.id,
              auxiliaire: l.auxiliaire ?? null,
              libelle: l.libelle,
              debit: l.debit,
              credit: l.credit,
              analytique: l.analytique ?? null,
            };
          })
        ),
      },
    },
    include: { lignes: { include: { compte: true } }, journal: true },
  });
  await audit(utilisateurId, "CREATION_ECRITURE", `ecriture:${ecriture.id}`);
  return ecriture;
}

export async function validerEcriture(id: number, utilisateurId?: number) {
  const e = await prisma.ecriture.findUnique({ where: { id }, include: { lignes: true } });
  if (!e) throw new Error("Écriture introuvable");
  if (e.statut === "VALIDEE") throw new Error("Écriture déjà validée");
  if (e.statut === "ANNULEE") throw new Error("Écriture annulée");
  const totalDebit = e.lignes.reduce((s, l) => s + l.debit, 0);
  const totalCredit = e.lignes.reduce((s, l) => s + l.credit, 0);
  if (Math.abs(totalDebit - totalCredit) > 0.005) throw new Error("Écriture déséquilibrée : validation refusée");

  // empreinte chaînée sur l'écriture validée
  const dernier = await prisma.auditLog.findFirst({ orderBy: { id: "desc" } });
  const prev = dernier?.empreintePrecedente ?? "GENESIS";
  const h = empreinte(`${prev}|validation|ecriture:${id}|${JSON.stringify(e.lignes.map((l) => [l.compteId, l.debit, l.credit]))}`);

  const updated = await prisma.ecriture.update({
    where: { id },
    data: { statut: "VALIDEE", empreinte: h },
    include: { lignes: { include: { compte: true } }, journal: true },
  });
  await audit(utilisateurId, "VALIDATION_ECRITURE", `ecriture:${id}`);
  return updated;
}

export async function annulerEcriture(id: number, utilisateurId?: number) {
  const e = await prisma.ecriture.findUnique({ where: { id } });
  if (!e) throw new Error("Écriture introuvable");
  if (e.statut !== "VALIDEE") throw new Error("Seule une écriture validée s'annule (par OD inverse)");
  const updated = await prisma.ecriture.update({ where: { id }, data: { statut: "ANNULEE" } });
  await audit(utilisateurId, "ANNULATION_ECRITURE", `ecriture:${id}`);
  return updated;
}

export async function balance(exerciceId: number) {
  const lignes = await prisma.ligneEcriture.findMany({
    where: { ecriture: { exerciceId, statut: "VALIDEE" } },
    include: { compte: true },
  });
  const parCompte = new Map<string, { compte: any; debit: number; credit: number }>();
  for (const l of lignes) {
    const key = l.compte.code;
    const cur = parCompte.get(key) ?? { compte: l.compte, debit: 0, credit: 0 };
    cur.debit += l.debit;
    cur.credit += l.credit;
    parCompte.set(key, cur);
  }
  return [...parCompte.values()]
    .map((x) => ({
      code: x.compte.code,
      libelle: x.compte.libelle,
      debit: x.debit,
      credit: x.credit,
      solde: x.debit - x.credit,
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

export async function grandLivre(exerciceId: number, compteCode?: string) {
  const lignes = await prisma.ligneEcriture.findMany({
    where: {
      ecriture: { exerciceId, statut: "VALIDEE" },
      ...(compteCode
        ? { compte: { code: compteCode } }
        : {}),
    },
    include: { compte: true, ecriture: { include: { journal: true } } },
    orderBy: [{ ecriture: { date: "asc" } }, { id: "asc" }],
  });
  let solde = 0;
  return lignes.map((l) => {
    solde += l.debit - l.credit;
    return {
      date: l.ecriture.date,
      journal: l.ecriture.journal.code,
      numero: l.ecriture.numero,
      libelle: l.libelle,
      compte: l.compte.code,
      debit: l.debit,
      credit: l.credit,
      solde,
    };
  });
}
