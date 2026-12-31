import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Clôture (reste) — chantier 4, étape 7 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 3 routes vers le routeur existant src/routes/cloture.ts
 * (qui porte déjà le barème IS HIS-11 depuis l'étape 1) :
 * - POST /exercices/:id/cloturer (HIS-06/03/04, clôture guidée + contrôle JUS-33) ;
 * - POST /exercices/:id/cloturer-annee (HIS-10, clôture manuelle d'année) ;
 * - POST /exercices/:id/deverrouiller (HIS-03/04, dérogation tracée).
 * Ils figent le comportement observable (URLs, statuts, codes, rôles, contrats) et doivent
 * passer SANS modification après le déplacement. Ils complètent tests/cloture.test.ts,
 * tests/cloture-annee.test.ts, tests/etat-cloture.test.ts, tests/justification.test.ts
 * (JUS-33) qui mutent (clôtures réelles). Les routes barème IS restent couvertes par
 * tests/caracterisation-bareme-is.test.ts.
 * Contrats figés ici :
 * - les 3 routes exigent le rôle CLOTURE (403 FORBIDDEN en SAISIE) ;
 * - contrôle societeId : cloturer et cloturer-annee contrôlent en route et renvoient
 *   403 FORBIDDEN sur exercice inexistant (pas 404) ; deverrouiller n'a PAS de contrôle
 *   en route — le service lève « Exercice introuvable » → 422 UNPROCESSABLE ;
 * - cloturer : dateCloture hors année de l'exercice → 422 DATE_CLOTURE_HORS_EXERCICE
 *   (contrôle AVANT le contrôle JUS-33 et avant toute mutation) ;
 * - cloturer-annee : annee non entière → 400 BAD_REQUEST (avant toute mutation) ;
 * - deverrouiller : exercice non verrouillé → 422 UNPROCESSABLE ; motif < 3 caractères →
 *   422 UNPROCESSABLE (avant toute mutation) ; aller-retour dédié : exercice verrouillé →
 *   200 { id, verrouille: false } avec déverrouillage effectif.
 * Mutations confinées à 2 exercices dédiés (années 2097 non verrouillé / 2098 verrouillé,
 * hors des années utilisées par les autres suites), supprimés en afterAll ; le reste est
 * en échec avant toute écriture. Seul un user SAISIE dédié est créé (nettoyé en afterAll).
 */

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let exerciceId = 0; // socle 2026
let exLibreId = 0; // dédié 2097, non verrouillé
let exVerrouilleId = 0; // dédié 2098, verrouillé

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } })).id;
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-cloture@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-cloture@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-cloture@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
  // Exercices dédiés (années hors des autres suites) : 2097 libre, 2098 verrouillé
  await prisma.exercice.deleteMany({ where: { societeId, annee: { in: [2097, 2098] } } });
  exLibreId = (await prisma.exercice.create({ data: { societeId, annee: 2097, dateOuverture: "01/01/2097" } })).id;
  exVerrouilleId = (await prisma.exercice.create({ data: { societeId, annee: 2098, dateOuverture: "01/01/2098", dateCloture: "31/12/2098", verrouille: true } })).id;
});

afterAll(async () => {
  await prisma.exercice.deleteMany({ where: { societeId, annee: { in: [2097, 2098] } } }).catch(() => undefined);
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Clôture — authentification (401)", () => {
  it("les 3 routes de clôture exigent un token (401 UNAUTHORIZED)", async () => {
    const urls = [
      "/api/v1/exercices/1/cloturer",
      "/api/v1/exercices/1/cloturer-annee",
      "/api/v1/exercices/1/deverrouiller",
    ];
    for (const url of urls) {
      const r = await request(app).post(url).send({});
      expect(r.status, `POST ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Clôture — rôles", () => {
  it("les 3 routes exigent le rôle CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const urls = [
      "/api/v1/exercices/1/cloturer",
      "/api/v1/exercices/1/cloturer-annee",
      "/api/v1/exercices/1/deverrouiller",
    ];
    for (const url of urls) {
      const r = await request(app).post(url).set(HS()).send({});
      expect(r.status, `POST ${url}`).toBe(403);
      expect(r.body.code).toBe("FORBIDDEN");
    }
  });
});

describe("Caractérisation Clôture — contrôle societeId (contrats distincts)", () => {
  it("cloturer et cloturer-annee : exercice inexistant (999999) → 403 FORBIDDEN (contrôle en route, avant toute mutation)", async () => {
    const urls = [
      "/api/v1/exercices/999999/cloturer",
      "/api/v1/exercices/999999/cloturer-annee",
    ];
    for (const url of urls) {
      const r = await request(app).post(url).set(H()).send({});
      expect(r.status, `POST ${url}`).toBe(403);
      expect(r.body.code).toBe("FORBIDDEN");
    }
  });

  it("deverrouiller : exercice inexistant (999999) → 422 UNPROCESSABLE (pas de contrôle en route, le service lève « Exercice introuvable »)", async () => {
    const r = await request(app).post("/api/v1/exercices/999999/deverrouiller").set(H()).send({ motif: "carac dérogation" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation Clôture — validations sans mutation", () => {
  it("POST /exercices/:id/cloturer avec dateCloture hors année de l'exercice → 422 DATE_CLOTURE_HORS_EXERCICE (avant JUS-33 et toute mutation)", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer`).set(H()).send({ dateCloture: "31/12/2025" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("DATE_CLOTURE_HORS_EXERCICE");
  });

  it("POST /exercices/:id/cloturer-annee avec annee non entière → 400 BAD_REQUEST (avant toute mutation)", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer-annee`).set(H()).send({ annee: "abc" });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /exercices/:id/deverrouiller sur exercice non verrouillé (dédié 2097) → 422 UNPROCESSABLE", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exLibreId}/deverrouiller`).set(H()).send({ motif: "carac dérogation" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation Clôture — aller-retour déverrouillage (exercice dédié 2098 verrouillé)", () => {
  it("motif court (< 3 caractères) → 422 UNPROCESSABLE sans déverrouiller ; motif valide → 200 { id, verrouille: false } avec effet effectif", async () => {
    const court = await request(app).post(`/api/v1/exercices/${exVerrouilleId}/deverrouiller`).set(H()).send({ motif: "ab" });
    expect(court.status).toBe(422);
    expect(court.body.code).toBe("UNPROCESSABLE");
    const toujoursVerrouille = await prisma.exercice.findUniqueOrThrow({ where: { id: exVerrouilleId } });
    expect(toujoursVerrouille.verrouille).toBe(true); // aucune mutation sur échec

    const ok = await request(app).post(`/api/v1/exercices/${exVerrouilleId}/deverrouiller`).set(H()).send({ motif: "carac dérogation" });
    expect(ok.status).toBe(200);
    expect(ok.body.id).toBe(exVerrouilleId);
    expect(ok.body.verrouille).toBe(false);
    const apres = await prisma.exercice.findUniqueOrThrow({ where: { id: exVerrouilleId } });
    expect(apres.verrouille).toBe(false);
  });
});
