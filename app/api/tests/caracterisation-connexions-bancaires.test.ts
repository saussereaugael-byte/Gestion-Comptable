import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Connexions bancaires (Qonto/Shine natifs) —
 * chantier 4, étape 4 (docs/plan-decoupage-server.md). Écrits AVANT le déplacement des
 * 7 routes (GET /connexions-bancaires, PUT/DELETE /connexions-bancaires/:fournisseur,
 * POST /connexions-bancaires/:fournisseur/tester, POST
 * /connexions-bancaires/:fournisseur/synchroniser, GET
 * /connexions-bancaires/:fournisseur/annees-disponibles BAN-18, POST
 * /connexions-bancaires/:fournisseur/charger-ia BAN-17 — section « Connexions bancaires
 * réelles Qonto / Shine ») vers src/routes/connexions-bancaires.ts : ils figent le
 * comportement observable (URLs, statuts, codes, rôles, contrats de réponse) et doivent
 * passer SANS modification après le déplacement. Ils complètent
 * tests/connexions-banques.test.ts, tests/connecteur-studio.test.ts et
 * tests/oauth-shine.test.ts (qui mutent ou mockent le réseau).
 * Aucune mutation d'état partagé, aucun appel réseau : uniquement des GET en lecture
 * seule et des requêtes arrêtées avant toute écriture ou tout fetch. Choix délibérés :
 * - les chemins SHINE (annees-disponibles, charger-ia) ne sont exercés que sur les
 *   retours précoces (fournisseur inconnu / non-SHINE) : avec un connecteur Studio
 *   configuré ils appelleraient l'API Mistral réelle ;
 * - PUT/DELETE/tester/synchroniser sur un fournisseur VALIDE ne sont pas exercés :
 *   ils écriraient (upsert/delete de cleApi) ou appelleraient le réseau si des
 *   identifiants existent déjà en base (état partagé avec d'autres suites) ;
 * - le montage du routeur OAuth2 existant (banque-oauth.ts) reste dans server.ts.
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
    where: { email: "saisie-carac-cb@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-cb@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-cb@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Connexions bancaires — authentification (401)", () => {
  it("les 7 routes connexions-bancaires exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post" | "put" | "delete"]> = [
      ["/api/v1/connexions-bancaires", "get"],
      ["/api/v1/connexions-bancaires/QONTO", "put"],
      ["/api/v1/connexions-bancaires/QONTO", "delete"],
      ["/api/v1/connexions-bancaires/QONTO/tester", "post"],
      ["/api/v1/connexions-bancaires/QONTO/synchroniser", "post"],
      ["/api/v1/connexions-bancaires/QONTO/annees-disponibles", "get"],
      ["/api/v1/connexions-bancaires/QONTO/charger-ia", "post"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Connexions bancaires — rôles", () => {
  it("PUT /connexions-bancaires/:fournisseur réservé CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).put("/api/v1/connexions-bancaires/QONTO").set(HS()).send({ identifiants: {} });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("DELETE /connexions-bancaires/:fournisseur réservé CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).delete("/api/v1/connexions-bancaires/QONTO").set(HS());
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("GET /connexions-bancaires ouvert à tout rôle authentifié : 200 en SAISIE", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires").set(HS());
    expect(r.status).toBe(200);
  });
});

describe("Caractérisation Connexions bancaires — contrat de lecture", () => {
  it("GET /connexions-bancaires : 200 { fournisseurs[] } avec id, nom, champsRequis, connecte (lecture seule)", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires").set(H());
    expect(r.status).toBe(200);
    const fournisseurs = r.body.fournisseurs;
    expect(Array.isArray(fournisseurs)).toBe(true);
    expect(fournisseurs.length).toBeGreaterThan(0);
    for (const f of fournisseurs) {
      expect(typeof f.id).toBe("string");
      expect(typeof f.nom).toBe("string");
      expect(Array.isArray(f.champsRequis)).toBe(true);
      expect(typeof f.connecte).toBe("boolean");
    }
    expect(fournisseurs.map((f: any) => f.id)).toContain("QONTO");
    expect(fournisseurs.map((f: any) => f.id)).toContain("SHINE");
  });
});

describe("Caractérisation Connexions bancaires — identifiants, sans mutation", () => {
  it("PUT /connexions-bancaires/:fournisseur inconnu → 404 INCONNU (avant toute écriture)", async () => {
    const r = await request(app).put("/api/v1/connexions-bancaires/INCONNU").set(H()).send({ identifiants: { apiKey: "x", secretKey: "y" } });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("INCONNU");
  });

  it("PUT /connexions-bancaires/QONTO avec identifiants vides → 400 BAD_REQUEST (champs manquants, avant upsert)", async () => {
    const r = await request(app).put("/api/v1/connexions-bancaires/QONTO").set(H()).send({ identifiants: {} });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("DELETE /connexions-bancaires/:fournisseur inconnu → 404 INCONNU (avant toute recherche)", async () => {
    const r = await request(app).delete("/api/v1/connexions-bancaires/INCONNU").set(H());
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("INCONNU");
  });
});

describe("Caractérisation Connexions bancaires — tester / synchroniser, sans réseau", () => {
  it("POST /connexions-bancaires/:fournisseur/tester inconnu → 404 ECHEC_CONNEXION (avant identifiantsDe)", async () => {
    const r = await request(app).post("/api/v1/connexions-bancaires/INCONNU/tester").set(H()).send({});
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("ECHEC_CONNEXION");
  });

  it("POST /connexions-bancaires/:fournisseur/synchroniser inconnu → 404 ECHEC_SYNCHRO (avant identifiantsDe)", async () => {
    const r = await request(app).post("/api/v1/connexions-bancaires/INCONNU/synchroniser").set(H()).send({});
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("ECHEC_SYNCHRO");
  });
});

describe("Caractérisation Connexions bancaires — années disponibles / chargement IA (BAN-17/18), retours précoces", () => {
  it("GET /connexions-bancaires/:fournisseur/annees-disponibles inconnu → 404 INCONNU", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires/INCONNU/annees-disponibles").set(H());
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("INCONNU");
  });

  it("GET /connexions-bancaires/QONTO/annees-disponibles → 422 UNPROCESSABLE (réservé à SHINE, retour précoce sans appel Studio)", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires/QONTO/annees-disponibles").set(H());
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /connexions-bancaires/:fournisseur/charger-ia inconnu → 404 INCONNU", async () => {
    const r = await request(app).post("/api/v1/connexions-bancaires/INCONNU/charger-ia").set(H()).send({});
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("INCONNU");
  });

  it("POST /connexions-bancaires/QONTO/charger-ia → 422 UNPROCESSABLE (réservé à SHINE, retour précoce sans appel Studio)", async () => {
    const r = await request(app).post("/api/v1/connexions-bancaires/QONTO/charger-ia").set(H()).send({});
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});
