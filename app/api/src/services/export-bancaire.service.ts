import { audit } from "./compta.service";
import { LigneCsvBancaire, parserCsv, convertirLignes, persisterLignesBancaires } from "./csv-bancaire.service";
import { rattacherVirementsInternes } from "./banque.service";

/**
 * BAN-11/15 : import manuel de l'export comptable annualisé généré par
 * l'application bancaire, déposé via l'encart « Export comptable généré par
 * l'application bancaire ». Formats acceptés : CSV, OFX, QIF (détection par
 * extension puis par contenu). Les lignes sont normalisées puis persistées
 * avec contrôle de doublons et rattachement des virements internes (BAN-07).
 */

export type FormatExport = "CSV" | "OFX" | "QIF";

/**
 * Décode un fichier d'export bancaire : UTF-8 si valide, sinon repli
 * Windows-1252 (encodage historique des exports banque FR — ex. « Débit » en 0xE9).
 */
export function decoderContenuExport(buf: Buffer): string {
  const utf8 = buf.toString("utf8");
  if (utf8.includes("\uFFFD")) return buf.toString("latin1");
  return utf8;
}

export interface ResultatImportExport {
  format: FormatExport;
  lignes: number;
  importes: number;
  doublons: number;
  dejaEnComptabilite: number;
  virementsInternes: number;
  erreurs: string[];
  ids: number[];
  message: string;
}

/** Détection du format : extension du fichier, sinon contenu (OFXHEADER/<OFX>, en-tête QIF « !Type: »). */
export function detecterFormatExport(nom: string, contenu: string): FormatExport | null {
  const ext = (nom.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1]) ?? "";
  if (ext === "csv") return "CSV";
  if (ext === "ofx" || ext === "qfx") return "OFX";
  if (ext === "qif") return "QIF";
  if (/^\s*OFXHEADER/i.test(contenu) || /<OFX[>\s]/i.test(contenu)) return "OFX";
  if (/^\s*!(Type|Account|Option|Clear)/im.test(contenu)) return "QIF";
  if (/[;\t,]/.test(contenu.split("\n")[0] ?? "")) return "CSV";
  return null;
}

