import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";

import { genererLiasse, validerLiasse, envoyerLiasse, suivreLiasse, listerLiasses, exportEdiTexte, exportEdiPdf, calendrierFiscal } from "../services/edi.service";

/**
 * Routes EDI fiscal annuel (EDI-01…09) — chantier 4, étape 1 (docs/plan-decoupage-server.md).
 * Déplacées à l'identique depuis server.ts : comportement strictement inchangé
 * (corps des handlers préservés octet par octet). Le préfixe `/api/v1/edi` est porté
 * par le montage dans server.ts (app.use("/api/v1/edi", ediRouter)) ; les chemins
 * ci-dessous sont relatifs à ce préfixe. Ordre relatif des routes préservé
 * (statiques avant paramétrées quand le même motif pourrait capturer).
 * Filet de sécurité : tests/caracterisation-edi.test.ts (écrits AVANT le déplacement)
 * + tests/edi.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- EDI fiscal annuel (EDI-01…09) ----------
router.post("/liasses/generer", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { exerciceId, type } = req.body ?? {};
    res.status(201).json(await genererLiasse(req.user!.societeId, Number(exerciceId), String(type), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.get("/liasses", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ liasses: await listerLiasses(req.user!.societeId, req.query.exerciceId ? Number(req.query.exerciceId) : undefined) });
});

router.post("/liasses/:id/valider", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ liasse: await validerLiasse(req.user!.societeId, Number(req.params.id), req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/liasses/:id/envoyer", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json(await envoyerLiasse(req.user!.societeId, Number(req.params.id), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/liasses/:id/statut", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ liasse: await suivreLiasse(req.user!.societeId, Number(req.params.id), String(req.body?.statut) as "ACCEPTE" | "REJET") });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

// EDI-06 : mode dégradé — export EDI texte ou PDF téléversable
router.get("/liasses/:id/export", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (String(req.query.format) === "pdf") {
      const pdf = await exportEdiPdf(id, req.user!.societeId);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=liasse-edi.pdf");
      return res.send(pdf);
    }
    const texte = await exportEdiTexte(id, req.user!.societeId);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename=liasse-edi.txt");
    res.send(texte);
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

// EDI-07 : calendrier fiscal + rappels
router.get("/calendrier", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await calendrierFiscal(req.user!.societeId));
});

export default router;
