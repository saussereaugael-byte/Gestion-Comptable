import express, { Router } from "express";

import { prisma } from "../http/prisma";
import { AuthRequest, authMiddleware, requireRole } from "../auth";
import { audit } from "../services/compta.service";
import {
  deposerPiece, listerPieces, pieceDeLaSociete, rattacherPiece, supprimerPiece,
  metaPiece, cheminAbsolu, ErreurDoublon, ErreurTaille, TAILLE_MAX_PIECE,
} from "../services/pieces.service";
import {
  recalculerStatutJustification, recalculerJustificationsPiece,
  compteursJustification,
} from "../services/justification.service";

/**
 * Routes Pièces justificatives & justification (compteurs, lots de transmission) —
 * chantier 4, étape 5 (docs/plan-decoupage-server.md). 12 routes déplacées à
 * l'identique depuis server.ts : la section « Pièces justificatives (AFF-06/08/11,
 * BAN-08/12) » (POST /pieces — upload binaire express.raw —, GET /pieces, GET
 * /pieces/:id/ecritures, POST /pieces/:id/ecritures, GET /pieces/:id, GET
 * /pieces/:id/fichier, POST /pieces/:id/rattacher, DELETE /pieces/:id) et la section
 * « Justification des écritures : compteurs et lots de transmission (SFD §6.14) »
 * (GET /justificatifs/compteurs, GET /justificatifs/lots, POST /justificatifs/lots,
 * POST /justificatifs/lots/:id/transmettre). Comportement strictement inchangé, corps
 * des handlers préservés octet par octet. Montage dans server.ts :
 * app.use("/api/v1", piecesRouter), à la position de la section Pièces ; les chemins
 * ci-dessous sont relatifs à /api/v1. Ordre relatif des routes préservé. Contrat
 * d'upload binaire inchangé : POST /pieces garde son express.raw (limite dérivée de
 * TAILLE_MAX_PIECE) et le parseur JSON global (monté avant les routeurs) continue de
 * l'exonérer via EST_UPLOAD_BINAIRE ("/api/v1/pieces", chemin complet visible avant
 * routage). PUT /ecritures/:id/exoneration et POST /ecritures/justifier-selection,
 * voisines dans server.ts, restent à l'étape 6 (domaine ecritures). Filet de sécurité :
 * tests/caracterisation-pieces.test.ts (écrits AVANT le déplacement) +
 * tests/pieces.test.ts, tests/justification.test.ts, tests/fec-pieces.test.ts, passés
 * sans modification après.
 */

const router = Router();