/** OFX (SGML) : YYYYMMDD → JJ/MM/AAAA. */
function ofxDate(d: string): string | null {
  const m = d.trim().match(/^(\d{4})(\d{2})(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : null;
}

function tagVers(flux: string, bloc: string, tag: string): string | null {
  const m = bloc.match(new RegExp(`<${tag}>([^<\\r\\n]*)`, "i"));
  const v = m?.[1]?.trim();
  return v ? v : null;
}

/** Parse les transactions <STMTTRN> d'un export OFX (SGML : balises fermantes souvent omises). */
export function parserOfx(texte: string): { lignes: LigneCsvBancaire[]; erreurs: string[]; compte: string } {
  const lignes: LigneCsvBancaire[] = [];
  const erreurs: string[] = [];
  const compte = tagVers(texte, texte, "ACCTID") ?? "";
  const blocs = texte.split(/<STMTTRN>/i).slice(1);
  if (blocs.length === 0) return { lignes, erreurs: ["Aucune transaction <STMTTRN> trouvée"], compte };
  blocs.forEach((bloc, i) => {
    const date = ofxDate(tagVers(texte, bloc, "DTPOSTED") ?? "");
    if (!date) {
      erreurs.push(`Transaction ${i + 1} : DTPOSTED illisible`);
      return;
    }
    const brut = tagVers(texte, bloc, "TRNAMT");
    const montant = brut ? Number(brut.replace(",", ".")) : NaN;
    if (!Number.isFinite(montant)) {
      erreurs.push(`Transaction ${i + 1} : TRNAMT illisible (${brut ?? "absent"})`);
      return;
    }
    lignes.push({
      reference: tagVers(texte, bloc, "FITID"),
      date,
      libelle: tagVers(texte, bloc, "MEMO") ?? tagVers(texte, bloc, "NAME") ?? "Opération bancaire",
      montant,
      iban: compte,
      pieceNom: null,
      contrepartie: tagVers(texte, bloc, "NAME"),
    });
  });
  return { lignes, erreurs, compte };
}

/** QIF : date M/D/YYYY (ou M/D/'YY) → JJ/MM/AAAA. */
function qifDate(d: string): string | null {
  const m = d.trim().match(/^(\d{1,2})\/(\d{1,2})\/(?:')?(\d{4}|\d{2})/);
  if (!m) return null;
  const annee = m[3].length === 2 ? `20${m[3]}` : m[3];
  return `${m[2].padStart(2, "0")}/${m[1].padStart(2, "0")}/${annee}`;
}

/** Parse les transactions d'un export QIF (séparateur de transaction « ^ », champs D/T/P/M/N/L). */
export function parserQif(texte: string): { lignes: LigneCsvBancaire[]; erreurs: string[]; compte: string } {
  const lignes: LigneCsvBancaire[] = [];
  const erreurs: string[] = [];
  let compte = "";
  const lignesBrutes = texte.split(/\r?\n/);
  const transactions: string[][] = [];
  let courant: string[] = [];
  for (const l of lignesBrutes) {
    if (l.startsWith("!")) {
      const m = l.match(/^!Account:\s*(.+)/i);
      if (m) compte = m[1].trim();
      continue;
    }
    if (l.trim() === "^") {
      if (courant.length > 0) transactions.push(courant);
      courant = [];
      continue;
    }
    courant.push(l);
  }
  if (courant.length > 0) transactions.push(courant);
  if (transactions.length === 0) return { lignes, erreurs: ["Aucune transaction QIF trouvée"], compte };
  transactions.forEach((t, i) => {
    const champs: Record<string, string> = {};
    for (const l of t) {
      const code = l[0];
      if (code) champs[code] = l.slice(1).trim();
    }
    const date = qifDate(champs["D"] ?? "");
    if (!date) {
      erreurs.push(`Transaction ${i + 1} : date illisible (${champs["D"] ?? "absente"})`);
      return;
    }
    const montant = champs["T"] ? Number(champs["T"].replace(",", ".")) : NaN;
    if (!Number.isFinite(montant)) {
      erreurs.push(`Transaction ${i + 1} : montant illisible (${champs["T"] ?? "absent"})`);
      return;
    }
    lignes.push({
      reference: champs["N"] || null,
      date,
      libelle: champs["M"] || champs["P"] || "Opération bancaire",
      montant,
      iban: compte,
      pieceNom: null,
      contrepartie: champs["P"] || null,
    });
  });
  return { lignes, erreurs, compte };
}

/**
 * Importe un fichier d'export bancaire (CSV, OFX ou QIF) déposé manuellement
 * (encart « Export comptable généré par l'application bancaire », BAN-11).
 */
export async function importerExportBancaire(
  societeId: number,
  nom: string,
  contenu: string,
  utilisateurId?: number
): Promise<ResultatImportExport> {
  const format = detecterFormatExport(nom, contenu);
  if (!format) throw new Error(`Format non reconnu : ${nom} (CSV, OFX ou QIF attendu)`);
  let lignes: LigneCsvBancaire[] = [];
  let erreurs: string[] = [];
  if (format === "CSV") {
    const rows = parserCsv(contenu);
    const r = convertirLignes(rows);
    lignes = r.lignes;
    erreurs = r.erreurs;
    if (lignes.length === 0 && erreurs.length > 0) throw new Error(`Export illisible : ${erreurs[0]}`);
  } else if (format === "OFX") {
    const r = parserOfx(contenu);
    lignes = r.lignes;
    erreurs = r.erreurs;
    if (lignes.length === 0) throw new Error(`Export OFX illisible : ${erreurs[0] ?? "aucune transaction"}`);
  } else {
    const r = parserQif(contenu);
    lignes = r.lignes;
    erreurs = r.erreurs;
    if (lignes.length === 0) throw new Error(`Export QIF illisible : ${erreurs[0] ?? "aucune transaction"}`);
  }
  const { importes, doublons, dejaEnComptabilite, ids } = await persisterLignesBancaires(societeId, lignes);
  const virementsInternes = await rattacherVirementsInternes(societeId, ids);
  await audit(utilisateurId, "IMPORT_EXPORT_BANQUE", `format:${format} fichier:${nom} importes:${importes} doublons:${doublons} dejaEnComptabilite:${dejaEnComptabilite} virementsInternes:${virementsInternes}`);
  // BAN-16 : message de résultat du contrôle — lignes existantes conservées, seules les nouvelles ajoutées
  const message =
    `${importes} ligne(s) nouvelle(s) ajoutée(s) — ${doublons} doublon(s) ignoré(s) (déjà importé(s)), ` +
    `${dejaEnComptabilite} ligne(s) déjà présente(s) en comptabilité (écritures existantes conservées, non réimportées)` +
    (virementsInternes > 0 ? ` — ${virementsInternes} virement(s) interne(s) rattaché(s)` : "");
  return { format, lignes: lignes.length, importes, doublons, dejaEnComptabilite, virementsInternes, erreurs, ids, message };
}
