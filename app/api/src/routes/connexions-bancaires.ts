import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import {
  listerFournisseurs, enregistrerIdentifiants, supprimerIdentifiants, testerConnexion, synchroniserFournisseur, rapatrierViaConnecteurStudio, anneesDisponiblesStudio, fournisseurValide,
} from "../services/banque-connecteurs.service";

/**
 * Routes Connexions bancaires réelles Qonto / Shine (BAN-01/02/03/10, BAN-17/18) —
 * chantier 4, étape 4 (docs/plan-decoupage-server.md). 7 routes déplacées à l'identique
 * depuis la section « Connexions bancaires réelles Qonto / Shine » de server.ts :
 * GET /connexions-bancaires, PUT/DELETE /connexions-bancaires/:fournisseur, POST
 * /connexions-bancaires/:fournisseur/tester, POST
 * /connexions-bancaires/:fournisseur/synchroniser, GET
 * /connexions-bancaires/:fournisseur/annees-disponibles (BAN-18), POST
 * /connexions-bancaires/:fournisseur/charger-ia (BAN-17). Comportement strictement
 * inchangé, corps des handlers préservés octet par octet. Montage dans server.ts :
 * app.use("/api/v1", connexionsBancairesRouter), juste après le montage du routeur
 * OAuth2 existant (app.use("/api/v1/connexions-bancaires", banqueOauthRouter)) qui
 * RESTE dans server.ts — l'ordre relatif est préservé et aucun chemin ne se chevauche
 * (les routes OAuth sont /SHINE/oauth/*, les présentes /:fournisseur/*).
 * Identifiants chiffrés au repos (cleApi BANQUE_<FOURNISSEUR>, AES-256-GCM), jamais
 * renvoyés — logique des services inchangée.
 * Filet de sécurité : tests/caracterisation-connexions-bancaires.test.ts (écrits AVANT
 * le déplacement) + tests/connexions-banques.test.ts, tests/connecteur-studio.test.ts,
 * tests/oauth-shine.test.ts, passés sans modification après.
 */

const router = Router();

router.get("/connexions-bancaires", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await listerFournisseurs(req.user!.societeId));
});

router.put("/connexions-bancaires/:fournisseur", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const r = await enregistrerIdentifiants(req.user!.societeId, req.params.fournisseur, req.body?.identifiants ?? {}, req.user!.id);
    res.status(200).json(r);
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : st === 400 ? "BAD_REQUEST" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.delete("/connexions-bancaires/:fournisseur", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json(await supprimerIdentifiants(req.user!.societeId, req.params.fournisseur, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/connexions-bancaires/:fournisseur/tester", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json(await testerConnexion(req.user!.societeId, req.params.fournisseur, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_CONNEXION", message: (err as Error).message });
  }
});

router.post("/connexions-bancaires/:fournisseur/synchroniser", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
    res.json(await synchroniserFournisseur(req.user!.societeId, req.params.fournisseur, req.user!.id, annee));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_SYNCHRO", message: (err as Error).message });
  }
});

// BAN-18 : années réellement disponibles chez le connecteur Studio Shine (peuple le filtre « Année à charger »)
router.get("/connexions-bancaires/:fournisseur/annees-disponibles", authMiddleware, async (req: AuthRequest, res) => {
  try {
    if (!fournisseurValide(req.params.fournisseur)) {
      return res.status(404).json({ code: "INCONNU", message: "Fournisseur inconnu" });
    }
    if (req.params.fournisseur.toUpperCase() !== "SHINE") {
      return res.status(422).json({ code: "UNPROCESSABLE", message: "Les années disponibles via connecteur Studio ne sont prévues que pour SHINE" });
    }
    res.json(await anneesDisponiblesStudio(req.user!.societeId));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_ANNEE_DISPONIBLES", message: (err as Error).message });
  }
});

// BAN-17 : chargement IA direct via le connecteur Studio Shine (sans tenter la connexion directe Shine)
router.post("/connexions-bancaires/:fournisseur/charger-ia", authMiddleware, async (req: AuthRequest, res) => {
  try {
    if (!fournisseurValide(req.params.fournisseur)) {
      return res.status(404).json({ code: "INCONNU", message: "Fournisseur inconnu" });
    }
    if (req.params.fournisseur.toUpperCase() !== "SHINE") {
      return res.status(422).json({ code: "UNPROCESSABLE", message: "Le chargement IA par connecteur Studio n'est prévu que pour SHINE" });
    }
    const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
    res.json(await rapatrierViaConnecteurStudio(req.user!.societeId, annee, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : "ECHEC_CHARGEMENT_IA", message: (err as Error).message });
  }
});

export default router;
