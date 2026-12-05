import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Export FEC (NF Z 42-020) pour un exercice — écritures validées uniquement.
 * Colonnes : JournalCode, JournalLib, EcritureNum, EcritureDate, CompteNum,
 * CompteLib, CompAuxNum, CompAuxLib, EcritureLib, Debit, Credit, ...
 */
export async function exportFEC(exerciceId: number): Promise<string> {
  const ecritures = await prisma.ecriture.findMany({
    where: { exerciceId, statut: "VALIDEE" },
    include: { journal: true, lignes: { include: { compte: true } } },
    orderBy: [{ date: "asc" }, { numero: "asc" }],
  });

  const header = [
    "JournalCode", "JournalLib", "EcritureNum", "EcritureDate", "CompteNum", "CompteLib",
    "CompAuxNum", "CompAuxLib", "EcritureLib", "Debit", "Credit", "EcritureDateJJMMAA",
  ].join("|");
  const rows: string[] = [header];
  const fmt = (n: number) => n.toFixed(2).replace(".", ",");
  for (const e of ecritures) {
    for (const l of e.lignes) {
      const jjmmaa = e.date.length === 10 ? `${e.date.slice(0, 2)}${e.date.slice(3, 5)}${e.date.slice(8, 10)}` : e.date;
      rows.push([
        e.journal.code,
        e.journal.libelle,
        e.numero,
        e.date,
        l.compte.code,
        l.compte.libelle,
        l.auxiliaire ?? "",
        l.auxiliaire ?? "",
        l.libelle,
        fmt(l.debit),
        fmt(l.credit),
        jjmmaa,
      ].join("|"));
    }
  }
  return rows.join("\r\n") + "\r\n";
}
