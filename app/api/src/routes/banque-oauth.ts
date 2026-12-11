import { NextFunction, Response, Router } from "express";

import { AuthRequest, authMiddleware, requireRole, verifyToken } from "../auth";

import { shineOauthAutorisation, shineOauthCallback } from "../services/banque-connecteurs.service";

/**
 * OAuth2 Shine par redirection (authorization_code) — BAN-01/03.
 * À monter dans server.ts : app.use("/api/v1/connexions-bancaires", banqueOauthRouter);
 *
 * - GET /SHINE/oauth/autoriser  : renvoie l'URL d'autorisation Shine (302 navigateur).
 *   Auth : header Authorization, ou ?token= pour une navigation plein écran depuis le front.
 * - GET /SHINE/oauth/callback   : retour Shine (?code&state), échange le code contre le token
 *   (stocké chiffré), puis redirige vers le front /banque?oauth=SHINE_OK (ou JSON si Accept: json).
 */

function authHeaderOuQuery(req: AuthRequest, res: Response, next: NextFunction): void {
  if (!req.headers.authorization && typeof req.query.token === "string" && req.query.token) {
    try {
      const p = verifyToken(req.query.token);
      req.user = { id: p.sub, email: p.email, role: p.role, societeId: p.societeId };
      next();
      return;
    } catch {
      res.status(401).json({ code: "TOKEN_INVALID", message: "Token invalide ou expiré" });
      return;
    }
  }
  authMiddleware(req, res, next);
}

const router = Router();

router.get("/SHINE/oauth/autoriser", authHeaderOuQuery, requireRole("CLOTURE"), async (req: AuthRequest, res: Response) => {
  try {
    const r = await shineOauthAutorisation(req.user!.societeId, req.user!.id);
    res.json(r);
  } catch (e: any) {
    res.status(e.status ?? 500).json({ message: e.message });
  }
});

router.get("/SHINE/oauth/callback", async (req, res) => {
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
