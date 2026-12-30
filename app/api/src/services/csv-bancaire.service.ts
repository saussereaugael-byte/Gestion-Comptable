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
  dejaEnComptabilite: number;
  erreurs: string[];
  ids: number[];
}

/**
 * BAN-16 : empreintes des écritures bancaires déjà présentes en base
 * (lignes au compte 512) : « date JJ/MM/AAAA | montant absolu ».
 * Sert à détecter une ligne réextraite alors que l'écriture existe déjà
 * (ex. six premiers mois déjà saisis, à nouveau dans l'export de novembre).
 */
export async function clesEcrituresBanque(societeId: number): Promise<Set<string>> {
  const ecritures = await prisma.ecriture.findMany({
    where: { exercice: { societeId } },
    include: { lignes: { include: { compte: true } } },
  });
  const cles = new Set<string>();
  for (const e of ecritures) {
    for (const l of e.lignes) {
      if (l.compte.code !== "512") continue;
      const m = Math.round(Math.abs(l.debit - l.credit) * 100) / 100;
      if (m > 0) cles.add(`${e.date}|${m.toFixed(2)}`);
    }
  }
  return cles;
}

const COLONNES_REQUISES = ["Transaction ID", "Date de la valeur", "IBAN", "Débit", "Crédit", "Libellé"];

/** Parse CSV générique : guillemets doubles (avec "" échappé), séparateur détecté, retours à la ligne dans les champs. */
export function parserCsv(texte: string, separateur?: string): string[][] {
  // Séparateur canonique des exports banque FR : « ; » ; repli tabulation puis « , ».
  // Détection par fréquence sur la ligne d'en-tête (un « ; » ou une tabulation dans un
  // libellé ne doit pas fausser la détection) ; à égalité, « ; » gagne.
  const premiere = texte.split("\n")[0] ?? "";
  const sep = separateur ?? ([";", "\t", ","] as const).reduce((choix, cand) => {
    const n = premiere.split(cand).length - 1;
    const nChoix = premiere.split(choix).length - 1;
    return n > nChoix ? cand : choix;
  }, ";" as string);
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
): Promise<{ importes: number; doublons: number; dejaEnComptabilite: number; ids: number[] }> {
  const clesComptabilite = await clesEcrituresBanque(societeId);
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
  let dejaEnComptabilite = 0;
  const ids: number[] = [];
  for (const l of lignes) {
    const estDoublon = (l.reference && refs.has(l.reference)) || empreintes.has(empreinteDoublon(l));
    if (estDoublon) { doublons++; continue; }
    // BAN-16 : ligne déjà présente en comptabilité (écriture au compte 512) → conservée, non réimportée
    if (clesComptabilite.has(`${l.date}|${Math.abs(l.montant).toFixed(2)}`)) { dejaEnComptabilite++; continue; }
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
  return { importes, doublons, dejaEnComptabilite, ids };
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
  const { importes, doublons, dejaEnComptabilite, ids } = await persisterLignesBancaires(societeId, lignes);
  return { lignes: lignes.length, importes, doublons, dejaEnComptabilite, erreurs, ids };
}

/** Clé de tri pour une date JJ/MM/AAAA → "AAAA-MM-JJ" (tri chronologique correct, la chaîne brute se trierait mal). */
export function cleDate(date: string): string {
  const [j, m, a] = (date ?? "").split("/");
  return `${a ?? ""}-${m ?? ""}-${j ?? ""}`;
}

export async function listerFlux(societeId: number, statut?: string, annee?: number) {
  const flux = await prisma.fluxBancaire.findMany({
    // BAN-18 : si une année est sélectionnée, seules les écritures bancaires de cette année sont listées
    where: { societeId, ...(statut ? { statut } : {}), ...(annee ? { date: { endsWith: `/${annee}` } } : {}) },
    include: { ecriture: true }, // JUS-10/12 : badge de justification de l'écriture liée
  });
  // Tri chronologique réel (date JJ/MM/AAAA parsée), du plus récent au plus ancien par défaut
  flux.sort((a, b) => cleDate(b.date).localeCompare(cleDate(a.date)) || b.id - a.id);
  return flux;
}

/**
 * Années réellement constatées dans les flux bancaires (dates JJ/MM/AAAA), triées desc.
 * Sert au filtre « Année » de l'onglet Affectation : un flux non encore affecté n'a
 * généré aucune écriture comptable, donc ne figure pas dans les années des écritures.
 */
export async function anneesFlux(societeId: number): Promise<number[]> {
  const dates = await prisma.fluxBancaire.findMany({
    where: { societeId },
    select: { date: true },
    distinct: ["date"],
  });
  return [...new Set(dates.map((f) => (f.date ?? "").split("/")[2]).filter(Boolean))]
    .map(Number)
    .filter((a) => Number.isFinite(a))
    .sort((a, b) => b - a);
}