// ---------- Pièces justificatives (AFF-06/08/11, BAN-08/12) ----------
router.post("/pieces", authMiddleware, express.raw({ type: "*/*", limit: `${Math.ceil(TAILLE_MAX_PIECE / 1024 / 1024) + 1}mb` }), async (req: AuthRequest, res) => {
  try {
    const nom = String(req.query.nom ?? "document");
    const type = String(req.headers["content-type"] ?? "application/octet-stream");
    const fluxId = req.query.fluxId ? Number(req.query.fluxId) : undefined;
    const ecritureId = req.query.ecritureId ? Number(req.query.ecritureId) : undefined;
    const categorie = req.query.categorie ? String(req.query.categorie) : undefined; // BAN-13/14 : FACTURE | RELEVE
    // Chantier 1 FEC : date métier du document (JJ/MM/AAAA), optionnelle — alimente PieceDate.
    const datePiece = req.query.datePiece ? String(req.query.datePiece) : undefined;
    if (datePiece && !/^\d{2}\/\d{2}\/\d{4}$/.test(datePiece)) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "datePiece au format JJ/MM/AAAA requis" });
    }
    if (!fluxId && !ecritureId && !categorie) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "fluxId, ecritureId ou categorie requis" });
    }
    const contenu = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
    if (contenu.length === 0) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "contenu vide" });
    }
    const piece = await deposerPiece({
      societeId: req.user!.societeId,
      utilisateurId: req.user!.id,
      nom,
      type,
      contenu,
      fluxId,
      ecritureId,
      categorie,
      datePiece,
    });
    await recalculerJustificationsPiece(piece.id); // RG9 (JUS-11)
    res.status(201).json({ piece: metaPiece(piece) });
  } catch (err) {
    if (err instanceof ErreurDoublon) {
      return res.status(409).json({
        code: "DOUBLON",
        message: err.message,
        piece: { id: err.piece.id, nom: err.piece.nom, empreinte: err.piece.empreinte },
      });
    }
    if (err instanceof ErreurTaille) {
      return res.status(413).json({ code: "TROP_GROS", message: err.message, maxOctets: TAILLE_MAX_PIECE });
    }
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.get("/pieces", authMiddleware, async (req: AuthRequest, res) => {
  const tri = String(req.query.tri ?? "");
  const pieces = await listerPieces(req.user!.societeId, {
    fluxId: req.query.fluxId ? Number(req.query.fluxId) : undefined,
    ecritureId: req.query.ecritureId ? Number(req.query.ecritureId) : undefined,
    categorie: req.query.categorie ? String(req.query.categorie) : undefined,
  });
  // JUS-16 (v1.12) : classement par exercice et ordre chronologique du bac de pièces
  if (tri === "exercice,date") {
    const brut = await prisma.piece.findMany({
      where: { societeId: req.user!.societeId },
      include: { ecriture: { include: { exercice: true } } },
      orderBy: { createdAt: "asc" },
    });
    brut.sort((a, b) => (a.ecriture?.exercice?.annee ?? 0) - (b.ecriture?.exercice?.annee ?? 0) || a.createdAt.getTime() - b.createdAt.getTime());
    return res.json({ pieces: brut.map(metaPiece) });
  }
  res.json({ pieces: pieces.map(metaPiece) });
});

// JUS-16 (v1.12) : vue depuis la pièce — liste des écritures rattachées (lien bidirectionnel)
router.get("/pieces/:id/ecritures", authMiddleware, async (req: AuthRequest, res) => {
  const p = await prisma.piece.findUnique({
    where: { id: Number(req.params.id) },
    include: { ecriture: { include: { exercice: true } }, ecritures: { include: { exercice: true } } },
  });
  if (!p || p.societeId !== req.user!.societeId) return res.status(404).json({ code: "NOT_FOUND", message: "Pièce introuvable" });
  const map = new Map<number, any>();
  if (p.ecriture) map.set(p.ecriture.id, p.ecriture);
  for (const e of p.ecritures) map.set(e.id, e);
  res.json({ ecritures: [...map.values()] });
});

// JUS-25 (v1.11/1.12) : rattachement one-to-many d'un justificatif commun à de nouvelles écritures
router.post("/pieces/:id/ecritures", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const ids: number[] = Array.isArray(req.body?.ecritureIds) ? req.body.ecritureIds.map(Number).filter((n: number) => Number.isFinite(n)) : [];
    if (!ids.length) return res.status(400).json({ code: "BAD_REQUEST", message: "ecritureIds (tableau non vide) requis" });
    const p = await pieceDeLaSociete(Number(req.params.id), req.user!.societeId);
    if (!p) return res.status(404).json({ code: "NOT_FOUND", message: "Pièce introuvable" });
    const ecritures = await prisma.ecriture.findMany({ where: { id: { in: ids }, exercice: { societeId: req.user!.societeId } } });
    if (ecritures.length !== ids.length) return res.status(403).json({ code: "FORBIDDEN", message: "Écriture introuvable ou d'une autre société" });
    for (const e of ecritures) {
      await prisma.piece.update({ where: { id: p.id }, data: { ecritures: { connect: { id: e.id } } } });
      await recalculerStatutJustification(e.id); // → JUSTIFIEE (JUS-21)
    }
    await audit(req.user!.id, "RATTACHEMENT_PIECE_COMMUNE", `piece:${p.id} ecritures:${ids.join(",")}`);
    res.status(201).json({ piece: metaPiece(await pieceDeLaSociete(p.id, req.user!.societeId) as any) });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.get("/pieces/:id", authMiddleware, async (req: AuthRequest, res) => {
  const p = await pieceDeLaSociete(Number(req.params.id), req.user!.societeId);
  if (!p) return res.status(404).json({ code: "NOT_FOUND", message: "Pièce introuvable" });
  res.json({ piece: { ...metaPiece(p), texteExtrait: p.texteExtrait } });
});

router.get("/pieces/:id/fichier", authMiddleware, async (req: AuthRequest, res) => {
  const p = await pieceDeLaSociete(Number(req.params.id), req.user!.societeId);
  const abs = p && cheminAbsolu(p);
  if (!p || !abs) return res.status(404).json({ code: "NOT_FOUND", message: "Pièce introuvable" });
  res.download(abs, p.nom);
});

router.post("/pieces/:id/rattacher", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { fluxId, ecritureId } = req.body ?? {};
    const p = await rattacherPiece(Number(req.params.id), req.user!.societeId, { fluxId, ecritureId }, req.user!.id);
    await recalculerJustificationsPiece(p.id); // RG9 (JUS-11/14)
    res.json({ piece: metaPiece(p) });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.delete("/pieces/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const avant = await prisma.piece.findUnique({ where: { id: Number(req.params.id) } });
    await supprimerPiece(Number(req.params.id), req.user!.societeId, req.user!.id);
    if (avant) await recalculerJustificationsPiece(avant.id); // RG9 (détachement)
    res.json({ ok: true });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// ---------- Justification des écritures : compteurs et lots de transmission (SFD §6.14) ----------
// JUS-32 : compteurs du tableau de bord (écritures 512 non justifiées, pièces en attente de transmission)
router.get("/justificatifs/compteurs", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = req.query.exerciceId ? Number(req.query.exerciceId) : undefined;
  if (exerciceId) {
    const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
    if (!ex || ex.societeId !== req.user!.societeId) return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  res.json({ compteurs: await compteursJustification(req.user!.societeId, exerciceId) });
});

// JUS-30/34 : lots de justificatifs à transmettre (A_TRANSMETTRE → TRANSMIS → ACCUSE_RECEPTION_RECU)
router.get("/justificatifs/lots", authMiddleware, async (req: AuthRequest, res) => {
  const lots = await prisma.lotTransmission.findMany({
    where: { societeId: req.user!.societeId },
    orderBy: { id: "desc" },
  });
  res.json({ lots });
});

router.post("/justificatifs/lots", authMiddleware, async (req: AuthRequest, res) => {
  const nom = String(req.body?.nom ?? "").trim();
  if (!nom) return res.status(400).json({ code: "BAD_REQUEST", message: "nom requis" });
  const ecritureIds: number[] = Array.isArray(req.body?.ecritureIds) ? req.body.ecritureIds.map(Number).filter((n: number) => Number.isFinite(n)) : [];
  const pieceIds: number[] = Array.isArray(req.body?.pieceIds) ? req.body.pieceIds.map(Number).filter((n: number) => Number.isFinite(n)) : [];
  const lot = await prisma.lotTransmission.create({
    data: {
      societeId: req.user!.societeId,
      nom,
      ecritureIds: JSON.stringify(ecritureIds),
      pieceIds: JSON.stringify(pieceIds),
      createdBy: req.user!.id,
    },
  });
  await audit(req.user!.id, "CREATION_LOT_TRANSMISSION", `lot:${lot.id} nom:${nom}`);
  res.status(201).json({ lot });
});

router.post("/justificatifs/lots/:id/transmettre", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  const lot = await prisma.lotTransmission.findUnique({ where: { id: Number(req.params.id) } });
  if (!lot || lot.societeId !== req.user!.societeId) return res.status(404).json({ code: "NOT_FOUND", message: "Lot introuvable" });
  const accuse = req.body?.accuse ? String(req.body.accuse) : null;
  const maj = await prisma.lotTransmission.update({
    where: { id: lot.id },
    data: {
      statut: accuse ? "ACCUSE_RECEPTION_RECU" : "TRANSMIS",
      envoyeLe: new Date().toLocaleString("fr-FR"),
      accuse: accuse ?? lot.accuse,
    },
  });
  await audit(req.user!.id, "TRANSMISSION_LOT", `lot:${lot.id} statut:${maj.statut}`);
  res.json({ lot: maj });
});

export default router;
