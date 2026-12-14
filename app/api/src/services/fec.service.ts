import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Export FEC (NF Z 42-020) pour un exercice — écritures validées uniquement.
 * 18 colonnes ; EcritureDate (colonne 4) au format AAAAMMJJ ; montants en
 * format français (virgule) ; lignes séparées par CRLF.
 * Si `annee` est fourni (filtre « Année » de la page États) : seules les écritures
 * datées de cette année (JJ/MM/AAAA) sont exportées.
 */
export async function exportFEC(exerciceId: number, annee?: number): Promise<string> {
  const ecritures = await prisma.ecriture.findMany({
    where: {
      exerciceId,
      statut: "VALIDEE",
      ...(annee ? { date: { endsWith: `/${annee}` } } : {}),
    },
    include: { journal: true, lignes: { include: { compte: true } } },
    orderBy: [{ date: "asc" }, { numero: "asc" }],
  });

  const header = [
    "JournalCode", "JournalLib", "EcritureNum", "EcritureDate", "CompteNum", "CompteLib",
    "CompAuxNum", "CompAuxLib", "EcritureLib", "Debit", "Credit", "EcritureSens",
    "DateLettrage", "Lettrage", "DateValidation", "Montantdevise", "Idevise", "PieceRef",
  ].join("|");
  const rows: string[] = [header];
  const fmt = (n: number) => n.toFixed(2).replace(".", ",");
  const aaaammjj = (d: string) =>
    d.length === 10 && d.includes("/") ? `${d.slice(6, 10)}${d.slice(3, 5)}${d.slice(0, 2)}` : d;
  for (const e of ecritures) {
    for (const l of e.lignes) {
      rows.push([
        e.journal.code,
        e.journal.libelle,
        e.numero,
        aaaammjj(e.date),
        l.compte.code,
        l.compte.libelle,
        l.auxiliaire ?? "",
        l.auxiliaire ?? "",
        l.libelle,
        fmt(l.debit),
        fmt(l.credit),
        l.debit > 0 ? "D" : "C",
        l.dateLettrage ?? "", // DateLettrage (AFF-04)
        l.lettrage ?? "", // Lettrage (AFF-04)
        "", // DateValidation
        "", // Montantdevise
        "", // Idevise
        "", // PieceRef
      ].join("|"));
    }
  }
  return rows.join("\r\n") + "\r\n";
}
