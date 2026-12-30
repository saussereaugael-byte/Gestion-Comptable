import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import { prisma } from "../http/prisma";
import { TYPES_SOCIETE, REGIMES_FISCAUX, REGIMES_TVA, exerciceDeLaSociete } from "../http/helpers";
import { audit } from "../services/compta.service";

/**
 * Routes Référentiels (GET/PUT societe CFG-07/08, GET exercices + anneesEcritures HIS-07,
 * GET comptes, GET journaux, GET/POST regles, DELETE regles/:id) — chantier 4, étape 2
 * (docs/plan-decoupage-server.md). Déplacées à l'identique depuis server.ts (3 régions
 * dispersées : section Référentiels, fin de section Organisation, section Affectation) :
 * comportement strictement inchangé, corps des handlers préservés octet par octet.
 * Montage dans server.ts : app.use("/api/v1", referentielsRouter), à la position de la
 * section Référentiels ; les chemins ci-dessous sont relatifs à /api/v1. Ordre relatif des
 * routes préservé. Les routes /exercices/:id/cloturer* (étape 7) restent dans server.ts :
 * le routeur ne les déclare pas et laisse passer (méthodes/formes distinctes).
 * Filet de sécurité : tests/caracterisation-referentiels.test.ts (écrits AVANT le
 * déplacement) + tests/parametres-societe.test.ts + tests/securite-roles-config.test.ts,
 * passés sans modification après.
 */

const router = Router();

// ---------- Référentiels ----------
router.get("/societe", authMiddleware, async (req: AuthRequest, res) => {
  const societe = await prisma.societe.findUnique({ where: { id: req.user!.societeId } });
  res.json({ societe });
});

// CFG-07/08 : mise à jour des paramètres société (dénomination, SIREN, forme juridique, régimes,
// type de société NUMERIQUE/SCI, date d'ouverture d'exercice, guide interne, seuil d'immobilisation,
// durée de conservation). Rôle CLOTURE exigé, modification tracée dans la piste d'audit.
// Constantes TYPES_SOCIETE / REGIMES_FISCAUX / REGIMES_TVA déplacées dans http/helpers.ts (chantier 4, étape 0).

