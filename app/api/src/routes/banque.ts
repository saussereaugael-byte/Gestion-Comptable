import express, { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import {
  connecterCompte, listerConnexions, supprimerConnexion, synchroniser, renouvelerSCA, rappelsSCA, importerCsv, recupererPiecesBanque,
} from "../services/banque.service";
import { importerExportBancaire, decoderContenuExport } from "../services/export-bancaire.service";

/**
 * Routes Banque (connexions PSD2, SCA, synchro, imports CSV/export, BAN-04 pièces) —
 * chantier 4, étape 4 (docs/plan-decoupage-server.md). 9 routes déplacées à l'identique
 * depuis server.ts : la section « Banque : connexions PSD2, SCA, synchro, CSV »
 * (GET/POST /banque/connexions, DELETE /banque/connexions/:id, POST
 * /banque/connexions/:id/synchroniser, POST /banque/connexions/:id/renouveler-sca,
 * GET /banque/rappels-sca, POST /banque/import-csv, POST /banque/import-export) et
 * POST /banque/connexions/:id/pieces (BAN-04, section dédiée). Comportement strictement
 * inchangé, corps des handlers préservés octet par octet. Montage dans server.ts :
 * app.use("/api/v1", banqueRouter), à la position de la section Banque ; les chemins
 * ci-dessous sont relatifs à /api/v1. Ordre relatif des routes préservé.
 * Contrat d'upload binaire inchangé : POST /banque/import-export garde son express.raw
 * 25 Mo et le parseur JSON global (monté avant les routeurs) continue de l'exonérer via
 * EST_UPLOAD_BINAIRE ("/api/v1/banque/import-export"). Le montage du routeur OAuth2
 * existant (routes/banque-oauth.ts, /api/v1/connexions-bancaires) reste dans server.ts.
 * Filet de sécurité : tests/caracterisation-banque.test.ts (écrits AVANT le déplacement)
 * + tests/banque.test.ts, tests/connexions-banques.test.ts, tests/import-csv.test.ts,
 * tests/export-bancaire.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- Banque : connexions PSD2, SCA, synchro, CSV, rapprochement (BAN-01…12) ----------
router.get("/banque/connexions", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ connexions: await listerConnexions(req.user!.societeId) });
});

router.post("/banque/connexions", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { banque, compteIban } = req.body ?? {};
    const c = await connecterCompte(req.user!.societeId, String(banque), String(compteIban), req.user!.id);
    res.status(201).json({ connexion: c });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.delete("/banque/connexions/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    await supprimerConnexion(Number(req.params.id), req.user!.societeId, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// BAN-10 : synchro manuelle du compte sélectionné
router.post("/banque/connexions/:id/synchroniser", authMiddleware, async (req: AuthRequest, res) => {
  const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
  try {
    res.json(await synchroniser(req.user!.societeId, Number(req.params.id), req.user!.id, annee));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// BAN-02 : renouvellement SCA (+90 jours) et rappels avant expiration
router.post("/banque/connexions/:id/renouveler-sca", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json({ connexion: await renouvelerSCA(Number(req.params.id), req.user!.societeId, req.user!.id) });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.get("/banque/rappels-sca", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ rappels: await rappelsSCA(req.user!.societeId) });
});

// BAN-11 : import CSV annualisé (mode dégradé) avec contrôle de doublons
router.post("/banque/import-csv", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { csv, compteIban } = req.body ?? {};
    if (!csv || typeof csv !== "string") return res.status(400).json({ code: "BAD_REQUEST", message: "csv requis" });
    res.status(201).json(await importerCsv(req.user!.societeId, csv, compteIban, req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// BAN-11 : import manuel d'un export comptable bancaire annualisé déposé en fichier (CSV, OFX ou QIF)
router.post("/banque/import-export", authMiddleware, express.raw({ type: "*/*", limit: "25mb" }), async (req: AuthRequest, res) => {
  try {
    const nom = String(req.query.nom ?? "export");
    const contenu = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
    if (contenu.length === 0) return res.status(400).json({ code: "BAD_REQUEST", message: "fichier vide" });
    res.status(201).json(await importerExportBancaire(req.user!.societeId, nom, decoderContenuExport(contenu), req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// ---------- BAN-04 : récupération auto des pièces bancaires + BAN-09 conservation ----------
router.post("/banque/connexions/:id/pieces", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json(await recupererPiecesBanque(req.user!.societeId, Number(req.params.id), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

export default router;
