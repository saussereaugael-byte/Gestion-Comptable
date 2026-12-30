import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Configuration — chantier 4, étape 1 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 4 routes vers src/routes/configuration.ts : ils figent le
 * comportement observable (URLs, statuts, codes d'erreur, rôles, contrats de réponse) et doivent
 * passer SANS modification après le déplacement. Ils complètent tests/securite-roles-config.test.ts
 * et tests/banque.test.ts (cles/statut) : 401 sur les 4 routes, 403 SAISIE, conservation ouverte
 * à tout rôle authentifié, 400 BAD_REQUEST, contrat cles/statut (DOC-07), round-trip PUT/GET avec
 * service dédié CARAC-CFG (créé puis supprimé en afterAll, sans interférence avec le service TEST
 * des autres suites).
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
    where: { email: "saisie-carac-cfg@compta.local" },
    update: { role: "SAISIE", societeId },
    create: { email: "saisie-carac-cfg@compta.local", passwordHash: hash, role: "SAISIE", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-cfg@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
  await prisma.cleApi.deleteMany({ where: { societeId, service: "CARAC-CFG" } });
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.cleApi.deleteMany({ where: { societeId, service: "CARAC-CFG" } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Configuration — authentification (401)", () => {
  it("les 4 routes Configuration exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "put"]> = [
      ["/api/v1/configuration/cles", "get"],
      ["/api/v1/configuration/cles/CARAC-CFG", "put"],
      ["/api/v1/configuration/cles/statut", "get"],
      ["/api/v1/configuration/conservation", "get"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Configuration — rôles (SOC-06)", () => {
  it("routes réservées CLOTURE : 403 FORBIDDEN en SAISIE (cles, cles/:service, cles/statut)", async () => {
    const g1 = await request(app).get("/api/v1/configuration/cles").set(HS());
    expect(g1.status).toBe(403);
    expect(g1.body.code).toBe("FORBIDDEN");
    const p = await request(app).put("/api/v1/configuration/cles/CARAC-CFG").set(HS()).send({ valeur: "x" });
    expect(p.status).toBe(403);
    expect(p.body.code).toBe("FORBIDDEN");
    const g2 = await request(app).get("/api/v1/configuration/cles/statut").set(HS());
    expect(g2.status).toBe(403);
    expect(g2.body.code).toBe("FORBIDDEN");
  });

  it("conservation ouverte à tout rôle authentifié : 200 en SAISIE, contrat figé (BAN-09)", async () => {
    const r = await request(app).get("/api/v1/configuration/conservation").set(HS());
    expect(r.status).toBe(200);
    expect(typeof r.body.dureeConservationAnnees).toBe("number");
    expect(typeof r.body.conforme).toBe("boolean");
    expect(r.body.conforme).toBe(r.body.dureeConservationAnnees >= 10);
  });
});

describe("Caractérisation Configuration — codes et contrats", () => {
  it("PUT cles/:service sans valeur → 400 BAD_REQUEST", async () => {
    const r = await request(app).put("/api/v1/configuration/cles/CARAC-CFG").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("GET cles/statut : contrat figé (DOC-07)", async () => {
    const r = await request(app).get("/api/v1/configuration/cles/statut").set(H());
    expect(r.status).toBe(200);
    expect(r.body.iaRequise).toBe(true);
    for (const sv of ["IA", "BANQUE", "FACTURATION", "EDI"]) {
      expect(typeof r.body.services[sv], sv).toBe("boolean");
    }
    expect(r.body.avertissement === null || typeof r.body.avertissement === "string").toBe(true);
  });

  it("round-trip PUT/GET avec service dédié : réponse sans valeurChiffree ni secret (CFG-06)", async () => {
    const put = await request(app).put("/api/v1/configuration/cles/CARAC-CFG").set(H()).send({ valeur: "secret-carac-cfg", dateExpiration: "31/12/2027" });
    expect(put.status).toBe(200);
    expect(put.body.cle.service).toBe("CARAC-CFG");
    expect(put.body.cle.dateExpiration).toBe("31/12/2027");
    expect(put.body.cle).not.toHaveProperty("valeurChiffree");
    expect(JSON.stringify(put.body)).not.toContain("secret-carac-cfg");
    const get = await request(app).get("/api/v1/configuration/cles").set(H());
    expect(get.status).toBe(200);
    const cle = get.body.cles.find((c: any) => c.service === "CARAC-CFG");
    expect(cle).toBeTruthy();
    expect(cle).not.toHaveProperty("valeurChiffree");
    expect(JSON.stringify(get.body)).not.toContain("secret-carac-cfg");
  });
});