router.put("/societe", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const b = req.body ?? {};
    const data: Record<string, unknown> = {};
    if (b.denomination !== undefined) {
      const v = String(b.denomination).trim();
      if (!v) return res.status(422).json({ code: "UNPROCESSABLE", message: "Dénomination vide" });
      data.denomination = v;
    }
    if (b.siren !== undefined) {
      const v = String(b.siren).trim();
      if (!/^\d{9}$/.test(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: "SIREN invalide : 9 chiffres requis" });
      data.siren = v;
    }
    if (b.adresse !== undefined) data.adresse = b.adresse === null ? null : String(b.adresse).trim();
    if (b.formeJuridique !== undefined) data.formeJuridique = String(b.formeJuridique).trim();
    if (b.regimeFiscal !== undefined) {
      const v = String(b.regimeFiscal);
      if (!REGIMES_FISCAUX.includes(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: `regimeFiscal invalide (${REGIMES_FISCAUX.join(" | ")})` });
      data.regimeFiscal = v;
    }
    if (b.regimeTva !== undefined) {
      const v = String(b.regimeTva);
      if (!REGIMES_TVA.includes(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: `regimeTva invalide (${REGIMES_TVA.join(" | ")})` });
      data.regimeTva = v;
    }
    if (b.typeSociete !== undefined) {
      const v = String(b.typeSociete);
      if (!TYPES_SOCIETE.includes(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: `typeSociete invalide (${TYPES_SOCIETE.join(" | ")})` });
      data.typeSociete = v;
    }
    if (b.dateOuvertureExercice !== undefined) {
      const v = String(b.dateOuvertureExercice).trim();
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: "dateOuvertureExercice au format JJ/MM/AAAA requis" });
      data.dateOuvertureExercice = v;
    }
    if (b.seuilImmobilisation !== undefined) {
      const v = Number(b.seuilImmobilisation);
      if (!Number.isFinite(v) || v < 0) return res.status(422).json({ code: "UNPROCESSABLE", message: "seuilImmobilisation : nombre positif requis" });
      data.seuilImmobilisation = v;
    }
    if (b.dureeConservationAn !== undefined) {
      const v = Number(b.dureeConservationAn);
      if (!Number.isInteger(v) || v < 1) return res.status(422).json({ code: "UNPROCESSABLE", message: "dureeConservationAn : entier ≥ 1 requis" });
      data.dureeConservationAn = v;
    }
    if (b.guideInterne !== undefined) data.guideInterne = b.guideInterne === null ? null : String(b.guideInterne);
    // Paramètres de configuration transverses (restés en Configuration après le dédoublonnage v1.11)
    if (b.controleClotureJustificatifs !== undefined) {
      const v = String(b.controleClotureJustificatifs);
      if (!["ALERTE", "BLOQUANT"].includes(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: "controleClotureJustificatifs : ALERTE | BLOQUANT" });
      data.controleClotureJustificatifs = v; // JUS-33
    }
    if (b.cleIaBloquante !== undefined) data.cleIaBloquante = !!b.cleIaBloquante; // DOC-07 / CFG-02
    const societe = await prisma.societe.update({ where: { id: req.user!.societeId }, data });
    await audit(req.user!.id, "MODIFICATION_SOCIETE", `societe:${societe.id} champs:${Object.keys(data).join(",")}`);
    res.json({ societe });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.get("/exercices", authMiddleware, async (req: AuthRequest, res) => {
  const exercices = await prisma.exercice.findMany({
    where: { societeId: req.user!.societeId },
    orderBy: { annee: "desc" },
  });
  // Années réellement constatées dans les écritures (dates JJ/MM/AAAA) — permet de consulter
  // une année passée (ex. 2022) même si aucun exercice formel n'y est dédié.
  const dates = await prisma.ecriture.findMany({
    where: { exercice: { societeId: req.user!.societeId } },
    select: { date: true },
    distinct: ["date"],
  });
  const anneesEcritures = [...new Set(dates.map((e) => (e.date ?? "").split("/")[2]).filter(Boolean))]
    .map(Number)
    .filter((a) => Number.isFinite(a))
    .sort((a, b) => b - a);
  res.json({ exercices, anneesEcritures });
});

// exerciceDeLaSociete déplacé dans http/helpers.ts (chantier 4, incrément 2).

router.get("/comptes", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const comptes = await prisma.compte.findMany({ where: { exerciceId }, orderBy: { code: "asc" } });
  res.json({ comptes });
});

router.get("/journaux", authMiddleware, async (req: AuthRequest, res) => {
  const journaux = await prisma.journal.findMany({ where: { societeId: req.user!.societeId } });
  res.json({ journaux });
});

// Règles d'affectation
router.get("/regles", authMiddleware, async (req: AuthRequest, res) => {
  const regles = await prisma.regleAffectation.findMany({ where: { societeId: req.user!.societeId } });
  res.json({ regles });
});

router.post("/regles", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  const { nom, critere, valeur, compteCode } = req.body ?? {};
  if (!nom || !critere || !valeur || !compteCode) return res.status(400).json({ code: "BAD_REQUEST", message: "nom, critere, valeur, compteCode requis" });
  const r = await prisma.regleAffectation.create({
    data: { societeId: req.user!.societeId, nom, critere, valeur, compteCode },
  });
  res.status(201).json({ regle: r });
});

router.delete("/regles/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  const r = await prisma.regleAffectation.deleteMany({ where: { id: Number(req.params.id), societeId: req.user!.societeId } });
  if (r.count === 0) return res.status(404).json({ code: "NOT_FOUND", message: "Règle introuvable" });
  res.json({ ok: true });
});

export default router;
