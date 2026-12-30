import express, { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import { prisma } from "../http/prisma";
import { gardeCleIA } from "../http/helpers";
import { aCleIA } from "../services/ia.service";
import {
  affecterFlux, validerSelection, enregistrerSuggestion,
  normaliserTiers, fluxMemeTiers, suggestionDepuisDocuments, corrigerAffectation,
} from "../services/affectation.service";
import { anneesFlux, importerCsvBancaire, listerFlux } from "../services/csv-bancaire.service";
import { recalculerJustificationFlux } from "../services/justification.service";
import { rapprochement } from "../services/banque.service";

/**
 * Routes Flux (affectation bancaire AFF) — chantier 4, étape 4
 * (docs/plan-decoupage-server.md). 10 routes déplacées à l'identique depuis server.ts :
 * la section « Affectation bancaire (AFF) » (GET /flux, POST /flux/import,
 * POST /flux/import-csv — déclaration multi-lignes avec express.text,
 * POST /flux/:id/suggestion, POST /flux/:id/affecter, POST /flux/:id/corriger,
 * POST /flux/valider-selection, GET /flux/memes-tiers, POST /flux/suggestion-document)
 * et GET /flux/rapprochement (BAN-06, auparavant dans la section Banque).
 * Comportement strictement inchangé, corps des handlers préservés octet par octet.
 * Montage dans server.ts : app.use("/api/v1", fluxRouter), à la position de la section
 * AFF ; les chemins ci-dessous sont relatifs à /api/v1. Ordre relatif des routes
 * préservé. Le parseur JSON global (monté avant les routeurs) continue de traiter les
 * corps JSON de /flux/import-csv (express.text ne prend que text/csv, text/plain,
 * application/octet-stream) : contrat d'import inchangé.
 * Filet de sécurité : tests/caracterisation-flux.test.ts (écrits AVANT le déplacement)
 * + tests/affectation.test.ts, tests/affectation-manuelle.test.ts, tests/import-csv.test.ts,
 * tests/uc-rap.test.ts, tests/banque.test.ts, tests/ecarts-corriges.test.ts, passés sans
 * modification après.
 */

const router = Router();

// ---------- Affectation bancaire (AFF) ----------
router.get("/flux", authMiddleware, async (req: AuthRequest, res) => {
  const annee = req.query.annee ? Number(req.query.annee) : undefined; // BAN-18 : filtre par année sélectionnée
  const flux = await listerFlux(
    req.user!.societeId,
    req.query.statut ? String(req.query.statut) : undefined,
    annee && Number.isFinite(annee) ? annee : undefined
  );
  // Années des flux eux-mêmes (pas des seules écritures comptables) : un flux non affecté
  // n'a pas encore d'écriture, son année doit pourtant rester sélectionnable dans le filtre.
  const annees = await anneesFlux(req.user!.societeId);
  res.json({ flux, annee: annee ?? null, anneesFlux: annees });
});

router.post("/flux/import", authMiddleware, async (req: AuthRequest, res) => {
  // MVP : import manuel (simule le flux PSD2)
  const lignes = Array.isArray(req.body) ? req.body : req.body?.flux ?? [];
  const crees = [];
  for (const f of lignes) {
    const c = await prisma.fluxBancaire.create({
      data: {
        societeId: req.user!.societeId,
        date: f.date,
        libelle: f.libelle,
        montant: Number(f.montant),
        reference: f.reference ?? null,
        pieceNom: f.pieceNom ?? null,
        tiers: f.tiers ?? normaliserTiers(String(f.libelle)),
      },
    });
    crees.push(c);
  }
  res.status(201).json({ importes: crees.length });
});

// Mode dégradé (CDC §2.5 / SFD BAN) : import d'un export bancaire annuel CSV
router.post(
  "/flux/import-csv",
  authMiddleware,
  express.text({ type: ["text/csv", "text/plain", "application/octet-stream"], limit: "10mb" }),
  async (req: AuthRequest, res) => {
    const contenu = typeof req.body === "string" ? req.body : req.body?.contenu;
    if (!contenu || typeof contenu !== "string") {
      return res.status(400).json({ code: "BAD_REQUEST", message: "contenu CSV requis (texte brut ou JSON { contenu })" });
    }
    try {
      const resultat = await importerCsvBancaire(req.user!.societeId, contenu);
      res.status(resultat.importes > 0 ? 201 : 200).json(resultat);
    } catch (err) {
      res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
    }
  }
);

// DOC-07 (CFG-02) : si le paramètre transverse cleIaBloquante est actif et qu'aucune clé
// API IA n'est configurée, les appels à la puce IA sont refusés (422) au lieu du repli mock.
// gardeCleIA déplacé dans http/helpers.ts (chantier 4, incrément 2).

router.post("/flux/:id/suggestion", authMiddleware, async (req: AuthRequest, res) => {
  try {
    if (!(await gardeCleIA(req, res))) return;
    const sug = await enregistrerSuggestion(Number(req.params.id), req.user!.societeId);
    res.json({ suggestion: sug, ia: (await aCleIA(req.user!.societeId)) ? "api" : "mock" });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/flux/:id/affecter", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { exerciceId, lignes } = req.body ?? {};
    const r = await affecterFlux(Number(req.params.id), req.user!.societeId, Number(exerciceId), lignes, req.user!.id);
    await recalculerJustificationFlux(Number(req.params.id)); // RG9 (JUS-11/15)
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// Correction d'une affectation : brouillard → supprimé sans OD ; validée → OD inverse d'annulation ; flux remis en A_AFFECTER
router.post("/flux/:id/corriger", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const r = await corrigerAffectation(Number(req.params.id), req.user!.societeId, req.user!.id);
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/flux/valider-selection", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { exerciceId, ids, lignesParFlux } = req.body ?? {};
    const r = await validerSelection(req.user!.societeId, Number(exerciceId), ids ?? [], req.user!.id, lignesParFlux);
    for (const id of (ids ?? []).map(Number)) await recalculerJustificationFlux(id); // RG9
    res.json({ ...r, ia: (await aCleIA(req.user!.societeId)) ? "api" : "mock" });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// AFF-09 : toutes les lignes du même fournisseur / créancier / client
router.get("/flux/memes-tiers", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const fluxId = Number(req.query.fluxId);
    const flux = await fluxMemeTiers(req.user!.societeId, fluxId);
    res.json({ flux });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// AFF-10/12 + UC-RAP-01/02 : « Suggérer l'affectation » depuis un ou N documents déposés
router.post("/flux/suggestion-document", authMiddleware, async (req: AuthRequest, res) => {
  try {
    if (!(await gardeCleIA(req, res))) return;
    const { fluxIds, pieceIds, comptePrincipal, compteInterets, compteCharge } = req.body ?? {};
    if (!Array.isArray(fluxIds) || fluxIds.length === 0) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "fluxIds (tableau non vide) requis" });
    }
    const r = await suggestionDepuisDocuments(req.user!.societeId, fluxIds.map(Number), pieceIds?.map(Number), {
      comptePrincipal, compteInterets, compteCharge,
    });
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// BAN-06 : rapprochement à trois temps (flux + pièce + écriture) avec alertes
router.get("/flux/rapprochement", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await rapprochement(req.user!.societeId));
});

export default router;
