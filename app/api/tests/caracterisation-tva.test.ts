import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine TVA — chantier 4, étape 1 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des routes vers src/routes/tva.ts : ils figent le comportement
 * observable (URLs, statuts, codes d'erreur, rôles, contrats de réponse) et doivent passer
 * SANS modification après le déplacement. Ils complètent tests/tva.test.ts sur les points
 * non figés : authentification (401), rôles (403 mutations / 200 lectures), codes métier précis.
 * Requêtes en lecture ou en échec uniquement : aucune mutation d'état partagé.
 */

let token = ""; // CLOTURE
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-tva@compta.local" },
    update: { role: "SAISIE", societeId },
    create: { email: "saisie-carac-tva@compta.local", passwordHash: hash, role: "SAISIE", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-tva@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation TVA — authentification (401)", () => {
  it("les 5 routes TVA exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post" | "put"]> = [
      ["/api/v1/tva/parametre", "get"],
      ["/api/v1/tva/parametre", "put"],
      ["/api/v1/tva/declarations/calculer", "post"],
      ["/api/v1/tva/declarations", "get"],
      ["/api/v1/tva/declarations/1/valider", "post"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation TVA — rôles (SOC-06)", () => {
  it("lectures ouvertes à tout rôle authentifié : 200 en SAISIE, contrat de réponse figé", async () => {
    const p = await request(app).get("/api/v1/tva/parametre").set(HS());
    expect(p.status).toBe(200);
    expect(p.body).toHaveProperty("regime");
    expect(p.body).toHaveProperty("actif");
    const l = await request(app).get("/api/v1/tva/declarations").set(HS());
    expect(l.status).toBe(200);
    expect(Array.isArray(l.body.declarations)).toBe(true);
  });

  it("mutations réservées (CLOTURE / VALIDATION+CLOTURE) : 403 FORBIDDEN en SAISIE", async () => {
    const put = await request(app).put("/api/v1/tva/parametre").set(HS()).send({ regime: "REEL_NORMAL", dateEffet: "01/01/2026" });
    expect(put.status).toBe(403);
    expect(put.body.code).toBe("FORBIDDEN");
    const calc = await request(app).post("/api/v1/tva/declarations/calculer").set(HS()).send({ exerciceId: 1, periode: "2026-01" });
    expect(calc.status).toBe(403);
    expect(calc.body.code).toBe("FORBIDDEN");
    const val = await request(app).post("/api/v1/tva/declarations/1/valider").set(HS());
    expect(val.status).toBe(403);
    expect(val.body.code).toBe("FORBIDDEN");
  });
});

describe("Caractérisation TVA — codes d'erreur métier", () => {
  it("calculer : exercice inexistant ou d'une autre société → 404 NOT_FOUND", async () => {
    const r = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId: 999999, periode: "2026-01" });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("calculer : période mal formée → 400 (code UNPROCESSABLE) ; période hors exercice → 422", async () => {
    const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } });
    const r1 = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId: ex.id, periode: "01/2026" });
    expect(r1.status).toBe(400);
    expect(r1.body.code).toBe("UNPROCESSABLE");
    const r2 = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId: ex.id, periode: "2025-01" });
    expect(r2.status).toBe(422);
    expect(r2.body.code).toBe("UNPROCESSABLE");
  });

  it("valider : déclaration inexistante → 404 NOT_FOUND", async () => {
    const r = await request(app).post("/api/v1/tva/declarations/999999/valider").set(H());
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("PUT parametre : régime inconnu → 422 UNPROCESSABLE", async () => {
    const r = await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "XXX", dateEffet: "01/01/2026" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});
