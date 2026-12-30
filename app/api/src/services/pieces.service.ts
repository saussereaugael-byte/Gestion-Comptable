import { createHash } from "crypto";
import { inflateSync } from "zlib";
import * as fs from "fs";
import * as path from "path";
import { PrismaClient, Piece } from "@prisma/client";
import { audit } from "./compta.service";
import { ocrImage } from "./ocr.service";

const prisma = new PrismaClient();

/** Erreur levée quand un document identique (même empreinte SHA-256) est redéposé. */
export class ErreurDoublon extends Error {
  constructor(public piece: { id: number; nom: string; empreinte: string }) {
    super("Pièce déjà déposée (empreinte identique)");
    this.name = "DOUBLON";
  }
}

/** Dossier de stockage local des pièces (MVP) — configurable via DOSSIER_PIECES. */
export function dossierPieces(): string {
  return process.env.DOSSIER_PIECES ?? path.join(process.cwd(), "data", "pieces");
}

/** Taille maximale d'une pièce justificative déposée (25 Mo par défaut, surchargeable via TAILLE_MAX_PIECE_OCTETS). */
export const TAILLE_MAX_PIECE = Number(process.env.TAILLE_MAX_PIECE_OCTETS ?? 25 * 1024 * 1024);

/** Erreur levée quand une pièce dépasse TAILLE_MAX_PIECE. */
export class ErreurTaille extends Error {
  code = "TROP_GROS";
  status = 413;
  constructor(public taille: number) {
    super(`Pièce trop volumineuse : ${(taille / 1024 / 1024).toFixed(1)} Mo déposés, maximum ${(TAILLE_MAX_PIECE / 1024 / 1024).toFixed(0)} Mo`);
    this.name = "TROP_GROS";
  }
}

export function empreinteContenu(buf: Buffer): string {
  return createHash("sha256").update(buf).digest("hex");
}

function nettoiePdfString(s: string): string {
  return s
    .replace(/\\(\d{1,3})/g, (_m, o) => String.fromCharCode(parseInt(o, 8)))
    .replace(/\\([()\\])/g, "$1")
    .replace(/\\n/g, "\n")
    .replace(/\\r/g, "\r")
    .replace(/\\t/g, "\t");
}

/** Parse une CMap ToUnicode (bfchar/bfrange) → map code 16 bits → caractère. */
function parseToUnicode(cmap: string): Map<number, string> {
  const map = new Map<number, string>();
  let cm: RegExpExecArray | null;
  const reChar = /beginbfchar([\s\S]*?)endbfchar/g;
  while ((cm = reChar.exec(cmap)) !== null) {
    const re = /<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]+)>/g;
    let x: RegExpExecArray | null;
    while ((x = re.exec(cm[1])) !== null) {
      const cp = parseInt(x[2], 16);
      if (cp > 0) map.set(parseInt(x[1], 16), String.fromCodePoint(cp));
    }
  }
  const reRange = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((cm = reRange.exec(cmap)) !== null) {
    const re = /<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]{4})>\s*<([0-9A-Fa-f]+)>/g;
    let x: RegExpExecArray | null;
    while ((x = re.exec(cm[1])) !== null) {
      const lo = parseInt(x[1], 16), hi = parseInt(x[2], 16), dst = parseInt(x[3], 16);
      for (let c = lo; c <= hi && c - lo < 65536; c++) {
        const cp = dst + (c - lo);
        if (cp > 0) map.set(c, String.fromCodePoint(cp));
      }
    }
  }
  return map;
}

/** Borne de décompression d'un stream PDF (évite les « bombes » Flate : 600 Ko → dizaines de Mo). */
const TAILLE_MAX_STREAM_INFLATE = 8 * 1024 * 1024;
/** Un stream de contenu plus gros que ça est une image/police embarquée, pas du texte à extraire. */
const TAILLE_MAX_STREAM_TEXTE = 2 * 1024 * 1024;
/** Texte extrait maximal indexé pour un PDF (cohérent avec les autres types de documents). */
const TAILLE_MAX_TEXTE_PDF = 200000;

/**
 * Extraction de texte basique d'un PDF textuel (flux FlateDecode + opérateurs Tj/TJ).
 * Sans dépendance externe : zlib est fourni par Node. Les PDF image (scannés)
 * sont laissés à l'OCR du service IA (BAN-05).
 * Supporte aussi les chaînes hexadécimales <...> Tj/TJ décodées via la CMap ToUnicode
 * quand elle est embarquée (exports Shine/factures avec police sous-ensemble).
 * Bornes défensives : un stream qui décompresse à plus de TAILLE_MAX_STREAM_INFLATE
 * ou qui dépasse TAILLE_MAX_STREAM_TEXTE une fois décompressé est ignoré (c'est
 * typiquement une image embarquée) — sans quoi les regex d'extraction peuvent
 * provoquer un débordement de pile V8 (RangeError) sur les très gros streams.
 */
