// F1 (STD §9.7, docs/mise-en-production-mvp-local.md §3) : limitation de débit sur
// l'authentification — protection force brute (login + TOTP, mot de passe oublié,
// réinitialisation). Écrit AVANT le correctif : échoue tant que `limiteurDebit`
// n'existe pas et que les routes réelles ne sont pas protégées.
import { describe, it, expect } from "vitest";
import express from "express";
import request from "supertest";
import app from "../src/server";
import { limiteurDebit } from "../src/http/rate-limit";

function aDesEntetesRateLimit(headers: Record<string, unknown>): boolean {
  return Object.keys(headers).some((h) => h.toLowerCase().startsWith("ratelimit"));
}

describe("F1 — limitation de débit sur l'authentification", () => {
  it("429 + code DEBIT_EXCEDE après le max de tentatives (factory à max explicite)", async () => {
    const mini = express();
    mini.use(express.json());
    mini.post("/login", limiteurDebit({ max: 3, fenetreMs: 60_000 }), (_req, res) => {
      res.status(200).json({ ok: true });
    });
    for (let i = 0; i < 3; i++) {
      const r = await request(mini).post("/login").send({});
      expect(r.status).toBe(200);
    }
    const r4 = await request(mini).post("/login").send({});
    expect(r4.status).toBe(429);
    expect(r4.body.code).toBe("DEBIT_EXCEDE");
  });

  it("en-têtes RateLimit présents sur les réponses d'une route limitée", async () => {
    const mini = express();
    mini.post("/x", limiteurDebit({ max: 5, fenetreMs: 60_000 }), (_req, res) => res.json({ ok: true }));
    const r = await request(mini).post("/x").send({});
    expect(aDesEntetesRateLimit(r.headers)).toBe(true);
  });

  it("la route réelle POST /api/v1/auth/login est protégée (en-têtes RateLimit, pas de 429 aux premiers essais)", async () => {
    const r = await request(app)
      .post("/api/v1/auth/login")
      .send({ email: "personne@exemple.fr", password: "incorrect" });
    expect(r.status).toBe(401); // identifiants invalides — pas de 429 aux premiers essais
    expect(aDesEntetesRateLimit(r.headers)).toBe(true);
  });

  it("les routes réelles mot-de-passe-oublie et reinitialiser sont protégées aussi", async () => {
    const r1 = await request(app).post("/api/v1/auth/mot-de-passe-oublie").send({ email: "personne@exemple.fr" });
    expect(r1.status).not.toBe(429);
    expect(aDesEntetesRateLimit(r1.headers)).toBe(true);
    const r2 = await request(app).post("/api/v1/auth/reinitialiser").send({ token: "x", nouveau: "abcdefghijkl" });
    expect(r2.status).not.toBe(429);
    expect(aDesEntetesRateLimit(r2.headers)).toBe(true);
  });
});
