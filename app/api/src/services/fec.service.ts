import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Export FEC (NF Z 42-020 / art. A.47 A-1 LPF) pour un exercice — écritures validées uniquement.
 * Format OFFICIEL à 18 colonnes, dans l'ordre réglementaire (chantier 1, revue-chantiers.md) :
 *   1 JournalCode | 2 JournalLib | 3 EcritureNum | 4 EcritureDate | 5 CompteNum | 6 CompteLib
 *   7 CompAuxNum | 8 CompAuxLib | 9 PieceRef | 10 PieceDate | 11 EcritureLib | 12 Debit
 *   13 Credit | 14 EcritureLet | 15 DateLet | 16 ValidDate | 17 Montantdevise | 18 Idevise
 * EcritureDate/PieceDate/DateLet au format AAAAMMJJ ; montants au format français (virgule) ;
 * lignes séparées par CRLF ; séparateur pipe.
 * Si `annee` est fourni (filtre « Année » de la page États) : seules les écritures
 * datées de cette année (JJ/MM/AAAA) sont exportées.
 *
 * PieceRef (col. 9) : référence stable de la pièce justificative, format « PJ-<id> »
 * (id zéro-complété à 6 chiffres) — arbitrage métier chantier 1.
 * PieceDate (col. 10) : date métier du document (Piece.datePiece, JJ/MM/AAAA → AAAAMMJJ) ;
 * vide si non renseignée. Règle déterministe si plusieurs pièces : pièce au rattachement
 * principal d'abord (id croissant), sinon justificatif commun (id croissant) ; aucune pièce
 * → PieceRef et PieceDate vides (on n'invente pas de référence), y compris pour les écritures
 * exonérées de justificatif.
 * ValidDate (col. 16) : non renseignée (l'écriture ne trace pas de date de validation).
 */
export async function exportFEC(exerciceId: number, annee?: number): Promise<string> {
  const ecritures = await prisma.ecriture.findMany({
    where: {
      exerciceId,
      statut: "VALIDEE",
      ...(annee ? { date: { endsWith: `/${annee}` } } : {}),
    },
    include: {
      journal: true,
      lignes: { include: { compte: true } },
      pieces: { orderBy: { id: "asc" } }, // rattachement principal (Piece.ecritureId)
      piecesCom: { orderBy: { id: "asc" } }, // justificatif commun (PIECE_ECRITURE, JUS-20)
    },
    orderBy: [{ date: "asc" }, { numero: "asc" }],
  });

  // Colonnes officielles, ordre réglementaire (art. A.47 A-1 LPF).
  const header = [
    "JournalCode", "JournalLib", "EcritureNum", "EcritureDate", "CompteNum", "CompteLib",
    "CompAuxNum", "CompAuxLib", "PieceRef", "PieceDate", "EcritureLib", "Debit", "Credit",
    "EcritureLet", "DateLet", "ValidDate", "Montantdevise", "Idevise",
  ].join("|");
  const rows: string[] = [header];
  const fmt = (n: number) => n.toFixed(2).replace(".", ",");
  const aaaammjj = (d: string) =>
    d.length === 10 && d.includes("/") ? `${d.slice(6, 10)}${d.slice(3, 5)}${d.slice(0, 2)}` : d;

  for (const e of ecritures) {
    // Pièce retenue (règle déterministe) : principale d'abord, sinon justificatif commun.
    const piece = e.pieces[0] ?? e.piecesCom[0] ?? null;
    const pieceRef = piece ? `PJ-${String(piece.id).padStart(6, "0")}` : "";
    const pieceDate = piece?.datePiece ? aaaammjj(piece.datePiece) : "";

    for (const l of e.lignes) {
      rows.push([
        e.journal.code, // 1 JournalCode
        e.journal.libelle, // 2 JournalLib
        e.numero, // 3 EcritureNum
        aaaammjj(e.date), // 4 EcritureDate
        l.compte.code, // 5 CompteNum
        l.compte.libelle, // 6 CompteLib
        l.auxiliaire ?? "", // 7 CompAuxNum
        l.auxiliaire ?? "", // 8 CompAuxLib
        pieceRef, // 9 PieceRef
        pieceDate, // 10 PieceDate
        l.libelle, // 11 EcritureLib
        fmt(l.debit), // 12 Debit
        fmt(l.credit), // 13 Credit
        l.lettrage ?? "", // 14 EcritureLet (AFF-04)
        l.dateLettrage ? aaaammjj(l.dateLettrage) : "", // 15 DateLet (AFF-04)
        "", // 16 ValidDate (non tracée)
        "", // 17 Montantdevise
        "", // 18 Idevise
      ].join("|"));
    }
  }
  return rows.join("\r\n") + "\r\n";
}
