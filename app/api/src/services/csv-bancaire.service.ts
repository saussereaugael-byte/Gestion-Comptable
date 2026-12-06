import { createHash } from "crypto";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * Import des exports bancaires annualisés au format CSV (mode dégradé, CDC §2.5 / SFD BAN).
 *
 * Structure cible (export banque FR, ex. format Qonto) — séparateur `;`, champs
 * entre guillemets doubles, encodage Windows-1252 côté banque (converti en UTF-8
 * avant envoi), montants en format français « 1 234,56 » :
 *
 * Transaction ID;Date de la valeur;Date d'opération;IBAN;Type de transaction;…;
 * Débit;Crédit;Solde mouvement;Solde bancaire;Libellé;Nom de la contrepartie;…;Pièces;…
 *
 * Seule la structure ci-dessus est documentée ; les données bancaires réelles ne
 * doivent jamais être commitées (fixture anonymisé dans tests/fixtures/).
 */

export interface LigneCsvBancaire {
  reference: string | null; // Transaction ID
  date: string; // JJ/MM/AAAA (date de valeur)
  libelle: string;
  montant: number; // négatif = débit, positif = crédit
  iban: string;
  pieceNom: string | null;
  contrepartie: string | null;
}

export interface ResultatImportCsv {
  lignes: number;
  importes: number;
  doublons: number;
  erreurs: string[];
  ids: number[];
}

const COLONNES_REQUISES = ["Transaction ID", "Date de la valeur", "IBAN", "Débit", "Crédit", "Libellé"];

/** Parse CSV générique : guillemets doubles (avec "" échappé), séparateur détecté, retours à la ligne dans les champs. */
export function parserCsv(texte: string, separateur?: string): string[][] {
  const premiere = texte.split("\n")[0] ?? "";
  const sep = separateur ?? (premiere.includes("\t") ? "\t" : premiere.includes(";") ? ";" : ",");
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < texte.length; i++) {
    const c = texte[i];
    if (inQuotes) {
      if (c === '"') {
        if (texte[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false;
      } else cur += c;
    } else if (c === '"') inQuotes = true;
    else if (c === sep) { row.push(cur); cur = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && texte[i + 1] === "\n") i++;
      row.push(cur); cur = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cur += c;
  }
  row.push(cur);
  if (row.length > 1 || row[0] !== "") rows.push(row);
  return rows;
}

/** « 1 234,56 » / "-28,31" / "0,00" → nombre. */
export function parseMontantFr(v: string | undefined): number {
  if (!v) return NaN;
  const n = Number(v.replace(/[\s  ]/g, "").replace(",", "."));
  return Number.isFinite(n) ? n : NaN;
}

export function convertirLignes(rows: string[][]): { lignes: LigneCsvBancaire[]; erreurs: string[] } {
  if (rows.length === 0) return { lignes: [], erreurs: ["Fichier vide"] };
  const header = rows[0].map((h) => h.trim());
  const manquantes = COLONNES_REQUISES.filter((c) => !header.includes(c));
  if (manquantes.length > 0) {
    return { lignes: [], erreurs: [`Colonnes requises manquantes : ${manquantes.join(", ")}`] };
  }
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  const lignes: LigneCsvBancaire[] = [];
  const erreurs: string[] = [];
  for (let i = 1; i < rows.length; i++) {
    const r = rows[i];
    const debit = parseMontantFr(r[idx["Débit"]]);
    const credit = parseMontantFr(r[idx["Crédit"]]);
    if (Number.isNaN(debit) || Number.isNaN(credit)) {
      erreurs.push(`Ligne ${i + 1} : montant illisible (Débit=${r[idx["Débit"]]}, Crédit=${r[idx["Crédit"]]})`);
      continue;
    }
    const date = (r[idx["Date de la valeur"]] ?? "").trim();
    if (!/^\d{2}\/\d{2}\/\d{4}$/.test(date)) {
      erreurs.push(`Ligne ${i + 1} : date de valeur invalide « ${date} » (attendu JJ/MM/AAAA)`);
      continue;
    }
    lignes.push({
      reference: (r[idx["Transaction ID"]] ?? "").trim() || null,
      date,
      libelle: (r[idx["Libellé"]] ?? "").trim(),
      montant: credit > 0 ? credit : -debit,
      iban: (r[idx["IBAN"]] ?? "").trim(),
      pieceNom: (r[idx["Pièces"]] ?? "").trim() || null,
      contrepartie: (r[idx["Nom de la contrepartie"]] ?? "").trim() || null,
    });
  }
  return { lignes, erreurs };
}

export function empreinteDoublon(l: LigneCsvBancaire): string {
  return createHash("sha256").update(`${l.iban}|${l.date}|${l.montant}|${l.libelle}`).digest("hex");
}

/**
 * Persiste des lignes d'export bancaire normalisées. Les doublons sont détectés par
 * Transaction ID (reference) ou, à défaut, par empreinte (IBAN, date, montant, libellé).
 * Retourne les identifiants des flux créés (rattachement des virements internes, BAN-07).
 */
export async function persisterLignesBancaires(
  societeId: number,
  lignes: LigneCsvBancaire[]
): Promise<{ importes: number; doublons: number; ids: number[] }> {
  const existants = await prisma.fluxBancaire.findMany({
    where: { societeId },
    select: { reference: true, date: true, montant: true, libelle: true, compteIban: true },
  });
  const refs = new Set(existants.map((f) => f.reference).filter(Boolean) as string[]);
  const empreintes = new Set(
    existants.map((f) => empreinteDoublon({ ...f, iban: f.compteIban, contrepartie: null, pieceNom: null, reference: null }))
  );
  let importes = 0;
  let doublons = 0;
  const ids: number[] = [];
  for (const l of lignes) {
    const estDoublon = (l.reference && refs.has(l.reference)) || empreintes.has(empreinteDoublon(l));
    if (estDoublon) { doublons++; continue; }
    const f = await prisma.fluxBancaire.create({
      data: {
        societeId,
        compteIban: l.iban,
        date: l.date,
        libelle: l.libelle,
        montant: l.montant,
        devise: "EUR",
        reference: l.reference,
        pieceNom: l.pieceNom,
        statut: "A_AFFECTER",
      },
    });
    if (l.reference) refs.add(l.reference);
    empreintes.add(empreinteDoublon(l));
    importes++;
    ids.push(f.id);
  }
  return { importes, doublons, ids };
}

/**
 * Importe un CSV bancaire pour une société (mode dégradé, BAN-11).
 */
export async function importerCsvBancaire(societeId: number, contenu: string): Promise<ResultatImportCsv> {
  const rows = parserCsv(contenu);
  const { lignes, erreurs } = convertirLignes(rows);
  if (lignes.length === 0 && erreurs.length > 0) {
    throw new Error(`CSV bancaire illisible : ${erreurs[0]}`);
  }
  const { importes, doublons, ids } = await persisterLignesBancaires(societeId, lignes);
  return { lignes: lignes.length, importes, doublons, erreurs, ids };
}

export async function listerFlux(societeId: number, statut?: string) {
  return prisma.fluxBancaire.findMany({
    where: { societeId, ...(statut ? { statut } : {}) },
    orderBy: [{ date: "desc" }, { id: "desc" }],
  });
}
