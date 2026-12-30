import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Banque — chantier 4, étape 4 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 9 routes (GET/POST /banque/connexions, DELETE
 * /banque/connexions/:id, POST /banque/connexions/:id/synchroniser, POST
 * /banque/connexions/:id/renouveler-sca, GET /banque/rappels-sca, POST /banque/import-csv,
 * POST /banque/import-export — section « Banque : connexions PSD2, SCA, synchro, CSV » — et
 * POST /banque/connexions/:id/pieces BAN-04, section dédiée) vers src/routes/banque.ts :
 * ils figent le comportement observable (URLs, statuts, codes, rôles, contrats de réponse)
 * et doivent passer SANS modification après le déplacement. Ils complètent
 * tests/banque.test.ts, tests/connexions-banques.test.ts, tests/import-csv.test.ts,
 * tests/export-bancaire.test.ts (qui mutent : connexions réelles, imports réels).
 * Aucune mutation d'état partagé : uniquement des GET en lecture seule et des requêtes en
 * échec (erreurs levées avant toute écriture Prisma). Choix délibérés :
 * - GET /banque/rappels-sca n'est exercé qu'en 401 : rappelsSCA met à jour le statut des
 *   connexions expirant sous 7 jours (mutation) ;
 * - POST /banque/import-csv avec csv valide n'est pas exercé : importerCsv trace un audit
 *   même à 0 importé ;
 * - POST /banque/import-export à corps vide renvoie 400 « fichier vide » (express.raw
 *   produit un Buffer vide, typeis.hasBody étant vrai avec Content-Length: 0) ;
 * - POST /banque/connexions est testé avec des chaînes vides : la route applique
 *   String(...) aux champs, et String(undefined) = "undefined" (truthy) créerait une
 *   connexion réelle — les champs omis ne déclenchent donc pas la validation.
 * Seul un user SAISIE dédié est créé (nettoyé en afterAll).
 */

let token = ""; // CLOTURE (loginTest)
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
    where: { email: "saisie-carac-banque@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-banque@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-banque@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Banque — authentification (401)", () => {
  it("les 9 routes banque exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post" | "delete"]> = [
      ["/api/v1/banque/connexions", "get"],
      ["/api/v1/banque/connexions", "post"],
      ["/api/v1/banque/connexions/1", "delete"],
      ["/api/v1/banque/connexions/1/synchroniser", "post"],
      ["/api/v1/banque/connexions/1/renouveler-sca", "post"],
      ["/api/v1/banque/rappels-sca", "get"],
      ["/api/v1/banque/import-csv", "post"],
      ["/api/v1/banque/import-export?nom=export.csv", "post"],
      ["/api/v1/banque/connexions/1/pieces", "post"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Banque — rôles", () => {
  it("DELETE /banque/connexions/:id réservé VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).delete("/api/v1/banque/connexions/1").set(HS());
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("GET /banque/connexions ouvert à tout rôle authentifié : 200 en SAISIE", async () => {
    const r = await request(app).get("/api/v1/banque/connexions").set(HS());
    expect(r.status).toBe(200);
  });

  it("POST /banque/connexions/:id/synchroniser sans requireRole : en SAISIE, 422 (pas 403) sur connexion inexistante", async () => {
    const r = await request(app).post("/api/v1/banque/connexions/999999/synchroniser").set(HS()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation Banque — contrat de lecture", () => {
  it("GET /banque/connexions : 200 { connexions[] } (lecture seule)", async () => {
    const r = await request(app).get("/api/v1/banque/connexions").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.connexions)).toBe(true);
  });
});

describe("Caractérisation Banque — connexions, sans mutation", () => {
  it("POST /banque/connexions avec banque/compteIban vides → 422 UNPROCESSABLE (validation avant création ; champs vides envoyés car String(undefined) = \"undefined\" serait truthy et créerait une connexion)", async () => {
    const r = await request(app).post("/api/v1/banque/connexions").set(H()).send({ banque: "", compteIban: "" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("DELETE /banque/connexions/:id inexistante → 422 UNPROCESSABLE (Connexion introuvable)", async () => {
    const r = await request(app).delete("/api/v1/banque/connexions/999999").set(H());
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /banque/connexions/:id/synchroniser inexistante → 422 UNPROCESSABLE", async () => {
    const r = await request(app).post("/api/v1/banque/connexions/999999/synchroniser").set(H()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /banque/connexions/:id/renouveler-sca inexistante → 422 UNPROCESSABLE", async () => {
    const r = await request(app).post("/api/v1/banque/connexions/999999/renouveler-sca").set(H()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /banque/connexions/:id/pieces (BAN-04) inexistante → 422 UNPROCESSABLE", async () => {
    const r = await request(app).post("/api/v1/banque/connexions/999999/pieces").set(H()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation Banque — imports (BAN-11/15), sans mutation", () => {
  it("POST /banque/import-csv sans csv → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/banque/import-csv").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /banque/import-export avec format non reconnu → 422 UNPROCESSABLE (avant toute persistance)", async () => {
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=notes.xyz")
      .set(H())
      .set("Content-Type", "text/plain")
      .send(Buffer.from("bonjour ceci n'est pas un export bancaire", "utf8"));
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /banque/import-export à corps vide → 400 BAD_REQUEST « fichier vide » (express.raw produit un Buffer vide : typeis.hasBody est vrai avec Content-Length: 0)", async () => {
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=export.csv")
      .set(H())
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.alloc(0));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });
});
