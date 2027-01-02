// Durcissement des callbacks bancaires PUBLICS (STD §9.7, guide MEP §7.2 — tunnel
// cantonné) : rate-limit dédié sur GET /connexions-bancaires/integrateur/retour et
// GET /connexions-bancaires/SHINE/oauth/callback (endpoints publics à state token,
// seuls chemins exposés par le tunnel) + TRUST_PROXY pour compter par IP client
// réelle derrière cloudflared (sans lui, tous les clients partagent l'IP du proxy).
// Écrit AVANT le correctif : échoue tant que `limiteurRetourPublic` / `trustProxyHops`
// n'existent pas et que les routes réelles ne portent pas d'en-têtes RateLimit.
//
// IMPORTANT : les limiteurs sont instanciés à l'ENREGISTREMENT des routes (chargement
// des modules) — l'env est donc fixé AVANT l'import DYNAMIQUE de server.ts dans
// beforeAll. Ne pas importer ./helpers ici (import statique de server.ts qui figerait
// l'env) : ces routes publiques n'ont pas besoin du socle de test (pas d'accès DB sur
// les chemins exercés : paramètres absents → 400 avant toute requête Prisma).
import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import type { Express } from "express";

let app: Express;

beforeAll(async () => {
  process.env.RETOUR_RATE_LIMIT_MAX = "3"; // petit max pour provoquer le 429
  process.env.TRUST_PROXY = "1"; // req.ip = IP client réelle (en-tête X-Forwarded-For)
  app = (await import("../src/server")).default;
});

function aDesEntetesRateLimit(headers: Record<string, unknown>): boolean {
  return Object.keys(headers).some((h) => h.toLowerCase().startsWith("ratelimit"));
}

describe("Durcissement callbacks publics — rate-limit + trust proxy", () => {
  it("trustProxyHops() : absent/false/0/invalide → null (ne rien régler), entier ≥ 1 respecté", async () => {
    const { trustProxyHops } = await import("../src/server");
    const initial = process.env.TRUST_PROXY;
    try {
      delete process.env.TRUST_PROXY;
      expect(trustProxyHops()).toBeNull();
      process.env.TRUST_PROXY = "false";
      expect(trustProxyHops()).toBeNull();
      process.env.TRUST_PROXY = "0";
      expect(trustProxyHops()).toBeNull();
      process.env.TRUST_PROXY = "abc";
      expect(trustProxyHops()).toBeNull();
      process.env.TRUST_PROXY = "1.5";
      expect(trustProxyHops()).toBeNull();
      process.env.TRUST_PROXY = "-1";
      expect(trustProxyHops()).toBeNull();
      process.env.TRUST_PROXY = "1";
      expect(trustProxyHops()).toBe(1);
      process.env.TRUST_PROXY = " 2 ";
      expect(trustProxyHops()).toBe(2);
    } finally {
      if (initial === undefined) delete process.env.TRUST_PROXY;
      else process.env.TRUST_PROXY = initial;
    }
  });

  it("GET /api/v1/connexions-bancaires/integrateur/retour est limité : 3 passages puis 429 DEBIT_EXCEDE (même IP)", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await request(app)
        .get("/api/v1/connexions-bancaires/integrateur/retour")
        .set("X-Forwarded-For", "10.0.0.1");
      expect(r.status).not.toBe(429);
      expect(aDesEntetesRateLimit(r.headers)).toBe(true);
    }
    const r4 = await request(app)
      .get("/api/v1/connexions-bancaires/integrateur/retour")
      .set("X-Forwarded-For", "10.0.0.1");
    expect(r4.status).toBe(429);
    expect(r4.body.code).toBe("DEBIT_EXCEDE");
  });

  it("le compte se fait par IP client réelle derrière le proxy (TRUST_PROXY=1) : une autre IP passe", async () => {
    const r = await request(app)
      .get("/api/v1/connexions-bancaires/integrateur/retour")
      .set("X-Forwarded-For", "10.0.0.2");
    expect(r.status).not.toBe(429);
  });

  it("GET /api/v1/connexions-bancaires/SHINE/oauth/callback est limité aussi (en-têtes RateLimit puis 429)", async () => {
    for (let i = 0; i < 3; i++) {
      const r = await request(app)
        .get("/api/v1/connexions-bancaires/SHINE/oauth/callback")
        .set("X-Forwarded-For", "10.0.0.3");
      expect(r.status).not.toBe(429);
      expect(aDesEntetesRateLimit(r.headers)).toBe(true);
    }
    const r4 = await request(app)
      .get("/api/v1/connexions-bancaires/SHINE/oauth/callback")
      .set("X-Forwarded-For", "10.0.0.3");
    expect(r4.status).toBe(429);
    expect(r4.body.code).toBe("DEBIT_EXCEDE");
  });
});
