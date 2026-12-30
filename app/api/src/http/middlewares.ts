import express, { NextFunction, Request, Response } from "express";
import cors from "cors";

/**
 * Middlewares globaux — chantier 4, étape 0, incrément 3 (docs/plan-decoupage-server.md).
 * Déplacés à l'identique depuis la tête de server.ts (comportement strictement inchangé) :
 * origines autorisées, CORS avec credentials, protection anti-CSRF, détection des uploads
 * binaires et parseur express.json. Seuls les types des paramètres de antiCsrf sont
 * explicités (Request / Response / NextFunction — équivalents aux types que app.use
 * inférait auparavant, sans effet runtime) et l'indentation est ajustée à la nouvelle
 * imbrication.
 *
 * L'ORDRE DE MONTAGE est contractuel et reste piloté par server.ts (racine de composition) :
 * helmet → cors → anti-CSRF → express.json → routeurs. Ne pas le modifier.
 *
 * Reste à extraire (incréments suivants) : le cluster PDF (sectionBilanPdf / fmtEurPdf /
 * fmtPctPdf — espaces insécables U+202F, à déplacer avec le routeur exports) puis les
 * routes par domaine vers routes/.
 */

// Revue sécurité point 2 : CORS avec credentials pour autoriser le cookie de session HttpOnly.
// Origines explicites (jamais « * » avec credentials). En dev local sans ORIGINES_AUTORISEES,
// on reflète l'origine de la requête (MVP 127.0.0.1 / portail) — à restreindre en production.
export const ORIGINES_AUTORISEES = (process.env.ORIGINES_AUTORISEES ?? "")
  .split(",")
  .map((o) => o.trim())
  .filter(Boolean);

export const middlewareCors = cors({
  credentials: true,
  origin: (origin, cb) => {
    if (!origin) return cb(null, true); // requêtes serveur-à-serveur / supertest sans Origin
    if (!ORIGINES_AUTORISEES.length) return cb(null, origin); // dev : рефлète l'origine
    return cb(ORIGINES_AUTORISEES.includes(origin) ? null : new Error("Origine CORS refusée"), ORIGINES_AUTORISEES.includes(origin));
  },
});

// Revue sécurité point 2 : protection CSRF — sur les mutations (POST/PUT/PATCH/DELETE),
// vérifier que l'en-tête Origin correspond à une origine autorisée (SameSite=Strict du
// cookie limite déjà le risque ; ce contrôle le complète pour les navigateurs anciens).
// Sans ORIGINES_AUTORISEES configurée (dev local), le contrôle est désactivé.
export function antiCsrf(req: Request, res: Response, next: NextFunction) {
  const methode = req.method.toUpperCase();
  if (!["POST", "PUT", "PATCH", "DELETE"].includes(methode)) return next();
  if (!ORIGINES_AUTORISEES.length) return next(); // dev local : non configuré → on laisse passer
  const origin = req.headers.origin ?? "";
  if (!ORIGINES_AUTORISEES.includes(origin)) {
    return res.status(403).json({ code: "CSRF_ORIGIN_REFUSED", message: "Origine de la requête refusée (protection CSRF)" });
  }
  next();
}

// Routes d'upload binaire (pièces, exports bancaires) : gérées par express.raw,
// jamais par express.json (limite 100 Ko par défaut qui bloquerait les gros dépôts).
export const EST_UPLOAD_BINAIRE = (req: any) =>
  req.path === "/api/v1/pieces" || req.path === "/api/v1/banque/import-export" || req.path === "/api/v1/organisation/guide";

export const parseurJson = express.json({
  limit: "100kb",
  type: (req) => !EST_UPLOAD_BINAIRE(req) && (req.headers["content-type"] ?? "").includes("json"),
});
