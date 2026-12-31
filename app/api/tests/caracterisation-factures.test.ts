import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Factures & facturation électronique — chantier 4,
 * étape 7 (docs/plan-decoupage-server.md). Écrits AVANT le déplacement des 8 routes vers
 * src/routes/factures.ts (section « Facturation clients (TRV-01) + facturation
 * électronique (FE-01…06) » de server.ts) :
 * GET /factures, POST /factures, POST /factures/:id/emettre, POST /factures/:id/cycle,
 * POST /factures/:id/relancer, POST /factures/:id/comptabiliser, POST /fe/reception,
 * GET /fe/conformite.
 * Ils figent le comportement observable (URLs, statuts, codes, rôles, contrats) et doivent
 * passer SANS modification après le déplacement. Ils complètent tests/fe.test.ts (qui mute :
 * cycle de vie complet, émission, comptabilisation).
 * Contrats figés ici :
 * - emettre / relancer / comptabiliser exigent VALIDATION|CLOTURE (403 en SAISIE) ;
 *   création, cycle et réception n'ont PAS de requireRole (en SAISIE on atteint le
 *   handler : 400/404 métier, pas 403 de rôle) ;
 * - mapping statut→code de la route : 400 → BAD_REQUEST, 404 → NOT_FOUND, sinon
 *   UNPROCESSABLE (ex. SIREN invalide 422 → code UNPROCESSABLE) ;
 * - facture inexistante (999999) → 404 NOT_FOUND sur emettre/cycle/relancer/comptabiliser ;
 * - réception fournisseur : libelle/montant requis → 400 BAD_REQUEST ;
 * - GET /fe/conformite → 200 { total, rejets, enCours, acceptees, factures[] }.
 * Mutations confinées à une facture dédiée (clientNom préfixé carac-factures-, date en
 * année 2097 : le numero séquentiel FA-<annee>-xxxx ne collisionne pas avec les factures
 * 2026 de tests/fe.test.ts, contrainte unique societeId+numero), nettoyée en afterAll
 * (lignes puis facture) ; le reste est en lecture seule ou en échec avant toute écriture.
 * Seul un user SAISIE dédié est créé (nettoyé en afterAll).
 */

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

const PREFIXE = "carac-factures-";

/** Payload de création valide (pattern tests/fe.test.ts) — année 2097 dédiée au numero. */
function payloadFactureOk(clientNom: string) {
  return {
    type: "FACTURE",
    clientNom,
    clientSiren: "000000000",
    date: "10/01/2097",
    echeance: "09/02/2097",
    lignes: [{ libelle: "Prestation carac", quantite: 2, prixUnitaire: 500, tauxTva: 20 }],
  };
}

/** Supprime les restes d'un run précédent (lignes puis factures du préfixe dédié). */
async function nettoyerFacturesDediees() {
  await prisma.ligneFacture.deleteMany({ where: { facture: { societeId, clientNom: { startsWith: PREFIXE } } } }).catch(() => undefined);
  await prisma.facture.deleteMany({ where: { societeId, clientNom: { startsWith: PREFIXE } } }).catch(() => undefined);
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  await nettoyerFacturesDediees();
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-factures@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-factures@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-factures@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await nettoyerFacturesDediees().catch(() => undefined);
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Factures — authentification (401)", () => {
  it("les 8 routes factures/fe exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post"]> = [
      ["/api/v1/factures", "get"],
      ["/api/v1/factures", "post"],
      ["/api/v1/factures/1/emettre", "post"],
      ["/api/v1/factures/1/cycle", "post"],
      ["/api/v1/factures/1/relancer", "post"],
      ["/api/v1/factures/1/comptabiliser", "post"],
      ["/api/v1/fe/reception", "post"],
      ["/api/v1/fe/conformite", "get"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url).send({});
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Factures — rôles", () => {
  it("emettre, relancer, comptabiliser réservés VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const urls = [
      "/api/v1/factures/999999/emettre",
      "/api/v1/factures/999999/relancer",
      "/api/v1/factures/999999/comptabiliser",
    ];
    for (const url of urls) {
      const r = await request(app).post(url).set(HS()).send({});
      expect(r.status, `POST ${url}`).toBe(403);
      expect(r.body.code).toBe("FORBIDDEN");
    }
  });

  it("création, cycle et réception sans requireRole : en SAISIE on atteint le handler (400/404 métier, pas 403)", async () => {
    const create = await request(app).post("/api/v1/factures").set(HS()).send({});
    expect(create.status).toBe(400);
    expect(create.body.code).toBe("BAD_REQUEST");
    const cycle = await request(app).post("/api/v1/factures/999999/cycle").set(HS()).send({ statut: "LUE" });
    expect(cycle.status).toBe(404);
    expect(cycle.body.code).toBe("NOT_FOUND");
    const reception = await request(app).post("/api/v1/fe/reception").set(HS()).send({});
    expect(reception.status).toBe(400);
    expect(reception.body.code).toBe("BAD_REQUEST");
  });

  it("lectures ouvertes à tout rôle authentifié : 200 en SAISIE sur GET /factures et GET /fe/conformite", async () => {
    for (const url of ["/api/v1/factures", "/api/v1/fe/conformite"]) {
      const r = await request(app).get(url).set(HS());
      expect(r.status, `GET ${url}`).toBe(200);
    }
  });
});

