import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Organisation — chantier 4, étape 2 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 4 routes (GET /organisation, POST /organisation/guide,
 * GET /utilisateurs, PUT /utilisateurs/:id/role — section Organisation de server.ts) vers
 * src/routes/organisation.ts : ils figent le comportement observable (URLs, statuts, codes,
 * rôles, contrats de réponse) et doivent passer SANS modification après le déplacement.
 * Ils complètent tests/organisation.test.ts (qui mute : changement de rôle réel, chargement
 * de guide réel) et tests/maquettes-organisation.test.ts.
 * Aucune mutation d'état partagé : uniquement des GET et des requêtes en échec
 * (400/403/422 retournés avant toute écriture Prisma).
 * Le contrat d'upload binaire est protégé par le parseur global : EST_UPLOAD_BINAIRE
 * (http/middlewares.ts) exonère "/api/v1/organisation/guide" du parseur JSON, ce qui
 * reste vrai après déplacement car ce parseur est monté AVANT les routeurs.
 */

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let userId = 0; // utilisateur socle (test@compta.local, CLOTURE)

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  userId = socle.userId;
  token = await loginTest();
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-org@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-org@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-org@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Organisation — authentification (401)", () => {
  it("les 4 routes Organisation exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post" | "put"]> = [
      ["/api/v1/organisation", "get"],
      ["/api/v1/organisation/guide?nom=guide.txt", "post"],
      ["/api/v1/utilisateurs", "get"],
      ["/api/v1/utilisateurs/1/role", "put"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Organisation — rôles (ORG-03/05)", () => {
  it("POST /organisation/guide réservé CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app)
      .post("/api/v1/organisation/guide?nom=guide.txt")
      .set(HS())
      .set("Content-Type", "text/plain")
      .send(Buffer.from("texte", "utf8"));
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("PUT /utilisateurs/:id/role réservé CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).put(`/api/v1/utilisateurs/${saisieUserId}/role`).set(HS()).send({ role: "VALIDATION" });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("lectures ouvertes à tout rôle authentifié : GET /organisation et GET /utilisateurs → 200 en SAISIE", async () => {
    for (const url of ["/api/v1/organisation", "/api/v1/utilisateurs"]) {
      const r = await request(app).get(url).set(HS());
      expect(r.status, url).toBe(200);
    }
  });
});

describe("Caractérisation Organisation — contrats de lecture (ORG-01/02/04/05)", () => {
  it("GET /organisation : 200 { societe, moi, utilisateurs, normes } isolés par societeId du JWT", async () => {
    const r = await request(app).get("/api/v1/organisation").set(H());
    expect(r.status).toBe(200);
    expect(r.body.societe.id).toBe(societeId);
    expect(r.body.moi.id).toBe(userId);
    expect(r.body.moi.email).toBe("test@compta.local");
    expect(r.body.moi.societeId).toBe(societeId);
    const utilisateurs = r.body.utilisateurs;
    expect(Array.isArray(utilisateurs)).toBe(true);
    expect(utilisateurs.every((u: any) => u.societeId === societeId)).toBe(true);
    expect(utilisateurs.map((u: any) => u.email)).toContain("saisie-carac-org@compta.local");
    // ORG-04 : normes applicables selon typeSociete (socle = SCI)
    expect(typeof r.body.normes.communes).toBe("string");
    expect(r.body.normes.communes).toContain("PCG");
    expect(typeof r.body.normes.applicables).toBe("string");
    expect(r.body.normes.applicables.length).toBeGreaterThan(0);
  });

  it("GET /utilisateurs : 200 { utilisateurs[] } filtrés par societeId, triés par email asc (ORG-05)", async () => {
    const r = await request(app).get("/api/v1/utilisateurs").set(H());
    expect(r.status).toBe(200);
    const utilisateurs = r.body.utilisateurs;
    expect(Array.isArray(utilisateurs)).toBe(true);
    expect(utilisateurs.length).toBeGreaterThan(0);
    expect(utilisateurs.every((u: any) => u.societeId === societeId)).toBe(true);
    const emails = utilisateurs.map((u: any) => u.email);
    expect([...emails].sort()).toEqual(emails);
  });
});

describe("Caractérisation Organisation — PUT /utilisateurs/:id/role (ORG-05), sans mutation", () => {
  it("role invalide → 422 UNPROCESSABLE (validation avant toute recherche)", async () => {
    const r = await request(app).put(`/api/v1/utilisateurs/${saisieUserId}/role`).set(H()).send({ role: "XX" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("cible introuvable ou d'une autre société → 403 FORBIDDEN", async () => {
    const r = await request(app).put("/api/v1/utilisateurs/999999/role").set(H()).send({ role: "SAISIE" });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("impossible de modifier son propre rôle → 403 FORBIDDEN", async () => {
    const r = await request(app).put(`/api/v1/utilisateurs/${userId}/role`).set(H()).send({ role: "SAISIE" });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });
});

describe("Caractérisation Organisation — POST /organisation/guide (ORG-03), sans mutation", () => {
  it("contenu vide → 400 BAD_REQUEST", async () => {
    const r = await request(app)
      .post("/api/v1/organisation/guide?nom=guide.txt")
      .set(H())
      .set("Content-Type", "text/plain")
      .send("");
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("binaire sans texte extractible (image) → 422 TEXTE_NON_EXTRACTIBLE", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2048, 7)]);
    const r = await request(app)
      .post("/api/v1/organisation/guide?nom=scan.png")
      .set(H())
      .set("Content-Type", "image/png")
      .send(png);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("TEXTE_NON_EXTRACTIBLE");
  });
});
