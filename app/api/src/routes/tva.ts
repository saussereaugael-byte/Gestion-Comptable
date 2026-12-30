import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";

import { parametreTva, setParametreTva, calculerDeclaration, validerDeclaration, listerDeclarations } from "../services/tva.service";

/**
 * Routes TVA (TVA-01…06) — chantier 4, étape 1 (docs/plan-decoupage-server.md).
 * Déplacées à l'identique depuis server.ts : comportement strictement inchangé
 * (corps des handlers préservés octet par octet). Le préfixe `/api/v1/tva` est porté
 * par le montage dans server.ts (app.use("/api/v1/tva", tvaRouter)) ; les chemins
 * ci-dessous sont relatifs à ce préfixe.
 * Filet de sécurité : tests/caracterisation-tva.test.ts (écrits AVANT le déplacement)
 * + tests/tva.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- TVA activable/désactivable + déclarations CA3/CA12 (TVA-01…06) ----------
router.get("/parametre", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await parametreTva(req.user!.societeId));
});

router.put("/parametre", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { regime, dateEffet } = req.body ?? {};
    res.json(await setParametreTva(req.user!.societeId, String(regime), String(dateEffet), req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/declarations/calculer", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { exerciceId, periode } = req.body ?? {};
    res.json({ declaration: await calculerDeclaration(req.user!.societeId, Number(exerciceId), String(periode)) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.get("/declarations", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ declarations: await listerDeclarations(req.user!.societeId, req.query.exerciceId ? Number(req.query.exerciceId) : undefined) });
});

router.post("/declarations/:id/valider", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ declaration: await validerDeclaration(req.user!.societeId, Number(req.params.id), req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

export default router;
