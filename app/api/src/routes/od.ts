import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import { prisma } from "../http/prisma";
import { exigeExerciceDeLaSociete, gardeCleIA } from "../http/helpers";
import { audit } from "../services/compta.service";
import { aCleIA } from "../services/ia.service";
import {
  creerModele, listerModeles, supprimerModele, genererDepuisModele, executerModelesDus,
  odRegularisation, suggestionOD, suggestionODia, REGULARISATIONS,
} from "../services/od.service";

/**
 * Routes OD (OD-02 modèles récurrents, OD-03 régularisations guidées, OD-05 puce IA à la
 * demande, profils de régularisation prédéfinis) — chantier 4, étape 3
 * (docs/plan-decoupage-server.md). Déplacées à l'identique depuis les sections « OD
 * récurrentes et régularisation » et « Profils de régularisation prédéfinis » de
 * server.ts : comportement strictement inchangé, corps des handlers préservés octet par
 * octet. Montage dans server.ts : app.use("/api/v1", odRouter), à la position de la
 * section OD ; les chemins ci-dessous sont relatifs à /api/v1. Ordre relatif des routes
 * préservé (notamment /od-modeles/:id/generer avant /od-modeles/executer).
 * Filet de sécurité : tests/caracterisation-od.test.ts (écrits AVANT le déplacement) +
 * tests/od.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- OD récurrentes et régularisation (OD-02/03/05) ----------
router.get("/od-modeles", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ modeles: await listerModeles(req.user!.societeId) });
});

router.post("/od-modeles", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const m = await creerModele(req.user!.societeId, req.body ?? {});
    res.status(201).json({ modele: m });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.delete("/od-modeles/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    await supprimerModele(Number(req.params.id), req.user!.societeId, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// exigeExerciceDeLaSociete déplacé dans http/helpers.ts (chantier 4, incrément 2).

router.post("/od-modeles/:id/generer", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { exerciceId, date } = req.body ?? {};
    if (!(await exigeExerciceDeLaSociete(Number(exerciceId), req.user!.societeId, res))) return;
    const r = await genererDepuisModele(Number(req.params.id), req.user!.societeId, Number(exerciceId), req.user!.id, date);
    res.status(201).json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/od-modeles/executer", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { exerciceId } = req.body ?? {};
    if (!(await exigeExerciceDeLaSociete(Number(exerciceId), req.user!.societeId, res))) return;
    res.json(await executerModelesDus(req.user!.societeId, Number(exerciceId), req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.get("/od/regularisations", authMiddleware, (_req: AuthRequest, res) => {
  res.json({ regularisations: REGULARISATIONS });
});

router.post("/od/regularisation", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { exerciceId, type, lignes, date } = req.body ?? {};
    if (!(await exigeExerciceDeLaSociete(Number(exerciceId), req.user!.societeId, res))) return;
    const e = await odRegularisation(req.user!.societeId, Number(exerciceId), String(type), lignes, req.user!.id, date);
    res.status(201).json({ ecriture: e });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// OD-05 : puce IA à la demande sur le formulaire OD (jamais automatique)
router.post("/od/suggestion", authMiddleware, async (req: AuthRequest, res) => {
  if (!(await gardeCleIA(req, res))) return;
  const { libelle, montant } = req.body ?? {};
  if (!libelle) return res.status(400).json({ code: "BAD_REQUEST", message: "libelle requis" });
  const m = montant ? Number(montant) : undefined;
  if (await aCleIA(req.user!.societeId)) {
    try {
      const sug = await suggestionODia(req.user!.societeId, String(libelle), m);
      if (sug) return res.json({ suggestion: sug, ia: "api" });
    } catch {
      // appel IA indisponible → repli sur le mock déterministe
    }
  }
  res.json({ suggestion: suggestionOD(String(libelle), m), ia: "mock" });
});

// ---------- Profils de régularisation prédéfinis (structures d'OD réutilisables) ----------
router.get("/profils-regularisation", authMiddleware, async (req: AuthRequest, res) => {
  const profils = await prisma.profilRegularisation.findMany({
    where: { societeId: req.user!.societeId, actif: true },
    orderBy: { nom: "asc" },
  });
  res.json({
    profils: profils.map((p) => ({
      id: p.id,
      nom: p.nom,
      description: p.description,
      lignes: JSON.parse(p.lignes),
    })),
  });
});

router.post("/profils-regularisation", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { nom, description, lignes } = req.body ?? {};
    if (!nom || !Array.isArray(lignes) || lignes.length === 0) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "nom et lignes (tableau non vide) requis" });
    }
    const p = await prisma.profilRegularisation.create({
      data: {
        societeId: req.user!.societeId,
        nom: String(nom),
        description: String(description ?? ""),
        lignes: JSON.stringify(lignes),
      },
    });
    await audit(req.user!.id, "CREATION_PROFIL_REGULARISATION", `profil:${p.id} nom:${p.nom}`);
    res.status(201).json({
      profil: { id: p.id, nom: p.nom, description: p.description, lignes: JSON.parse(p.lignes) },
    });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.delete("/profils-regularisation/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const p = await prisma.profilRegularisation.findFirst({
      where: { id: Number(req.params.id), societeId: req.user!.societeId },
    });
    if (!p) return res.status(404).json({ code: "NOT_FOUND", message: "Profil introuvable" });
    await prisma.profilRegularisation.update({ where: { id: p.id }, data: { actif: false } });
    await audit(req.user!.id, "SUPPRESSION_PROFIL_REGULARISATION", `profil:${p.id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

export default router;
