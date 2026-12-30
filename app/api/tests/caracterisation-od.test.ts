import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine OD — chantier 4, étape 3 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 11 routes (GET/POST /od-modeles, DELETE /od-modeles/:id,
 * POST /od-modeles/:id/generer, POST /od-modeles/executer, GET /od/regularisations,
 * POST /od/regularisation, POST /od/suggestion, GET/POST /profils-regularisation,
 * DELETE /profils-regularisation/:id — sections « OD récurrentes et régularisation » et
 * « Profils de régularisation prédéfinis » de server.ts) vers src/routes/od.ts : ils figent
 * le comportement observable (URLs, statuts, codes, rôles, contrats de réponse) et doivent
 * passer SANS modification après le déplacement.
 * Ils complètent tests/od.test.ts (OD-02/03/05, qui mute : création de modèles, génération
 * d'écritures, régularisation réelle).
 * Aucune mutation d'état partagé : uniquement des GET et des requêtes en échec
 * (400/403/404/422 retournés avant toute écriture Prisma — validations des services
 * vérifiées avant écriture : creerModele, supprimerModele, odRegularisation).
 */

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let exerciceId = 0; // exercice 2026 du socle

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } })).id;
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-od@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-od@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-od@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation OD — authentification (401)", () => {
  it("les 11 routes OD exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post" | "delete"]> = [
      ["/api/v1/od-modeles", "get"],
      ["/api/v1/od-modeles", "post"],
      ["/api/v1/od-modeles/1", "delete"],
      ["/api/v1/od-modeles/1/generer", "post"],
      ["/api/v1/od-modeles/executer", "post"],
      ["/api/v1/od/regularisations", "get"],
      ["/api/v1/od/regularisation", "post"],
      ["/api/v1/od/suggestion", "post"],
      ["/api/v1/profils-regularisation", "get"],
      ["/api/v1/profils-regularisation", "post"],
      ["/api/v1/profils-regularisation/1", "delete"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation OD — rôles", () => {
  it("DELETE /od-modeles/:id réservé VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).delete("/api/v1/od-modeles/1").set(HS());
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("DELETE /profils-regularisation/:id réservé VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).delete("/api/v1/profils-regularisation/1").set(HS());
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("lectures ouvertes à tout rôle authentifié : 200 en SAISIE", async () => {
    for (const url of ["/api/v1/od-modeles", "/api/v1/od/regularisations", "/api/v1/profils-regularisation"]) {
      const r = await request(app).get(url).set(HS());
      expect(r.status, url).toBe(200);
    }
  });

  it("créations OD sans requireRole : accessibles en SAISIE (422 de validation, pas 403)", async () => {
    const r = await request(app).post("/api/v1/od-modeles").set(HS()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation OD — contrats de lecture", () => {
  it("GET /od-modeles : 200 { modeles[] }", async () => {
    const r = await request(app).get("/api/v1/od-modeles").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.modeles)).toBe(true);
  });

  it("GET /od/regularisations : 200 { regularisations } — types CCA/PCA/FNP/FAE/TVA avec libelle et comptes (OD-03)", async () => {
    const r = await request(app).get("/api/v1/od/regularisations").set(H());
    expect(r.status).toBe(200);
    const regs = r.body.regularisations;
    expect(typeof regs).toBe("object");
    for (const cle of ["CCA", "PCA", "FNP", "FAE", "TVA"]) {
      expect(regs[cle], cle).toBeTruthy();
      expect(typeof regs[cle].libelle).toBe("string");
      expect(Array.isArray(regs[cle].comptes)).toBe(true);
    }
  });

  it("GET /profils-regularisation : 200 { profils[] } avec lignes désérialisées", async () => {
    const r = await request(app).get("/api/v1/profils-regularisation").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.profils)).toBe(true);
    for (const p of r.body.profils) {
      expect(typeof p.nom).toBe("string");
      expect(Array.isArray(p.lignes)).toBe(true);
    }
  });
});

describe("Caractérisation OD — modèles (OD-02), sans mutation", () => {
  it("POST /od-modeles sans champs → 422 UNPROCESSABLE", async () => {
    const r = await request(app).post("/api/v1/od-modeles").set(H()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /od-modeles avec fréquence inconnue → 422 UNPROCESSABLE (validation avant création)", async () => {
    const r = await request(app).post("/api/v1/od-modeles").set(H()).send({
      nom: "CARAC-OD-4815",
      prochaineDate: "01/01/2026",
      frequence: "XX",
      lignes: [{ compteCode: "613", libelle: "Loyer", debit: 1000, credit: 0 }],
    });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("DELETE /od-modeles/:id inexistant → 422 UNPROCESSABLE (Modèle introuvable)", async () => {
    const r = await request(app).delete("/api/v1/od-modeles/999999").set(H());
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /od-modeles/:id/generer sur exercice inexistant → 403 FORBIDDEN (garde avant génération)", async () => {
    const r = await request(app).post("/api/v1/od-modeles/1/generer").set(H()).send({ exerciceId: 999999 });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("POST /od-modeles/executer sur exercice inexistant → 403 FORBIDDEN", async () => {
    const r = await request(app).post("/api/v1/od-modeles/executer").set(H()).send({ exerciceId: 999999 });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });
});

describe("Caractérisation OD — régularisation guidée (OD-03), sans mutation", () => {
  it("POST /od/regularisation avec type inconnu → 422 UNPROCESSABLE (validation avant création)", async () => {
    const r = await request(app).post("/api/v1/od/regularisation").set(H()).send({ exerciceId, type: "XX" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /od/regularisation sur exercice inexistant → 403 FORBIDDEN", async () => {
    const r = await request(app).post("/api/v1/od/regularisation").set(H()).send({ exerciceId: 999999, type: "CCA", lignes: [{ compteCode: "486", debit: 1, credit: 0 }] });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });
});

describe("Caractérisation OD — puce IA à la demande (OD-05), sans mutation", () => {
  it("POST /od/suggestion sans libellé → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/od/suggestion").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });
});

describe("Caractérisation OD — profils de régularisation, sans mutation", () => {
  it("POST /profils-regularisation sans nom/lignes → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/profils-regularisation").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /profils-regularisation avec lignes vides → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/profils-regularisation").set(H()).send({ nom: "CARAC-OD-4815", lignes: [] });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("DELETE /profils-regularisation/:id inexistant → 404 NOT_FOUND", async () => {
    const r = await request(app).delete("/api/v1/profils-regularisation/999999").set(H());
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });
});
