// F1 (STD §9.7, docs/mise-en-production-mvp-local.md §3) : limitation de débit sur
// l'authentification — protection contre la force brute (login + code TOTP, mot de
// passe oublié, réinitialisation par jeton). Aucun rate-limiting n'existait avant :
// une fois l'API exposée (tunnel), un attaquant pouvait tester des identifiants sans
// limite. Configurable par environnement (RATE_LIMIT_MAX, RATE_LIMIT_FENETRE_MS) ;
// les tests dédiés instancient la factory avec des paramètres explicites (max petit)
// pour vérifier le 429. Derrière un tunnel/proxy, penser à `app.set("trust proxy", 1)`
// pour compter par IP client réelle — sinon tous les clients partagent l'IP du proxy
// (le limiteur protège quand même, plus grossièrement).
import { rateLimit } from "express-rate-limit";
import type { RequestHandler } from "express";

export const RATE_LIMIT_DEFAUT_MAX = 100;
export const RATE_LIMIT_DEFAUT_FENETRE_MS = 15 * 60 * 1000; // 15 minutes

export function limiteurDebit(options?: { max?: number; fenetreMs?: number }): RequestHandler {
  const max = options?.max ?? Number(process.env.RATE_LIMIT_MAX || RATE_LIMIT_DEFAUT_MAX);
  const fenetreMs =
    options?.fenetreMs ?? Number(process.env.RATE_LIMIT_FENETRE_MS || RATE_LIMIT_DEFAUT_FENETRE_MS);
  return rateLimit({
    windowMs: fenetreMs,
    limit: max,
    standardHeaders: "draft-7", // en-têtes RateLimit-Limit / RateLimit-Remaining / RateLimit-Reset
    legacyHeaders: false,
    message: { code: "DEBIT_EXCEDE", message: "Trop de tentatives — réessayez dans quelques minutes." },
  }) as RequestHandler;
}

// Durcissement des callbacks bancaires PUBLICS (STD §9.7, guide MEP §7.2 — tunnel
// cantonné) : limite DÉDIÉE aux routes de retour exposées (endpoints publics à state
// token) — GET /connexions-bancaires/integrateur/retour et GET
// /connexions-bancaires/SHINE/oauth/callback, seuls chemins exposés par le tunnel.
// Défaut 30/15 min par IP (usage légitime : ~1 appel par consentement SCA) ; env
// RETOUR_RATE_LIMIT_MAX pour ajuster (valeur invalide → défaut). Derrière cloudflared,
// régler TRUST_PROXY=1 (server.ts) pour compter par IP client réelle.
export function limiteurRetourPublic(): RequestHandler {
  const brut = Number(process.env.RETOUR_RATE_LIMIT_MAX || 30);
  const max = Number.isFinite(brut) && brut > 0 ? Math.floor(brut) : 30;
  return limiteurDebit({ max });
}
