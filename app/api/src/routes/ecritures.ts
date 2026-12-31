import { Router } from "express";

import { prisma } from "../http/prisma";
import { AuthRequest, authMiddleware, requireRole } from "../auth";
import {
  creerEcriture, validerEcriture, annulerEcriture, devaliderEcriture, modifierEcriture,
  lettrerLignes, listerLettrage, audit, EcritureInput,
} from "../services/compta.service";
import { cleDate } from "../services/csv-bancaire.service";
import { recalculerStatutJustification } from "../services/justification.service";
import { pieceDeLaSociete } from "../services/pieces.service";

/**
 * Routes Écritures (CRUD, validation, exoneration, justification en masse, lettrage) —
 * chantier 4, étape 6 (docs/plan-decoupage-server.md). 12 routes déplacées à
 * l'identique depuis server.ts, issues de 3 régions :
 * - section « Écritures » : GET /ecritures, POST /ecritures, POST /ecritures/:id/valider,
 *   POST /ecritures/valider-masse, GET /ecritures/:id, PUT /ecritures/:id,
 *   POST /ecritures/:id/devalider, POST /ecritures/:id/annuler ;
 * - PUT /ecritures/:id/exoneration (JUS-27) et POST /ecritures/justifier-selection
 *   (JUS-36), voisines de la section Pièces ;
 * - section « Lettrage bancaire (AFF-04) » : POST /ecritures/lettrer, GET /lettrage.
 * Comportement strictement inchangé, corps des handlers préservés octet par octet.
 * Montage dans server.ts : app.use("/api/v1", ecrituresRouter), à la position de la
 * section Écritures ; les chemins ci-dessous sont relatifs à /api/v1. Ordre relatif
 * des routes préservé (aucune capture : les chemins statiques valider-masse,
 * justifier-selection, lettrer ont un nombre de segments distinct des routes
 * paramétrées :id/valider, :id/devalider, :id/annuler, :id/exoneration).
 * Filet de sécurité : tests/caracterisation-ecritures.test.ts (écrits AVANT le
 * déplacement) + tests/api.test.ts, tests/justification.test.ts,
 * tests/cas-limites.test.ts, tests/socle-comptable.test.ts, tests/uc-rap.test.ts,
 * passés sans modification après.
 */

const router = Router();

// ---------- Écritures ----------
router.get("/ecritures", authMiddleware, async (req: AuthRequest, res) => {
  const { exerciceId, statut, compte, annee, justification } = req.query;
  const ecritures = await prisma.ecriture.findMany({
    where: {
      exercice: { societeId: req.user!.societeId },
      ...(exerciceId ? { exerciceId: Number(exerciceId) } : {}),
      ...(statut ? { statut: String(statut) } : {}),
      // JUS-13 : filtre par état de justification (JUSTIFIEE | NON_JUSTIFIEE | EXONEREE)
      ...(justification ? { statutJustification: String(justification) } : {}),
      // filtre par compte (préfixe, ex. "62" → toutes les écritures avec une ligne en 62xx)
      ...(compte ? { lignes: { some: { compte: { code: { startsWith: String(compte) } } } } } : {}),
      // filtre par année de la date d'écriture (JJ/MM/AAAA)
      ...(annee && Number.isFinite(Number(annee)) ? { date: { endsWith: `/${Number(annee)}` } } : {}),
    },
    include: { lignes: { include: { compte: true } }, journal: true },
  });
  // Tri chronologique réel (date JJ/MM/AAAA parsée), du plus récent au plus ancien par défaut
  ecritures.sort((a, b) => cleDate(b.date).localeCompare(cleDate(a.date)) || b.id - a.id);
  res.json({ ecritures });
});

router.post("/ecritures", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const exerciceId = Number(req.body.exerciceId);
    // Revue sécurité point 1 : valider exerciceId en entrée avant toute requête Prisma (400 si non numérique).
    if (!Number.isFinite(exerciceId)) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "exerciceId numérique requis" });
    }
    const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
    // Revue sécurité point 1 : distinguer 404 (exercice inexistant) / 403 (autre société),
    // au lieu de laisser le service métier lever une 422 générique.
    if (!ex) {
      return res.status(404).json({ code: "NOT_FOUND", message: "Exercice introuvable" });
    }
    if (ex.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    }
    const e = await creerEcriture(exerciceId, req.body as EcritureInput, req.user!.id);
    const statut = await recalculerStatutJustification(e.id); // RG9 à la création des lignes (JUS-26)
    res.status(201).json({ ecriture: { ...e, statutJustification: statut ?? e.statutJustification } });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/ecritures/:id/valider", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture d'une autre société" });
    }
    const e = await validerEcriture(Number(req.params.id), req.user!.id);
    // JUS-35 : avertissement si écriture du compte 512 (BQ) validée sans pièce justificative
    let avertissement: string | null = null;
    const eFull = await prisma.ecriture.findUnique({ where: { id: e.id }, include: { journal: true } });
    if (eFull?.journal.code === "BQ" && eFull.statutJustification === "NON_JUSTIFIEE") {
      avertissement = "Écriture du compte 512 validée sans pièce justificative (JUS-35) — OD et versements d'associés (455) exonérés exclus";
      await audit(req.user!.id, "AVERTISSEMENT_VALIDATION_SANS_PIECE", `ecriture:${e.id}`);
    }
    res.json({ ecriture: e, avertissement });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// Validation en masse : plusieurs écritures brouillard validées en un seul clic.
