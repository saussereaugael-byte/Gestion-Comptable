import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine EDI — chantier 4, étape 1 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des routes vers src/routes/edi.ts : ils figent le comportement
 * observable (URLs, statuts, codes d'erreur, rôles, contrats de réponse) et doivent passer
 * SANS modification après le déplacement. Ils complètent tests/edi.test.ts sur les points
 * non figés : authentification (401), rôles (403 mutations CLOTURE / 200 lectures), codes
 * métier (404 NOT_FOUND, 422 UNPROCESSABLE), contrats de réponse (liasses[], calendrier).
 * Requêtes en lecture ou en échec uniquement ; exercice 2098 dédié (non clôturé) créé puis
 * supprimé pour un 422 déterministe, indépendant de l'état laissé par les autres fichiers.
 */

let token = ""; // CLOTURE
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let exTestId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-edi@compta.local" },
    update: { role: "SAISIE", societeId },
    create: { email: "saisie-carac-edi@compta.local", passwordHash: hash, role: "SAISIE", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-edi@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
  // Exercice dédié NON clôturé (annee 2098, hors des années utilisées par les autres suites)
  await prisma.exercice.deleteMany({ where: { societeId, annee: 2098 } });
  const exTest = await prisma.exercice.create({ data: { societeId, annee: 2098, dateOuverture: "01/01/2098" } });
  exTestId = exTest.id;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.exercice.deleteMany({ where: { societeId, annee: 2098 } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation EDI — authentification (401)", () => {
  it("les 7 routes EDI exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post"]> = [
      ["/api/v1/edi/liasses/generer", "post"],
      ["/api/v1/edi/liasses", "get"],
      ["/api/v1/edi/liasses/1/valider", "post"],
      ["/api/v1/edi/liasses/1/envoyer", "post"],
      ["/api/v1/edi/liasses/1/statut", "post"],
      ["/api/v1/edi/liasses/1/export", "get"],
      ["/api/v1/edi/calendrier", "get"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation EDI — rôles (SOC-06)", () => {
  it("mutations réservées CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const g = await request(app).post("/api/v1/edi/liasses/generer").set(HS()).send({ exerciceId: exTestId, type: "2065" });
    expect(g.status).toBe(403);
    expect(g.body.code).toBe("FORBIDDEN");
    for (const action of ["valider", "envoyer", "statut"]) {
      const r = await request(app).post(`/api/v1/edi/liasses/1/${action}`).set(HS()).send({ statut: "ACCEPTE" });
      expect(r.status, action).toBe(403);
      expect(r.body.code).toBe("FORBIDDEN");
    }
  });

  it("lectures ouvertes à tout rôle authentifié : 200 en SAISIE, contrats de réponse figés", async () => {
    const l = await request(app).get("/api/v1/edi/liasses").set(HS());
    expect(l.status).toBe(200);
    expect(Array.isArray(l.body.liasses)).toBe(true);
    const c = await request(app).get("/api/v1/edi/calendrier").set(HS());
    expect(c.status).toBe(200);
    expect(c.body).toHaveProperty("regimeTva");
    expect(c.body).toHaveProperty("tvaActive");
    expect(Array.isArray(c.body.echeances)).toBe(true);
  });
});

describe("Caractérisation EDI — codes d'erreur métier", () => {
  it("generer : exercice inexistant → 404 NOT_FOUND ; exercice non clôturé → 422 UNPROCESSABLE (EDI-02)", async () => {
    const r404 = await request(app).post("/api/v1/edi/liasses/generer").set(H()).send({ exerciceId: 999999, type: "2065" });
    expect(r404.status).toBe(404);
    expect(r404.body.code).toBe("NOT_FOUND");
    const r422 = await request(app).post("/api/v1/edi/liasses/generer").set(H()).send({ exerciceId: exTestId, type: "2065" });
    expect(r422.status).toBe(422);
    expect(r422.body.code).toBe("UNPROCESSABLE");
  });

  it("valider / envoyer / statut : liasse inexistante → 404 NOT_FOUND", async () => {
    for (const action of ["valider", "envoyer", "statut"]) {
      const r = await request(app).post(`/api/v1/edi/liasses/999999/${action}`).set(H()).send({ statut: "ACCEPTE" });
      expect(r.status, action).toBe(404);
      expect(r.body.code).toBe("NOT_FOUND");
    }
  });

  it("export : liasse inexistante → 404 NOT_FOUND (formats texte et pdf)", async () => {
    const t = await request(app).get("/api/v1/edi/liasses/999999/export?format=txt").set(H());
    expect(t.status).toBe(404);
    expect(t.body.code).toBe("NOT_FOUND");
    const p = await request(app).get("/api/v1/edi/liasses/999999/export?format=pdf").set(H());
    expect(p.status).toBe(404);
    expect(p.body.code).toBe("NOT_FOUND");
  });
});