describe("Caractérisation Factures — validations et erreurs sans mutation", () => {
  it("POST /factures sans clientNom → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/factures").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /factures avec SIREN invalide → 422 statut, code UNPROCESSABLE (mapping de la route)", async () => {
    const r = await request(app).post("/api/v1/factures").set(H()).send({ ...payloadFactureOk(`${PREFIXE}siren`), clientSiren: "12" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /factures sans lignes → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/factures").set(H()).send({ ...payloadFactureOk(`${PREFIXE}sans-lignes`), lignes: [] });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("facture inexistante (999999) → 404 NOT_FOUND sur emettre, cycle, relancer, comptabiliser", async () => {
    const urls = [
      "/api/v1/factures/999999/emettre",
      "/api/v1/factures/999999/cycle",
      "/api/v1/factures/999999/relancer",
      "/api/v1/factures/999999/comptabiliser",
    ];
    for (const url of urls) {
      const r = await request(app).post(url).set(H()).send({ statut: "LUE" });
      expect(r.status, `POST ${url}`).toBe(404);
      expect(r.body.code).toBe("NOT_FOUND");
    }
  });

  it("POST /fe/reception sans libelle/montant → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/fe/reception").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });
});

describe("Caractérisation Factures — contrats de lecture", () => {
  it("GET /factures → 200 { factures[] } (tableau)", async () => {
    const r = await request(app).get("/api/v1/factures").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.factures)).toBe(true);
  });

  it("GET /fe/conformite → 200 { total, rejets, enCours, acceptees, factures[] }", async () => {
    const r = await request(app).get("/api/v1/fe/conformite").set(H());
    expect(r.status).toBe(200);
    expect(typeof r.body.total).toBe("number");
    expect(Array.isArray(r.body.factures)).toBe(true);
  });
});

describe("Caractérisation Factures — aller-retour de création (facture dédiée)", () => {
  it("POST /factures valide → 201 { facture } (BROUILLON, numero FA-2097-xxxx, totaux calculés) puis GET /factures la liste", async () => {
    const create = await request(app).post("/api/v1/factures").set(H()).send(payloadFactureOk(`${PREFIXE}client SARL`));
    expect(create.status).toBe(201);
    const f = create.body.facture;
    expect(f.statut).toBe("BROUILLON");
    expect(f.numero).toMatch(/^FA-2097-\d{4}$/); // année dédiée : pas de collision avec les FA-2026 de fe.test.ts
    expect(f.totalHt).toBeCloseTo(1000, 5);
    expect(f.totalTva).toBeCloseTo(200, 5);
    expect(f.totalTtc).toBeCloseTo(1200, 5);
    expect(f.clientNom).toBe(`${PREFIXE}client SARL`);

    const liste = await request(app).get("/api/v1/factures").set(H());
    expect(liste.status).toBe(200);
    expect(liste.body.factures.map((x: any) => x.id)).toContain(f.id);
  });
});
