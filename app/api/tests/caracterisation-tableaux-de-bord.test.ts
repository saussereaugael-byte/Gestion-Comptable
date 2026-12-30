import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Tableaux de bord — chantier 4, étape 3
 * (docs/plan-decoupage-server.md). Écrits AVANT le déplacement de la route
 * GET /api/v1/tableaux-de-bord/aging (section « TRV-05 avancé : tableau de bord »,
 * aging créances 411 / dettes 401, alertes, compteurs JUS-32) vers
 * src/routes/tableaux-de-bord.ts : ils figent le comportement observable (URL,
 * statuts, codes, rôles, contrat de réponse) et doivent passer SANS modification
 * après le déplacement. Ils complètent tests/tableau-de-bord-avance.test.ts
 * (TRV-05, qui mute : écritures dédiées sur une société isolée).
 * Aucune mutation d'état partagé : uniquement des GET ; seules des entités
 * dédiées (user SAISIE, société B + exercice pour le 403 cross-société) sont
 * créées en base et nettoyées en afterAll.
 */

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let exerciceId = 0; // exercice 2026 du socle
let autreSocieteId = 0;
let autreExerciceId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } })).id;
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-tdb@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-tdb@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-tdb@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
  // société B dédiée (403 cross-société) — entités dédiées, nettoyées en afterAll
  const s = await prisma.societe.create({
    data: { denomination: "Société Carac TDB", siren: "321321321", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  const ex = await prisma.exercice.create({
    data: { societeId: autreSocieteId, annee: 2026, dateOuverture: "01/01/2026", dateCloture: "31/12/2026" },
  });
  autreExerciceId = ex.id;
});

afterAll(async () => {
  await prisma.exercice.delete({ where: { id: autreExerciceId } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Tableaux de bord — authentification et isolation (TRV-05)", () => {
  it("GET /tableaux-de-bord/aging sans token → 401 UNAUTHORIZED", async () => {
    const r = await request(app).get(`/api/v1/tableaux-de-bord/aging?exerciceId=${exerciceId}`);
    expect(r.status).toBe(401);
    expect(r.body.code).toBe("UNAUTHORIZED");
  });

  it("exercice inexistant → 403 FORBIDDEN", async () => {
    const r = await request(app).get("/api/v1/tableaux-de-bord/aging?exerciceId=999999").set(H());
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("exercice d'une autre société → 403 FORBIDDEN", async () => {
    const r = await request(app).get(`/api/v1/tableaux-de-bord/aging?exerciceId=${autreExerciceId}`).set(H());
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("lecture ouverte à tout rôle authentifié : 200 en SAISIE", async () => {
    const r = await request(app).get(`/api/v1/tableaux-de-bord/aging?exerciceId=${exerciceId}`).set(HS());
    expect(r.status).toBe(200);
  });
});

describe("Caractérisation Tableaux de bord — contrat de réponse (TRV-05 / JUS-32)", () => {
  it("200 { aging: { creances, dettes }, alertes, justification } — buckets 0-30/31-60/61-90/>90", async () => {
    const r = await request(app).get(`/api/v1/tableaux-de-bord/aging?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    const a = r.body.aging;
    expect(a).toBeTruthy();
    for (const cote of ["creances", "dettes"]) {
      expect(typeof a[cote].total).toBe("number");
      expect(a[cote].total).toBeGreaterThanOrEqual(0);
      const buckets = a[cote].buckets;
      expect(Array.isArray(buckets)).toBe(true);
      expect(buckets.map((b: any) => b.tranche)).toEqual(["0-30", "31-60", "61-90", ">90"]);
      for (const b of buckets) expect(typeof b.montant).toBe("number");
      // total = somme des buckets
      expect(a[cote].total).toBeCloseTo(buckets.reduce((s: number, b: any) => s + b.montant, 0), 6);
    }
    expect(Array.isArray(r.body.alertes)).toBe(true);
    for (const al of r.body.alertes) {
      expect(typeof al.type).toBe("string");
      expect(typeof al.message).toBe("string");
      expect(typeof al.montant).toBe("number");
    }
    expect(typeof r.body.justification.nonJustifiees).toBe("number");
    expect(typeof r.body.justification.aTransmettre).toBe("number");
  });

  it("paramètre annee : année sans écritures → aging à zéro (défaut = année de l'exercice, HIS-07)", async () => {
    const r = await request(app).get(`/api/v1/tableaux-de-bord/aging?exerciceId=${exerciceId}&annee=1950`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.aging.creances.total).toBe(0);
    expect(r.body.aging.dettes.total).toBe(0);
    for (const cote of ["creances", "dettes"]) {
      for (const b of r.body.aging[cote].buckets) expect(b.montant).toBe(0);
    }
  });
});
