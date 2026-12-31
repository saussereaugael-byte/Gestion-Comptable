import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import { prisma } from "../http/prisma";
import { cloturerExercice, cloturerAnnee, deverrouillerExercice } from "../services/cloture.service";
import { nonJustifieesExercice } from "../services/justification.service";
import { audit } from "../services/compta.service";
import { tranchesISPourAnnee, definirTranchesIS, TRANCHES_IS_DEFAUT } from "../services/parametres-legaux.service";

/**
 * Routes de clôture — chantier 4, étapes 1 et 7 (docs/plan-decoupage-server.md).
 * Contient les routes Barème IS (HIS-11, étape 1) et les routes de clôture (cloturer
 * HIS-06/03/04, cloturer-annee HIS-10, deverrouiller HIS-03/04, étape 7), toutes
 * déplacées à l'identique depuis server.ts : comportement strictement inchangé (corps
 * des handlers préservés octet par octet ; l'import mid-file de server.ts est remonté
 * dans cet en-tête).
 * Montage dans server.ts : app.use("/api/v1", clotureRouter) — les chemins ci-dessous
 * sont relatifs à /api/v1 (le routeur accueille des préfixes variés : /bareme-is,
 * /exercices/:id/cloturer…).
 * Filet de sécurité : tests/caracterisation-bareme-is.test.ts et
 * tests/caracterisation-cloture.test.ts (écrits AVANT chaque déplacement) +
 * tests/bareme-is.test.ts, tests/cloture.test.ts, tests/cloture-annee.test.ts,
 * tests/etat-cloture.test.ts, passés sans modification après.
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


// ---------- Clôture guidée (HIS-06/03/04), clôture manuelle d'année (HIS-10) et déverrouillage (HIS-03/04) — déplacées depuis server.ts (chantier 4, étape 7) ----------
// HIS-06 + HIS-03 + HIS-04 : clôture guidée, report à nouveau, dérogation tracée
router.post("/exercices/:id/cloturer", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const ex = await prisma.exercice.findUnique({ where: { id: Number(req.params.id) }, include: { societe: true } });
    if (!ex || ex.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    }
    const dateCloture = String(req.body?.dateCloture ?? `31/12/${ex.annee}`);
    // Garde-fou : la date de clôture doit être une date de l'année de l'exercice clôturé
    // (évite de clôturer l'exercice 2026 avec une date 2022 à cause d'un filtre d'année actif côté front)
    const mDate = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateCloture);
    if (!mDate || Number(mDate[3]) !== ex.annee) {
      return res.status(422).json({ code: "DATE_CLOTURE_HORS_EXERCICE", message: `dateCloture invalide : une date de l'année de l'exercice (${ex.annee}) est attendue, ex. 31/12/${ex.annee}` });
    }
    // JUS-33 : contrôle à la clôture — écritures 512 non justifiées de l'exercice (exonérées exclues)
    const nbNonJustifiees = await nonJustifieesExercice(ex.id);
    const mode = ex.societe.controleClotureJustificatifs ?? "ALERTE"; // paramètre transverse de Configuration
    if (nbNonJustifiees > 0 && mode === "BLOQUANT") {
      await audit(req.user!.id, "CLOTURE_BLOQUEE_NON_JUSTIFIEES", `exercice:${ex.id} nb:${nbNonJustifiees}`);
      return res.status(422).json({
        code: "NON_JUSTIFIEES",
        message: `${nbNonJustifiees} écriture(s) du compte 512 non justifiée(s) dans l'exercice — contrôle bloquant (JUS-33)`,
        nonJustifiees: nbNonJustifiees,
      });
    }
    const r = await cloturerExercice(Number(req.params.id), req.user!.societeId, req.user!.id, dateCloture);
    const avertissementJustificatifs = nbNonJustifiees > 0 ? { nonJustifiees: nbNonJustifiees, mode } : null;
    if (avertissementJustificatifs) {
      await audit(req.user!.id, "AVERTISSEMENT_CLOTURE_NON_JUSTIFIEES", `exercice:${ex.id} nb:${nbNonJustifiees}`);
    }
    res.json({ ...r, avertissementJustificatifs });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// ---------- Clôture manuelle d'année, déverrouillage (HIS-10/03/04) ----------

// HIS-10 : clôture manuelle (rattrapage) d'une ANNÉE passée non clôturée — avec le filtre année de la page États.
// Aucun nouvel exercice ouvert, aucun verrouillage : IS + soldation 6/7 contre 120 (31/12/annee)
// + report à nouveau des classes 1-5 contre 119 (01/01/annee+1), le tout dans l'exercice support.
router.post("/exercices/:id/cloturer-annee", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const ex = await prisma.exercice.findUnique({ where: { id: Number(req.params.id) } });
    if (!ex || ex.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    }
    const annee = Number(req.body?.annee);
    if (!Number.isInteger(annee)) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "annee (entier) requis" });
    }
    const r = await cloturerAnnee(Number(req.params.id), req.user!.societeId, req.user!.id, annee, req.body?.dateCloture ? String(req.body.dateCloture) : undefined);
    res.json({ ...r, exerciceVerrouille: false, nouvelExercice: null });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 409 ? "DEJA_CLOTUREE" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/exercices/:id/deverrouiller", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { motif } = req.body ?? {};
    const r = await deverrouillerExercice(Number(req.params.id), req.user!.societeId, req.user!.id, String(motif ?? ""));
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

export default router;
