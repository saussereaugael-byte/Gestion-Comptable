import { Response, Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";

import { shineOauthAutorisation, shineOauthCallback } from "../services/banque-connecteurs.service";
import { limiteurRetourPublic } from "../http/rate-limit"; // Durcissement callbacks publics (STD §9.7)

/**
 * OAuth2 Shine par redirection (authorization_code) — BAN-01/03.
 * À monter dans server.ts : app.use("/api/v1/connexions-bancaires", banqueOauthRouter);
 *
 * - GET /SHINE/oauth/autoriser  : renvoie l'URL d'autorisation Shine (JSON { url }).
 *   Auth : header Authorization uniquement (revue sécurité point 3 — le passage du JWT
 *   en query param ?token= a été supprimé : fuite possible dans les logs/proxies/historique).
 *   Le front appelle cette route en fetch avec le header, puis redirige vers l'URL reçue.
 * - GET /SHINE/oauth/callback   : retour Shine (?code&state), échange le code contre le token
 *   (stocké chiffré), puis redirige vers le front /banque?oauth=SHINE_OK (ou JSON si Accept: json).
 */

const router = Router();

router.get("/SHINE/oauth/autoriser", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res: Response) => {
  try {
    const r = await shineOauthAutorisation(req.user!.societeId, req.user!.id);
    res.json(r);
  } catch (e: any) {
    res.status(e.status ?? 500).json({ message: e.message });
  }
});

// Durcissement (STD §9.7, guide MEP §7.2) : rate-limit dédié (limiteurRetourPublic,
// 30/15 min par IP par défaut) — endpoint public exposé par le tunnel cantonné,
// protégé par state token.
router.get("/SHINE/oauth/callback", limiteurRetourPublic(), async (req, res) => {
  try {
    const r = await shineOauthCallback(String(req.query.code ?? ""), String(req.query.state ?? ""));
    if (req.accepts("html") && !req.xhr) {
      const front = (process.env.FRONT_URL ?? "").replace(/\/$/, "");
      res.redirect(`${front}/banque?oauth=SHINE_OK`);
      return;
    }
    res.json(r);
  } catch (e: any) {
    res.status(e.status ?? 500).json({ message: e.message });
  }
});

export default router;