// Les écritures en erreur (déjà validée, déséquilibrée, autre société) sont listées sans bloquer les autres.
router.post("/ecritures/valider-masse", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => Number.isFinite(n)) : [];
  if (!ids.length) return res.status(400).json({ code: "BAD_REQUEST", message: "ids (tableau non vide) requis" });
  const valides: { id: number; numero: string }[] = [];
  const erreurs: { id: number; message: string }[] = [];
  for (const id of ids) {
    try {
      const e0 = await prisma.ecriture.findUnique({ where: { id }, include: { exercice: true } });
      if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
        erreurs.push({ id, message: "Écriture introuvable ou d'une autre société" });
        continue;
      }
      const e = await validerEcriture(id, req.user!.id);
      valides.push({ id, numero: e.numero });
    } catch (err) {
      erreurs.push({ id, message: (err as Error).message });
    }
  }
  res.json({ valides, erreurs });
});

router.get("/ecritures/:id", authMiddleware, async (req: AuthRequest, res) => {
  const e = await prisma.ecriture.findUnique({
    where: { id: Number(req.params.id) },
    include: { exercice: true, lignes: { include: { compte: true } }, journal: true },
  });
  if (!e || e.exercice.societeId !== req.user!.societeId) {
    return res.status(404).json({ code: "NOT_FOUND", message: "Écriture introuvable" });
  }
  res.json({ ecriture: e });
});

// Corrige une écriture EN BROUILLARD (lignes, date, libellé) — une écriture validée passe par dévalidation ou OD inverse
router.put("/ecritures/:id", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture d'une autre société" });
    }
    const e = await modifierEcriture(Number(req.params.id), req.body as EcritureInput, req.user!.id);
    const statut = await recalculerStatutJustification(e.id); // RG9 à la modification des lignes (JUS-26)
    res.json({ ecriture: { ...e, statutJustification: statut ?? e.statutJustification } });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// Dévalide une écriture VALIDEE (retour en brouillard) pour correction — tracé dans l'audit
router.post("/ecritures/:id/devalider", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture d'une autre société" });
    }
    const e = await devaliderEcriture(Number(req.params.id), req.user!.id);
    res.json({ ecriture: e });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/ecritures/:id/annuler", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture d'une autre société" });
    }
    const e = await annulerEcriture(Number(req.params.id), req.user!.id);
    res.json({ ecriture: e });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// JUS-27 (v1.11) : dérogation manuelle de l'obligation de justificatif (versement d'associé)
router.put("/ecritures/:id/exoneration", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const exoneration = !!req.body?.exoneration;
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(404).json({ code: "NOT_FOUND", message: "Écriture introuvable" });
    }
    await prisma.ecriture.update({ where: { id: e0.id }, data: { exonerationJustificatif: exoneration } });
    const statut = await recalculerStatutJustification(e0.id); // RG9
    await audit(req.user!.id, "EXONERATION_JUSTIFICATIF", `ecriture:${e0.id} exoneration:${exoneration} motif:${String(req.body?.motif ?? "")}`);
    res.json({ ecriture: { ...e0, exonerationJustificatif: exoneration, statutJustification: statut }, statutJustification: statut });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// JUS-36 : justification EN MASSE — une même pièce justificative rattachée à toutes les
// écritures sélectionnées (bouton « Justifier la sélection » de l'écran Écritures).
router.post("/ecritures/justifier-selection", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => Number.isFinite(n)) : [];
    const pieceId = Number(req.body?.pieceId);
    if (!ids.length) return res.status(400).json({ code: "BAD_REQUEST", message: "ids (tableau non vide) requis" });
    if (!Number.isFinite(pieceId)) return res.status(400).json({ code: "BAD_REQUEST", message: "pieceId requis" });
    const p = await pieceDeLaSociete(pieceId, req.user!.societeId);
    if (!p) return res.status(404).json({ code: "NOT_FOUND", message: "Pièce introuvable" });
    const ecritures = await prisma.ecriture.findMany({
      where: { id: { in: ids }, exercice: { societeId: req.user!.societeId } },
    });
    if (ecritures.length !== new Set(ids).size) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture introuvable ou d'une autre société" });
    }
    for (const e of ecritures) {
      await prisma.piece.update({ where: { id: p.id }, data: { ecritures: { connect: { id: e.id } } } });
      await recalculerStatutJustification(e.id); // → JUSTIFIEE (JUS-21)
    }
    await audit(req.user!.id, "JUSTIFICATION_SELECTION", `piece:${p.id} ecritures:${ids.join(",")}`);
    res.json({ justifiees: ecritures.map((e) => e.id), pieceId: p.id, statutJustification: "JUSTIFIEE" });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// ---------- Lettrage bancaire (AFF-04) ----------
router.post("/ecritures/lettrer", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { ecritureA, ligneA, ecritureB, ligneB } = req.body ?? {};
    if (!ecritureA || !ecritureB) return res.status(400).json({ code: "BAD_REQUEST", message: "ecritureA et ecritureB requis" });
    res.json(await lettrerLignes(req.user!.societeId, Number(ecritureA), ligneA ? Number(ligneA) : undefined, Number(ecritureB), ligneB ? Number(ligneB) : undefined, req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.get("/lettrage", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ lettrages: await listerLettrage(req.user!.societeId, req.query.code ? String(req.query.code) : undefined) });
});

export default router;
