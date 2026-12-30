import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import { audit } from "../services/compta.service";
import { tranchesISPourAnnee, definirTranchesIS, TRANCHES_IS_DEFAUT } from "../services/parametres-legaux.service";

/**
 * Routes de clôture — chantier 4, étape 1 (docs/plan-decoupage-server.md).
 * Contient pour l'instant les routes Barème IS (HIS-11), déplacées à l'identique depuis
 * server.ts : comportement strictement inchangé (corps des handlers préservés octet par
 * octet ; l'import mid-file de server.ts est remonté dans cet en-tête). Les routes de
 * clôture elles-mêmes (cloturer / deverrouiller / cloturer-annee, HIS-03/04/06/10)
 * rejoindront ce routeur à l'étape 7 du plan.
 * Montage dans server.ts : app.use("/api/v1", clotureRouter) — les chemins ci-dessous
 * sont relatifs à /api/v1 (le routeur accueillera des préfixes variés : /bareme-is,
 * /exercices/:id/cloturer…).
 * Filet de sécurité : tests/caracterisation-bareme-is.test.ts (écrits AVANT le déplacement)
 * + tests/bareme-is.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- Barème IS (paramètre légal national, tranches par année d'application) ----------

// GET : tranches effectives pour une année (table, sinon barème légal par défaut)
router.get("/bareme-is", authMiddleware, async (req: AuthRequest, res) => {
  const annee = Number(req.query.annee ?? new Date().getFullYear());
  const tranches = await tranchesISPourAnnee(annee);
  res.json({ annee, tranches, parDefaut: tranches === TRANCHES_IS_DEFAUT });
});

// PUT : remplace les tranches d'une année d'application (réservé ADMINISTRATEUR — paramètre légal national)
router.put("/bareme-is", authMiddleware, requireRole("ADMINISTRATEUR"), async (req: AuthRequest, res) => {
  try {
    const anneeApplication = Number(req.body?.anneeApplication);
    const tranches = Array.isArray(req.body?.tranches) ? req.body.tranches : [];
    if (!Number.isInteger(anneeApplication)) return res.status(400).json({ code: "BAD_REQUEST", message: "anneeApplication (entier) requis" });
    for (const t of tranches) {
      if (!Number.isFinite(Number(t.ordre)) || !Number.isFinite(Number(t.taux))) {
        return res.status(422).json({ code: "UNPROCESSABLE", message: "chaque tranche exige ordre et taux" });
      }
    }
    const normalisees = tranches.map((t: any, i: number) => ({
      ordre: Number(t.ordre ?? i + 1),
      seuilCaHtMax: t.seuilCaHtMax === null || t.seuilCaHtMax === undefined ? null : Number(t.seuilCaHtMax),
      taux: Number(t.taux),
      plafondBenefice: t.plafondBenefice === null || t.plafondBenefice === undefined ? null : Number(t.plafondBenefice),
    }));
    await definirTranchesIS(anneeApplication, normalisees);
    await audit(req.user!.id, "MODIFICATION_BAREME_IS", `annee:${anneeApplication} tranches:${normalisees.length}`);
    res.json({ anneeApplication, tranches: await tranchesISPourAnnee(anneeApplication) });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

export default router;
