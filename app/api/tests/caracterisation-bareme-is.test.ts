import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Barème IS — chantier 4, étape 1 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 2 routes vers src/routes/cloture.ts : ils figent le comportement
 * observable (URLs, statuts, codes d'erreur, rôles, contrats de réponse) et doivent passer SANS
 * modification après le déplacement. Ils complètent tests/bareme-is.test.ts : 401 sur les 2 routes,
 * PUT refusé même en CLOTURE (ADMINISTRATEUR requis), contrat GET (annee/tranches/parDefaut +
 * query ?annee=), codes PUT en erreur (400 anneeApplication invalide, 422 tranche incomplète) avec
 * user ADMINISTRATEUR dédié. Aucun PUT réussi ici (paramètre légal national partagé) : le chemin
 * nominal est déjà figé par tests/bareme-is.test.ts.
 */

let token = ""; // CLOTURE (loginTest)
let tokenAdmin = ""; // ADMINISTRATEUR dédié
let adminUserId = 0;
let societeId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HA = () => ({ Authorization: `Bearer ${tokenAdmin}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  const u = await prisma.utilisateur.upsert({
    where: { email: "admin-carac-is@compta.local" },
    update: { role: "ADMINISTRATEUR", statut: "ACTIF", societeId, totpSecret: null },
    create: {
      email: "admin-carac-is@compta.local",
      passwordHash: await argon2.hash("admin1234"),
      role: "ADMINISTRATEUR",
      statut: "ACTIF",
      societeId,
    },
  });
  adminUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "admin-carac-is@compta.local", password: "admin1234" });
  tokenAdmin = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: adminUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Barème IS — authentification (401)", () => {
  it("GET et PUT /bareme-is exigent un token (401 UNAUTHORIZED)", async () => {
    const g = await request(app).get("/api/v1/bareme-is");
    expect(g.status).toBe(401);
    expect(g.body.code).toBe("UNAUTHORIZED");
    const p = await request(app).put("/api/v1/bareme-is").send({ anneeApplication: 2097, tranches: [] });
    expect(p.status).toBe(401);
    expect(p.body.code).toBe("UNAUTHORIZED");
  });
});

describe("Caractérisation Barème IS — rôles (HIS-11)", () => {
  it("PUT réservé ADMINISTRATEUR : 403 FORBIDDEN même en CLOTURE", async () => {
    const r = await request(app).put("/api/v1/bareme-is").set(H()).send({ anneeApplication: 2097, tranches: [] });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("GET ouvert à tout rôle authentifié : 200 en CLOTURE", async () => {
    const r = await request(app).get("/api/v1/bareme-is").set(H());
    expect(r.status).toBe(200);
  });
});

describe("Caractérisation Barème IS — contrats et codes", () => {
  it("GET : contrat { annee, tranches[], parDefaut } figé", async () => {
    const r = await request(app).get("/api/v1/bareme-is").set(H());
    expect(r.status).toBe(200);
    expect(typeof r.body.annee).toBe("number");
    expect(Array.isArray(r.body.tranches)).toBe(true);
    expect(typeof r.body.parDefaut).toBe("boolean");
  });

  it("GET ?annee=2031 : le paramètre est reflété dans la réponse", async () => {
    const r = await request(app).get("/api/v1/bareme-is?annee=2031").set(H());
    expect(r.status).toBe(200);
    expect(r.body.annee).toBe(2031);
    expect(Array.isArray(r.body.tranches)).toBe(true);
  });

  it("PUT admin : anneeApplication non entier → 400 BAD_REQUEST (sans mutation)", async () => {
    const r = await request(app).put("/api/v1/bareme-is").set(HA()).send({ anneeApplication: "abc", tranches: [] });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("PUT admin : tranche sans taux → 422 UNPROCESSABLE (sans mutation)", async () => {
    const r = await request(app).put("/api/v1/bareme-is").set(HA()).send({ anneeApplication: 2097, tranches: [{ ordre: 1 }] });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});
