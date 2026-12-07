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

/**
 * Extraction de texte basique d'un PDF textuel (flux FlateDecode + opérateurs Tj/TJ).
 * Sans dépendance externe : zlib est fourni par Node. Les PDF image (scannés)
 * sont laissés à l'OCR du service IA (BAN-05).
 */
export function texteDepuisPdf(buf: Buffer): string | null {
  const brut = buf.toString("latin1");
  if (!brut.startsWith("%PDF")) return null;
  const morceaux: string[] = [];
  const reStream = /stream\r?\n([\s\S]*?)endstream/g;
  let m: RegExpExecArray | null;
  while ((m = reStream.exec(brut)) !== null) {
    const head = brut.slice(Math.max(0, m.index - 300), m.index);
    let data = Buffer.from(m[1], "latin1");
    if (/FlateDecode/.test(head)) {
      try {
        data = inflateSync(data);
      } catch {
        continue;
      }
    }
    const texte = data.toString("latin1");
    if (!/Tj|TJ/.test(texte)) continue;
    const re = /\(((?:\\.|[^()\\])*)\)/g;
    let s: RegExpExecArray | null;
    while ((s = re.exec(texte)) !== null) morceaux.push(nettoiePdfString(s[1]));
  }
  const t = morceaux.join(" ").replace(/\s+/g, " ").trim();
  return t.length > 0 ? t : null;
}

/** Indexation : texte des documents textuels ; extraction PDF ; images → OCR IA (BAN-05). */
export function extraireTexte(nom: string, type: string, buf: Buffer): string | null {
  const ext = path.extname(nom).toLowerCase();
  if ([".txt", ".csv", ".md", ".json", ".xml", ".html", ".log"].includes(ext) || type.startsWith("text/")) {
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

  let texteExtrait = extraireTexte(nom, type, contenu);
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