export function texteDepuisPdf(buf: Buffer): string | null {
  const brut = buf.toString("latin1");
  if (!brut.startsWith("%PDF")) return null;
  const morceaux: string[] = [];
  const streams: Buffer[] = [];
  const reStream = /stream\r?\n([\s\S]*?)endstream/g;
  let m: RegExpExecArray | null;
  while ((m = reStream.exec(brut)) !== null) {
    const head = brut.slice(Math.max(0, m.index - 300), m.index);
    let data = Buffer.from(m[1], "latin1");
    if (/FlateDecode/.test(head)) {
      try {
        data = inflateSync(data, { maxOutputLength: TAILLE_MAX_STREAM_INFLATE });
      } catch {
        continue; // stream illisible OU dépassant la borne de décompression
      }
    }
    streams.push(data);
  }
  // 1) tables ToUnicode éventuelles (CMap embarquées) — uniquement sur les petits streams
  let toUnicode = new Map<number, string>();
  for (const s of streams) {
    if (s.length > TAILLE_MAX_STREAM_TEXTE) continue;
    const t = s.toString("latin1");
    if (/beginbfchar|beginbfrange/.test(t)) toUnicode = parseToUnicode(t);
  }
  // 2) streams de contenu (Tj/TJ) — bornés, et un stream défectueux n'interrompt pas les autres
  for (const s of streams) {
    if (s.length > TAILLE_MAX_STREAM_TEXTE) continue;
    const texte = s.toString("latin1");
    if (!/Tj|TJ/.test(texte)) continue;
    try {
      // chaînes littérales ( ... )
      const re = /\(((?:\\.|[^()\\])*)\)/g;
      let x: RegExpExecArray | null;
      while ((x = re.exec(texte)) !== null) morceaux.push(nettoiePdfString(x[1]));
      // chaînes hexadécimales <...> (polices CID / sous-ensembles, ex. exports Shine)
      const reHex = /<([0-9A-Fa-f\s]+)>/g;
      while ((x = reHex.exec(texte)) !== null) {
        const hexs = x[1].replace(/\s/g, "");
        if (hexs.length < 4 || hexs.length % 4 !== 0) continue;
        let out = "";
        for (let k = 0; k + 4 <= hexs.length; k += 4) {
          const code = parseInt(hexs.slice(k, k + 4), 16);
          out += toUnicode.get(code) ?? String.fromCharCode(code);
        }
        morceaux.push(out);
      }
    } catch {
      continue; // ex. RangeError V8 sur un contenu pathologique : on ignore ce stream
    }
  }
  const t = morceaux.join(" ").replace(/\s+/g, " ").trim().slice(0, TAILLE_MAX_TEXTE_PDF);
  return t.length > 0 ? t : null;
}

/** HTML → texte lisible : les balises de structure (<tr>, <br>, <p>, titres…) deviennent des
 *  sauts de ligne, les cellules (<td>/<th>) des espaces, le reste des balises est supprimé.
 *  Évite que le parseur de tableaux lise du HTML brut (colonnes collées, en-têtes illisibles). */
function htmlVersTexte(html: string): string {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<\/(tr|p|div|h[1-6]|li|table|thead|tbody|tfoot|section)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(td|th)>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&euro;/gi, "€")
    .replace(/[ \t]+/g, " ")
    .replace(/\n\s*\n+/g, "\n")
    .trim();
}

/** Indexation : texte des documents textuels ; HTML nettoyé ; extraction PDF ; images → OCR IA (BAN-05). */
export function extraireTexte(nom: string, type: string, buf: Buffer): string | null {
  const ext = path.extname(nom).toLowerCase();
  if (ext === ".html" || type === "text/html") {
    return htmlVersTexte(buf.toString("utf8")).slice(0, 200000);
  }
  if ([".txt", ".csv", ".md", ".json", ".xml", ".log"].includes(ext) || type.startsWith("text/")) {
    return buf.toString("utf8").slice(0, 200000);
  }
  if (ext === ".pdf" || type === "application/pdf") return texteDepuisPdf(buf);
  return null;
}

export function metaPiece(p: Piece) {
  return {
    id: p.id,
    nom: p.nom,
    type: p.type,
    empreinte: p.empreinte,
    stockage: p.stockage,
    categorie: p.categorie,
    datePiece: p.datePiece, // chantier 1 FEC : date métier du document (JJ/MM/AAAA)
    fluxId: p.fluxId,
    ecritureId: p.ecritureId,
    createdAt: p.createdAt,
  };
}

