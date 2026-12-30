import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Flux (affectation bancaire) — chantier 4, étape 4
 * (docs/plan-decoupage-server.md). Écrits AVANT le déplacement des 10 routes
 * (GET /flux, POST /flux/import, POST /flux/import-csv, POST /flux/:id/suggestion,
 * POST /flux/:id/affecter, POST /flux/:id/corriger, POST /flux/valider-selection,
 * GET /flux/memes-tiers, POST /flux/suggestion-document — section « Affectation
 * bancaire (AFF) » — et GET /flux/rapprochement BAN-06, dans la section Banque) vers
 * src/routes/flux.ts : ils figent le comportement observable (URLs, statuts, codes,
 * rôles, contrats de réponse) et doivent passer SANS modification après le déplacement.
 * Ils complètent tests/affectation.test.ts, tests/affectation-manuelle.test.ts,
 * tests/import-csv.test.ts, tests/uc-rap.test.ts, tests/banque.test.ts,
 * tests/ecarts-corriges.test.ts (qui mutent : imports réels, affectations réelles).
 * Aucune mutation d'état partagé : uniquement des GET et des requêtes en échec ou à
 * effet nul (import [] → 0 création, valider-selection ids [] → 0 traité, flux
 * inexistants → erreur avant toute écriture — y compris avant le backfill de tiers
 * de fluxMemeTiers). Seul un user SAISIE dédié est créé (nettoyé en afterAll).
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
    where: { email: "saisie-carac-flux@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-flux@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-flux@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Flux — authentification (401)", () => {
  it("les 10 routes flux exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post"]> = [
      ["/api/v1/flux", "get"],
      ["/api/v1/flux/import", "post"],
      ["/api/v1/flux/import-csv", "post"],
      ["/api/v1/flux/1/suggestion", "post"],
      ["/api/v1/flux/1/affecter", "post"],
      ["/api/v1/flux/1/corriger", "post"],
      ["/api/v1/flux/valider-selection", "post"],
      ["/api/v1/flux/memes-tiers?fluxId=1", "get"],
      ["/api/v1/flux/suggestion-document", "post"],
      ["/api/v1/flux/rapprochement", "get"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Flux — rôles", () => {
  it("POST /flux/:id/corriger réservé VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).post("/api/v1/flux/1/corriger").set(HS()).send({});
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("POST /flux/valider-selection réservé VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).post("/api/v1/flux/valider-selection").set(HS()).send({ exerciceId, ids: [] });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("lectures ouvertes à tout rôle authentifié : 200 en SAISIE", async () => {
    for (const url of ["/api/v1/flux", "/api/v1/flux/rapprochement"]) {
      const r = await request(app).get(url).set(HS());
      expect(r.status, url).toBe(200);
    }
  });
});

describe("Caractérisation Flux — contrats de lecture", () => {
  it("GET /flux : 200 { flux[], annee, anneesFlux[] } — annee null sans paramètre, filtrée avec ?annee=", async () => {
    const r = await request(app).get("/api/v1/flux").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.flux)).toBe(true);
    expect(r.body.annee).toBeNull();
    expect(Array.isArray(r.body.anneesFlux)).toBe(true);
    for (const a of r.body.anneesFlux) expect(Number.isFinite(a)).toBe(true);
    const r2 = await request(app).get("/api/v1/flux?annee=2026&statut=A_AFFECTER").set(H());
    expect(r2.status).toBe(200);
    expect(r2.body.annee).toBe(2026);
    expect(Array.isArray(r2.body.flux)).toBe(true);
  });

  it("GET /flux/rapprochement : 200 { rapproches, alertes[] } (BAN-06)", async () => {
    const r = await request(app).get("/api/v1/flux/rapprochement").set(H());
    expect(r.status).toBe(200);
    expect(typeof r.body.rapproches).toBe("number");
    expect(Array.isArray(r.body.alertes)).toBe(true);
  });
});

describe("Caractérisation Flux — import, sans mutation", () => {
  it("POST /flux/import avec tableau vide → 201 { importes: 0 } (aucune création)", async () => {
    const r = await request(app).post("/api/v1/flux/import").set(H()).send([]);
    expect(r.status).toBe(201);
    expect(r.body.importes).toBe(0);
  });

  it("POST /flux/import-csv sans contenu → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/flux/import-csv").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /flux/import-csv avec contenu inexploitable → 422 UNPROCESSABLE (rien persisté)", async () => {
    const r = await request(app).post("/api/v1/flux/import-csv").set(H()).send({ contenu: "$$$***" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation Flux — suggestion / affectation / correction, sans mutation", () => {
  it("POST /flux/:id/suggestion sur flux inexistant → 422 UNPROCESSABLE (avant toute mise à jour)", async () => {
    const r = await request(app).post("/api/v1/flux/999999/suggestion").set(H()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /flux/:id/affecter sur flux inexistant → 422 UNPROCESSABLE (avant créerEcriture)", async () => {
    const r = await request(app).post("/api/v1/flux/999999/affecter").set(H()).send({ exerciceId, lignes: [] });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /flux/:id/corriger sur flux inexistant → 422 UNPROCESSABLE", async () => {
    const r = await request(app).post("/api/v1/flux/999999/corriger").set(H()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /flux/valider-selection avec ids vide → 200 { valides: 0, details: [], ia } (aucun flux traité)", async () => {
    const r = await request(app).post("/api/v1/flux/valider-selection").set(H()).send({ exerciceId, ids: [] });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(0);
    expect(Array.isArray(r.body.details)).toBe(true);
    expect(r.body.details.length).toBe(0);
    expect(typeof r.body.ia).toBe("string");
  });

  it("GET /flux/memes-tiers sur flux inexistant → 422 UNPROCESSABLE (avant le backfill de tiers)", async () => {
    const r = await request(app).get("/api/v1/flux/memes-tiers?fluxId=999999").set(H());
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation Flux — suggestion depuis documents (AFF-10/12), sans mutation", () => {
  it("POST /flux/suggestion-document sans fluxIds → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /flux/suggestion-document avec fluxIds vide → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({ fluxIds: [] });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });
});
