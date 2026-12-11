import crypto from "crypto";
import jwt from "jsonwebtoken";
import { Request, Response, NextFunction } from "express";

// ECART-CFG : aucun secret en dur. Production : JWT_SECRET obligatoire.
// Dev/test : secret éphémère généré au boot (les tokens ne survivent pas au redémarrage).
const JWT_SECRET =
  process.env.JWT_SECRET ??
  (process.env.NODE_ENV === "production"
    ? (() => {
        throw new Error("JWT_SECRET obligatoire en production");
      })()
    : crypto.randomBytes(32).toString("hex"));
if (!process.env.JWT_SECRET && process.env.NODE_ENV !== "production") {
  console.warn("[auth] JWT_SECRET non défini : secret éphémère généré pour cette session (dev uniquement)");
}

export interface AuthRequest extends Request {
  user?: { id: number; email: string; role: string; societeId: number };
}

export function signToken(user: { id: number; email: string; role: string; societeId: number }): string {
  return jwt.sign({ sub: user.id, email: user.email, role: user.role, societeId: user.societeId }, JWT_SECRET, {
    expiresIn: "8h",
  });
}

export function verifyToken(token: string): { sub: number; email: string; role: string; societeId: number } {
  return jwt.verify(token, JWT_SECRET) as any;
}

export function authMiddleware(req: AuthRequest, res: Response, next: NextFunction): void {
  const header = req.headers.authorization;
  if (!header || !header.startsWith("Bearer ")) {
    res.status(401).json({ code: "UNAUTHORIZED", message: "Token manquant" });
    return;
  }
  try {
    const payload = jwt.verify(header.slice(7), JWT_SECRET) as any;
    req.user = { id: payload.sub, email: payload.email, role: payload.role, societeId: payload.societeId };
    next();
  } catch {
    res.status(401).json({ code: "TOKEN_INVALID", message: "Token invalide ou expiré" });
  }
}

export function requireRole(...roles: string[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.user || !roles.includes(req.user.role)) {
      res.status(403).json({ code: "FORBIDDEN", message: "Rôle insuffisant" });
      return;
    }
    next();
  };
}