export async function deposerPiece(args: {
  societeId: number;
  utilisateurId?: number;
  nom: string;
  type: string;
  contenu: Buffer;
  fluxId?: number;
  ecritureId?: number;
  categorie?: string;
  datePiece?: string; // chantier 1 FEC : date métier du document (JJ/MM/AAAA), optionnelle
}): Promise<Piece> {
  const { societeId, utilisateurId, nom, type, contenu } = args;
  if (contenu.length > TAILLE_MAX_PIECE) throw new ErreurTaille(contenu.length);
  if (args.fluxId) {
    const f = await prisma.fluxBancaire.findUnique({ where: { id: args.fluxId } });
    if (!f || f.societeId !== societeId) throw new Error("Flux introuvable");
  }
  if (args.ecritureId) {
    const e = await prisma.ecriture.findUnique({ where: { id: args.ecritureId }, include: { exercice: true } });
    if (!e || e.exercice.societeId !== societeId) throw new Error("Écriture introuvable");
  }
  const empreinte = empreinteContenu(contenu);
  const doublon = await prisma.piece.findFirst({ where: { societeId, empreinte } });
  if (doublon) throw new ErreurDoublon({ id: doublon.id, nom: doublon.nom, empreinte });

  const ext = path.extname(nom).slice(0, 10) || ".bin";
  const rel = path.join(String(societeId), empreinte + ext);
  const abs = path.join(dossierPieces(), rel);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  fs.writeFileSync(abs, contenu);

  // Extraction du texte en mode dégradé : un échec (PDF pathologique, OCR indisponible…)
  // ne doit JAMAIS bloquer le dépôt de la pièce — le fichier est conservé tel quel.
  let texteExtrait: string | null = null;
  try {
    texteExtrait = extraireTexte(nom, type, contenu);
  } catch {
    texteExtrait = null;
  }
  if (!texteExtrait && /^image\//.test(type)) {
    const ocr = await ocrImage(societeId, contenu, nom); // BAN-05 : OCR IA des images
    texteExtrait = ocr.texte;
  }
  const piece = await prisma.piece.create({
    data: {
      societeId,
      nom,
      type: type || "application/octet-stream",
      empreinte,
      stockage: "LOCAL",
      chemin: rel,
      texteExtrait,
      fluxId: args.fluxId ?? null,
      ecritureId: args.ecritureId ?? null,
      categorie: args.categorie ?? null,
      datePiece: args.datePiece ?? null, // chantier 1 FEC
    },
  });
  await audit(utilisateurId, "DEPOT_PIECE", `piece:${piece.id}`);
  return piece;
}

export async function listerPieces(societeId: number, opts?: { fluxId?: number; ecritureId?: number; categorie?: string }): Promise<Piece[]> {
  return prisma.piece.findMany({
    where: {
      societeId,
      ...(opts?.fluxId ? { fluxId: opts.fluxId } : {}),
      ...(opts?.ecritureId ? { ecritureId: opts.ecritureId } : {}),
      ...(opts?.categorie ? { categorie: opts.categorie } : {}),
    },
    orderBy: { id: "desc" },
  });
}

export async function pieceDeLaSociete(id: number, societeId: number): Promise<Piece | null> {
  const p = await prisma.piece.findUnique({ where: { id } });
  return p && p.societeId === societeId ? p : null;
}

export function cheminAbsolu(p: Piece): string | null {
  return p.chemin ? path.join(dossierPieces(), p.chemin) : null;
}

export async function rattacherPiece(id: number, societeId: number, args: { fluxId?: number; ecritureId?: number }, utilisateurId?: number) {
  const p = await pieceDeLaSociete(id, societeId);
  if (!p) throw new Error("Pièce introuvable");
  if (args.fluxId) {
    const f = await prisma.fluxBancaire.findUnique({ where: { id: args.fluxId } });
    if (!f || f.societeId !== societeId) throw new Error("Flux introuvable");
  }
  if (args.ecritureId) {
    const e = await prisma.ecriture.findUnique({ where: { id: args.ecritureId }, include: { exercice: true } });
    if (!e || e.exercice.societeId !== societeId) throw new Error("Écriture introuvable");
  }
  const maj = await prisma.piece.update({
    where: { id },
    data: {
      fluxId: args.fluxId !== undefined ? args.fluxId : p.fluxId,
      ecritureId: args.ecritureId !== undefined ? args.ecritureId : p.ecritureId,
    },
  });
  await audit(utilisateurId, "RATTACHEMENT_PIECE", `piece:${id}`);
  return maj;
}

export async function supprimerPiece(id: number, societeId: number, utilisateurId?: number): Promise<void> {
  const p = await pieceDeLaSociete(id, societeId);
  if (!p) throw new Error("Pièce introuvable");
  const abs = cheminAbsolu(p);
  await prisma.piece.delete({ where: { id } });
  if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
  await audit(utilisateurId, "SUPPRESSION_PIECE", `piece:${id}`);
}
