import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Référentiels — chantier 4, étape 2 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 7 routes (GET/PUT societe, GET exercices, GET comptes,
 * GET journaux, GET/POST regles, DELETE regles/:id — 3 régions dispersées) vers
 * src/routes/referentiels.ts : ils figent le comportement observable (URLs, statuts, codes,
 * rôles, contrats de réponse) et doivent passer SANS modification après le déplacement.
 * Ils complètent tests/parametres-societe.test.ts et tests/securite-roles-config.test.ts
 * (section « Référentiels (lecture) ») : 401 sur toutes les routes, 403 rôles, validations
 * 422 du PUT societe, contrats de réponse (societe isolée par societeId, exercices +
 * anneesEcritures HIS-07, comptes 403/200, journaux, regles 400/404).
 * Aucune mutation d'état partagé : uniquement des GET et des requêtes en échec.
 */

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let exerciceId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } });
  exerciceId = ex.id;
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-ref@compta.local" },
    update: { role: "SAISIE", societeId },
    create: { email: "saisie-carac-ref@compta.local", passwordHash: hash, role: "SAISIE", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-ref@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Référentiels — authentification (401)", () => {
  it("les routes référentielles exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post" | "put" | "delete"]> = [
      ["/api/v1/societe", "get"],
      ["/api/v1/societe", "put"],
      ["/api/v1/exercices", "get"],
      [`/api/v1/comptes?exerciceId=${exerciceId}`, "get"],
      ["/api/v1/journaux", "get"],
      ["/api/v1/regles", "get"],
      ["/api/v1/regles", "post"],
      ["/api/v1/regles/1", "delete"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Référentiels — rôles (SOC-06)", () => {
  it("PUT societe réservé CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).put("/api/v1/societe").set(HS()).send({ denomination: "X" });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("POST regles réservé VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).post("/api/v1/regles").set(HS()).send({ nom: "x", critere: "y", valeur: "z", compteCode: "6226" });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("lectures ouvertes à tout rôle authentifié : 200 en SAISIE", async () => {
    for (const url of ["/api/v1/societe", "/api/v1/exercices", "/api/v1/journaux", "/api/v1/regles", `/api/v1/comptes?exerciceId=${exerciceId}`]) {
      const r = await request(app).get(url).set(HS());
      expect(r.status, url).toBe(200);
    }
  });
});

describe("Caractérisation Référentiels — PUT societe (CFG-07/08)", () => {
  it("validations 422 UNPROCESSABLE : SIREN, regimeFiscal, typeSociete, dateOuvertureExercice (sans mutation)", async () => {
    const cas: Array<[string, unknown]> = [
      ["siren", { siren: "12345678" }],
      ["regimeFiscal", { regimeFiscal: "XX" }],
      ["regimeTva", { regimeTva: "XX" }],
      ["typeSociete", { typeSociete: "XX" }],
      ["dateOuvertureExercice", { dateOuvertureExercice: "2026-01-01" }],
      ["dureeConservationAn", { dureeConservationAn: 0 }],
    ];
    for (const [champ, body] of cas) {
      const r = await request(app).put("/api/v1/societe").set(H()).send(body);
      expect(r.status, champ).toBe(422);
      expect(r.body.code).toBe("UNPROCESSABLE");
    }
  });
});

describe("Caractérisation Référentiels — contrats de lecture", () => {
  it("GET societe : 200 { societe } isolée par societeId du JWT", async () => {
    const r = await request(app).get("/api/v1/societe").set(H());
    expect(r.status).toBe(200);
    expect(r.body.societe.id).toBe(societeId);
    expect(r.body.societe.siren).toBe("000000001");
    expect(r.body.societe.denomination).toBeTruthy();
  });

  it("GET exercices : 200 { exercices[], anneesEcritures[] } (HIS-07)", async () => {
    const r = await request(app).get("/api/v1/exercices").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.exercices)).toBe(true);
    expect(r.body.exercices.some((e: any) => e.id === exerciceId)).toBe(true);
    expect(Array.isArray(r.body.anneesEcritures)).toBe(true);
    expect(r.body.anneesEcritures.every((a: any) => Number.isFinite(a))).toBe(true);
  });

  it("GET comptes : 403 si exercice inexistant, 200 { comptes[] } sinon", async () => {
    const ko = await request(app).get("/api/v1/comptes?exerciceId=999999").set(H());
    expect(ko.status).toBe(403);
    expect(ko.body.code).toBe("FORBIDDEN");
    const ok = await request(app).get(`/api/v1/comptes?exerciceId=${exerciceId}`).set(H());
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.body.comptes)).toBe(true);
    expect(ok.body.comptes.length).toBeGreaterThan(0);
  });

  it("GET journaux : 200 { journaux[] }", async () => {
    const r = await request(app).get("/api/v1/journaux").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.journaux)).toBe(true);
    expect(r.body.journaux.length).toBeGreaterThan(0);
  });
});

describe("Caractérisation Référentiels — règles d'affectation", () => {
  it("GET regles : 200 { regles[] }", async () => {
    const r = await request(app).get("/api/v1/regles").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.regles)).toBe(true);
  });

  it("POST regles sans champs → 400 BAD_REQUEST (sans mutation)", async () => {
    const r = await request(app).post("/api/v1/regles").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("DELETE regles/:id inexistante → 404 NOT_FOUND (sans mutation)", async () => {
    const r = await request(app).delete("/api/v1/regles/999999").set(H());
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });
});
