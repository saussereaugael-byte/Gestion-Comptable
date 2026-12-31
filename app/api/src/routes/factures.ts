import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import {
  creerFacture, listerFactures, emettreFacture, cycleFacture, conformite,
  relancerRejet, recevoirFactureFournisseur, comptabiliserFacture,
} from "../services/fe.service";

/**
 * Routes Facturation clients (TRV-01) & facturation électronique (FE-01…06) —
 * chantier 4, étape 7 (docs/plan-decoupage-server.md). 8 routes déplacées à
 * l'identique depuis la section « Facturation clients (TRV-01) + facturation
 * électronique (FE-01…06) » de server.ts : GET /factures, POST /factures,
 * POST /factures/:id/emettre, POST /factures/:id/cycle, POST /factures/:id/relancer,
 * POST /factures/:id/comptabiliser, POST /fe/reception, GET /fe/conformite.
 * Comportement strictement inchangé, corps des handlers préservés octet par octet.
 * Montage dans server.ts : app.use("/api/v1", facturesRouter), à la position de la
 * section ; les chemins ci-dessous sont relatifs à /api/v1. Aucun chevauchement
 * (aucun autre routeur ne déclare de chemin /factures ou /fe ; dans le routeur,
 * les segments littéraux emettre/cycle/relancer/comptabiliser sont distincts).
 * Filet de sécurité : tests/caracterisation-factures.test.ts (écrits AVANT le
 * déplacement) + tests/fe.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- Facturation clients (TRV-01) + facturation électronique (FE-01…06) ----------
router.get("/factures", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ factures: await listerFactures(req.user!.societeId) });
});

router.post("/factures", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.status(201).json({ facture: await creerFacture(req.user!.societeId, req.body ?? {}, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 400 ? "BAD_REQUEST" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/factures/:id/emettre", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ facture: await emettreFacture(Number(req.params.id), req.user!.societeId, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/factures/:id/cycle", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json({ facture: await cycleFacture(Number(req.params.id), req.user!.societeId, String(req.body?.statut), req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 400 ? "BAD_REQUEST" : st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/factures/:id/relancer", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ facture: await relancerRejet(Number(req.params.id), req.user!.societeId, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/factures/:id/comptabiliser", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.status(201).json({ ecriture: await comptabiliserFacture(Number(req.params.id), req.user!.societeId, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

// FE-03 : réception facture fournisseur électronique → flux d'affectation
router.post("/fe/reception", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.status(201).json({ flux: await recevoirFactureFournisseur(req.user!.societeId, req.body ?? {}, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 400 ? "BAD_REQUEST" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

// FE-04 : tableau de conformité
router.get("/fe/conformite", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await conformite(req.user!.societeId));
});

export default router;
