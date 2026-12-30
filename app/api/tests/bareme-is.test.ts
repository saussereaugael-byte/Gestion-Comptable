import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { calculIS, tranchesISPourAnnee, definirTranchesIS, TRANCHES_IS_DEFAUT } from "../src/services/parametres-legaux.service";

const prisma = new PrismaClient();

// HIS-11 — Barème IS paramétrable par année d'application (table TrancheIS, paramètre légal
// NATIONAL : pas de societeId). Année 2099 utilisée pour ne pas interférer avec les autres suites
// (les tranches sont globales et couvrent aussi les années ultérieures).

const ANNEE_TEST = 2099;
const TRANCHES_TEST = [
  { ordre: 1, seuilCaHtMax: null, taux: 10, plafondBenefice: 60 },
  { ordre: 2, seuilCaHtMax: null, taux: 30, plafondBenefice: null },
];

let tokenCloture = "";
let tokenAdmin = "";
let societeId = 0;
let exerciceId = 0;

const H = () => ({ Authorization: `Bearer ${tokenCloture}` });
const HA = () => ({ Authorization: `Bearer ${tokenAdmin}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  tokenCloture = await loginTest(); // rôle CLOTURE
  await prisma.utilisateur.upsert({
    where: { email: "bareme-admin@compta.local" },
    update: { role: "ADMINISTRATEUR", statut: "ACTIF", societeId: socle.societeId, totpSecret: null },
    create: { email: "bareme-admin@compta.local", passwordHash: await argon2.hash("admin1234"), role: "ADMINISTRATEUR", statut: "ACTIF", societeId: socle.societeId },
  });
  tokenAdmin = (await request(app).post("/api/v1/auth/login").send({ email: "bareme-admin@compta.local", password: "admin1234" })).body.token;
  // société dédiée + exercice 2099 pour le test de clôture avec barème modifié
  const s = await prisma.societe.create({
    data: { denomination: "Société Test Barème IS", siren: "555555556", regimeFiscal: "IS", dateOuvertureExercice: "01/01/2099" },
  });
  societeId = s.id;
  // utilisateur CLOTURE rattaché à CETTE société (les écritures exigent la société du compte)
  await prisma.utilisateur.upsert({
    where: { email: "bareme-cloture@compta.local" },
    update: { role: "CLOTURE", statut: "ACTIF", societeId, totpSecret: null },
    create: { email: "bareme-cloture@compta.local", passwordHash: await argon2.hash("cloture1234"), role: "CLOTURE", statut: "ACTIF", societeId },
  });
  tokenCloture = (await request(app).post("/api/v1/auth/login").send({ email: "bareme-cloture@compta.local", password: "cloture1234" })).body.token;
  const ex = await prisma.exercice.create({
    data: { societeId, annee: ANNEE_TEST, dateOuverture: "01/01/2099", planVersion: "2026" },
  });
  exerciceId = ex.id;
  const ex2026 = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  const comptes = await prisma.compte.findMany({ where: { exerciceId: ex2026.id } });
  await prisma.compte.createMany({
    data: comptes.map((c) => ({ exerciceId, code: c.code, libelle: c.libelle, classe: c.classe, sensUsuel: c.sensUsuel })),
  });
  for (const code of ["BQ", "CA", "AC", "VE", "OD"]) {
    await prisma.journal.upsert({ where: { societeId_code: { societeId, code } }, update: {}, create: { societeId, code, libelle: code } });
  }
  // vente 100 € en 2099 (411 D / 707 C)
  const c = await request(app).post("/api/v1/ecritures").set(H()).send({
    exerciceId,
    journalCode: "OD",
    date: "15/03/2099",
    libelle: "Vente 2099",
    lignes: [
      { compteCode: "411", libelle: "client", debit: 100, credit: 0 },
      { compteCode: "707", libelle: "vente", debit: 0, credit: 100 },
    ],
  });
  expect(c.status).toBe(201);
  const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set(H());
  expect(v.status).toBe(200);
});

afterAll(async () => {
  await prisma.trancheIS.deleteMany({ where: { anneeApplication: ANNEE_TEST } });
  const exs = await prisma.exercice.findMany({ where: { societeId } });
  for (const ex of exs) {
    const ecr = await prisma.ecriture.findMany({ where: { exerciceId: ex.id } });
    for (const e of ecr) await prisma.ligneEcriture.deleteMany({ where: { ecritureId: e.id } });
    await prisma.ecriture.deleteMany({ where: { exerciceId: ex.id } });
    await prisma.compte.deleteMany({ where: { exerciceId: ex.id } });
  }
  await prisma.exercice.deleteMany({ where: { societeId } });
  await prisma.journal.deleteMany({ where: { societeId } });
  await prisma.societe.deleteMany({ where: { id: societeId } });
  await prisma.$disconnect();
});

describe("HIS-11 — calculIS (unitaire)", () => {
  it("barème par défaut : taux réduit PME si CA < seuil, plafond 42 500 € puis 25 %", () => {
    expect(calculIS(700, 1200)).toBeCloseTo(105, 2);
    expect(calculIS(100000, 5000000)).toBeCloseTo(20750, 2); // 42 500 × 15 % + 57 500 × 25 %
    expect(calculIS(100000, 20000000)).toBeCloseTo(25000, 2); // CA ≥ seuil → 25 % à plat
    expect(calculIS(0, 1200)).toBe(0);
    expect(calculIS(-500, 1200)).toBe(0);
  });

  it("tranches personnalisées : plafond puis reliquat à la tranche suivante", () => {
    expect(calculIS(100, 0, TRANCHES_TEST)).toBeCloseTo(18, 2); // 60 × 10 % + 40 × 30 %
    expect(calculIS(50, 0, TRANCHES_TEST)).toBeCloseTo(5, 2); // sous le plafond → 10 %
  });

  it("le seuil de CA HT sélectionne la 1ʳᵉ tranche applicable", () => {
    const tranches = [
      { ordre: 1, seuilCaHtMax: 1000, taux: 15, plafondBenefice: null },
      { ordre: 2, seuilCaHtMax: null, taux: 25, plafondBenefice: null },
    ];
    expect(calculIS(100, 500, tranches)).toBeCloseTo(15, 2);
    expect(calculIS(100, 5000, tranches)).toBeCloseTo(25, 2);
  });
});

describe("HIS-11 — persistance des tranches (service)", () => {
  it("sans tranche en table, tranchesISPourAnnee renvoie le barème légal par défaut", async () => {
    const t = await tranchesISPourAnnee(ANNEE_TEST);
    expect(t).toEqual(TRANCHES_IS_DEFAUT);
  });

  it("definirTranchesIS remplace les tranches de l'année ; années ultérieures en héritent", async () => {
    await definirTranchesIS(ANNEE_TEST, TRANCHES_TEST);
    expect(await tranchesISPourAnnee(ANNEE_TEST)).toEqual(TRANCHES_TEST);
    expect(await tranchesISPourAnnee(ANNEE_TEST + 1)).toEqual(TRANCHES_TEST);
    // une année antérieure garde le barème par défaut
    expect(await tranchesISPourAnnee(2026)).toEqual(TRANCHES_IS_DEFAUT);
    await prisma.trancheIS.deleteMany({ where: { anneeApplication: ANNEE_TEST } });
    expect(await tranchesISPourAnnee(ANNEE_TEST)).toEqual(TRANCHES_IS_DEFAUT);
  });
});

describe("HIS-11 — API /bareme-is", () => {
  it("GET renvoie le barème par défaut (parDefaut=true) quand aucune tranche n'est définie", async () => {
    const r = await request(app).get(`/api/v1/bareme-is?annee=${ANNEE_TEST}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.annee).toBe(ANNEE_TEST);
    expect(r.body.parDefaut).toBe(true);
    expect(r.body.tranches).toEqual(TRANCHES_IS_DEFAUT);
  });

  it("PUT sans rôle ADMINISTRATEUR → 403", async () => {
    const r = await request(app).put("/api/v1/bareme-is").set(H()).send({ anneeApplication: ANNEE_TEST, tranches: TRANCHES_TEST });
    expect(r.status).toBe(403);
  });

  it("PUT avec tranche invalide (taux manquant) → 422", async () => {
    const r = await request(app).put("/api/v1/bareme-is").set(HA()).send({ anneeApplication: ANNEE_TEST, tranches: [{ ordre: 1 }] });
    expect(r.status).toBe(422);
  });

  it("PUT ADMINISTRATEUR enregistre les tranches, GET les restitue (parDefaut=false), audit tracé", async () => {
    const r = await request(app).put("/api/v1/bareme-is").set(HA()).send({ anneeApplication: ANNEE_TEST, tranches: TRANCHES_TEST });
    expect(r.status).toBe(200);
    expect(r.body.tranches).toEqual(TRANCHES_TEST);

    const g = await request(app).get(`/api/v1/bareme-is?annee=${ANNEE_TEST}`).set(H());
    expect(g.status).toBe(200);
    expect(g.body.parDefaut).toBe(false);
    expect(g.body.tranches).toEqual(TRANCHES_TEST);

    const trace = await prisma.auditLog.findFirst({ where: { action: "MODIFICATION_BAREME_IS" }, orderBy: { id: "desc" } });
    expect(trace).toBeTruthy();
    expect(trace!.entite).toContain(`annee:${ANNEE_TEST}`);

    await prisma.trancheIS.deleteMany({ where: { anneeApplication: ANNEE_TEST } });
  });
});

describe("HIS-11 — clôture avec barème modifié", () => {
  it("clôture de l'année 2099 : l'IS est calculé avec les tranches enregistrées (et non le barème par défaut)", async () => {
    await request(app).put("/api/v1/bareme-is").set(HA()).send({ anneeApplication: ANNEE_TEST, tranches: TRANCHES_TEST });
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer-annee`).set(H()).send({ annee: ANNEE_TEST });
    expect(r.status).toBe(200);
    expect(r.body.impot).toBeCloseTo(18, 2); // 60 × 10 % + 40 × 30 % (barème défaut aurait donné 15)
    expect(r.body.resultat).toBeCloseTo(82, 2); // 100 - 18
    await prisma.trancheIS.deleteMany({ where: { anneeApplication: ANNEE_TEST } });
  });
});
