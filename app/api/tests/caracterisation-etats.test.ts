import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine États — chantier 4, étape 7 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 6 routes vers src/routes/etats.ts, issues de 2 régions
 * de server.ts :
 * - section « États » : GET /etats/balance, GET /etats/grand-livre ;
 * - section « États financiers, comparaison et clôture (HIS-01…06) » :
 *   GET /etats/compte-de-resultat, GET /etats/bilan, GET /etats/sig, GET /etats/comparaison.
 * Ils figent le comportement observable (URLs, statuts, codes, contrats de réponse) et
 * doivent passer SANS modification après le déplacement. Ils complètent tests/api.test.ts,
 * tests/cloture.test.ts, tests/etats-fec.test.ts, tests/exports-bilan.test.ts (qui mutent :
 * clôtures réelles, écritures dédiées).
 * Contrats figés ici :
 * - les 6 routes sont des GET sans requireRole (authMiddleware seul) : ouvertes à tout
 *   rôle authentifié (200 en SAISIE) ;
 * - les 5 routes scopées exercice contrôlent exerciceDeLaSociete et renvoient 403
 *   FORBIDDEN « Exercice d'une autre société » sur exercice inexistant (999999) ;
 * - GET /etats/comparaison ne contrôle PAS l'exercice en amont : il filtre par societeId
 *   dans le service — ids inexistants → 200 avec etats/variations vides, sans params →
 *   tous les exercices de la société (contrat : réponse objet
 *   { exerciceReference, etats[], variations[] }) ;
 * - branches de filtres figées : ?annee= (balance), ?compte= (grand-livre),
 *   ?exerciceIds= / ?annees= (comparaison).
 * Aucune mutation : uniquement des GET en lecture seule sur le socle de test et des
 * requêtes en échec (403 avant tout calcul). Seul un user SAISIE dédié est créé
 * (nettoyé en afterAll).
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
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } })).id;
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-etats@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-etats@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-etats@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation États — authentification (401)", () => {
  it("les 6 routes etats exigent un token (401 UNAUTHORIZED)", async () => {
    const urls = [
      "/api/v1/etats/balance?exerciceId=1",
      "/api/v1/etats/grand-livre?exerciceId=1",
      "/api/v1/etats/compte-de-resultat?exerciceId=1",
      "/api/v1/etats/bilan?exerciceId=1",
      "/api/v1/etats/sig?exerciceId=1",
      "/api/v1/etats/comparaison",
    ];
    for (const url of urls) {
      const r = await request(app).get(url);
      expect(r.status, `GET ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation États — rôles", () => {
  it("aucun requireRole sur les 6 routes : 200 en SAISIE sur balance et comparaison", async () => {
    const b = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceId}`).set(HS());
    expect(b.status).toBe(200);
    const c = await request(app).get("/api/v1/etats/comparaison").set(HS());
    expect(c.status).toBe(200);
  });
});

describe("Caractérisation États — contrôle d'exercice (403)", () => {
  it("les 5 routes scopées exercice renvoient 403 FORBIDDEN sur exercice inexistant (999999)", async () => {
    const urls = [
      "/api/v1/etats/balance?exerciceId=999999",
      "/api/v1/etats/grand-livre?exerciceId=999999",
      "/api/v1/etats/compte-de-resultat?exerciceId=999999",
      "/api/v1/etats/bilan?exerciceId=999999",
      "/api/v1/etats/sig?exerciceId=999999",
    ];
    for (const url of urls) {
      const r = await request(app).get(url).set(H());
      expect(r.status, `GET ${url}`).toBe(403);
      expect(r.body.code).toBe("FORBIDDEN");
    }
  });
});

describe("Caractérisation États — contrats de lecture (socle, lecture seule)", () => {
  it("GET /etats/balance?exerciceId → 200 { balance } ; branche ?annee= acceptée", async () => {
    const r = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty("balance");
    const f = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceId}&annee=2026`).set(H());
    expect(f.status).toBe(200);
    expect(f.body).toHaveProperty("balance");
  });

  it("GET /etats/grand-livre?exerciceId → 200 { grandLivre } ; branche ?compte= acceptée", async () => {
    const r = await request(app).get(`/api/v1/etats/grand-livre?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty("grandLivre");
    const f = await request(app).get(`/api/v1/etats/grand-livre?exerciceId=${exerciceId}&compte=512`).set(H());
    expect(f.status).toBe(200);
    expect(f.body).toHaveProperty("grandLivre");
  });

  it("GET /etats/compte-de-resultat?exerciceId → 200 { compteDeResultat }", async () => {
    const r = await request(app).get(`/api/v1/etats/compte-de-resultat?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty("compteDeResultat");
  });

  it("GET /etats/bilan?exerciceId → 200 { bilan }", async () => {
    const r = await request(app).get(`/api/v1/etats/bilan?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty("bilan");
  });

  it("GET /etats/sig?exerciceId → 200 { sig }", async () => {
    const r = await request(app).get(`/api/v1/etats/sig?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body).toHaveProperty("sig");
  });

  it("GET /etats/comparaison → 200 { exerciceReference, etats[], variations[] } (tous les exercices de la société)", async () => {
    const r = await request(app).get("/api/v1/etats/comparaison").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.etats)).toBe(true);
    expect(Array.isArray(r.body.variations)).toBe(true);
  });

  it("GET /etats/comparaison?exerciceIds=999999 → 200 etats/variations vides (ids filtrés par societeId dans le service, pas de 403)", async () => {
    const r = await request(app).get("/api/v1/etats/comparaison?exerciceIds=999999").set(H());
    expect(r.status).toBe(200);
    expect(r.body.etats).toEqual([]);
    expect(r.body.variations).toEqual([]);
  });

  it("GET /etats/comparaison?exerciceIds=<socle>&annees=2026 → 200 avec l'état de l'exercice socle (branches exerciceIds/annees)", async () => {
    const r = await request(app).get(`/api/v1/etats/comparaison?exerciceIds=${exerciceId}&annees=2026`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.etats).toHaveLength(1);
    expect(r.body.etats[0].exerciceId).toBe(exerciceId);
    expect(r.body.etats[0].annee).toBe(2026);
  });
});
