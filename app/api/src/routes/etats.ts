import { Router } from "express";

import { AuthRequest, authMiddleware } from "../auth";
import { exerciceDeLaSociete } from "../http/helpers";
import { balance, grandLivre } from "../services/compta.service";
import { compteDeResultat, bilan, sig, comparaison } from "../services/cloture.service";

/**
 * Routes États (balance, grand-livre, compte de résultat, bilan, SIG, comparaison) —
 * chantier 4, étape 7 (docs/plan-decoupage-server.md). 6 routes déplacées à
 * l'identique depuis server.ts, issues de 2 régions :
 * - section « États » : GET /etats/balance, GET /etats/grand-livre ;
 * - section « États financiers, comparaison et clôture (HIS-01…06) » :
 *   GET /etats/compte-de-resultat, GET /etats/bilan, GET /etats/sig,
 *   GET /etats/comparaison.
 * Comportement strictement inchangé, corps des handlers préservés octet par octet.
 * Montage dans server.ts : app.use("/api/v1", etatsRouter), à la position de la
 * section États ; les chemins ci-dessous sont relatifs à /api/v1. Les 6 routes sont
 * des GET statiques sans requireRole (authMiddleware seul) : aucune capture possible
 * avec les autres routeurs (aucun ne déclare de chemin /etats).
 * Filet de sécurité : tests/caracterisation-etats.test.ts (écrits AVANT le
 * déplacement) + tests/api.test.ts, tests/cloture.test.ts, tests/etats-fec.test.ts,
 * tests/exports-bilan.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- États ----------
router.get("/etats/balance", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined; // défaut : année de l'exercice
  res.json({ balance: await balance(exerciceId, annee) });
});

router.get("/etats/grand-livre", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee && Number.isFinite(Number(req.query.annee)) ? Number(req.query.annee) : undefined;
  res.json({ grandLivre: await grandLivre(exerciceId, req.query.compte ? String(req.query.compte) : undefined, annee) });
});

// ---------- États financiers, comparaison et clôture (HIS-01…06) ----------
router.get("/etats/compte-de-resultat", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined;
  res.json({ compteDeResultat: await compteDeResultat(exerciceId, annee) });
});

router.get("/etats/bilan", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined;
  res.json({ bilan: await bilan(exerciceId, annee) });
});

router.get("/etats/sig", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined;
  res.json({ sig: await sig(exerciceId, annee) });
});

// HIS-02 : comparaison d'exercices (N par défaut = exercice en cours, puis N-1, N-2…)
router.get("/etats/comparaison", authMiddleware, async (req: AuthRequest, res) => {
  const ids = req.query.exerciceIds ? String(req.query.exerciceIds).split(",").map(Number) : undefined;
  const annees = req.query.annees ? String(req.query.annees).split(",").map(Number).filter((n: number) => Number.isFinite(n)) : undefined;
  res.json(await comparaison(req.user!.societeId, ids, annees));
});

export default router;
