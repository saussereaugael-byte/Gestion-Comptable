import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// TVA-01…06 : paramètre société, (dés)activation avec date d'effet, CA3/CA12 calculée
// depuis la comptabilité, TVA-02 (franchise : aucune déclaration), TVA-06 propagation.

let token = "";
let tokenValidateur = "";
let exerciceId = 0;
let societeId = 0;

const HV = () => ({ Authorization: `Bearer ${tokenValidateur}` });

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex26 = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  societeId = ex26.societeId;
  // exercice 2027 dédié + plan de comptes copié (les comptes sont par exercice)
  const ancien = await prisma.exercice.findUnique({ where: { societeId_annee: { societeId, annee: 2027 } } });
  if (ancien) {
    const ecr = await prisma.ecriture.findMany({ where: { exerciceId: ancien.id }, select: { id: true } });
    if (ecr.length) {
      await prisma.ligneEcriture.deleteMany({ where: { ecritureId: { in: ecr.map((x) => x.id) } } });
      await prisma.ecriture.deleteMany({ where: { id: { in: ecr.map((x) => x.id) } } });
    }
    await prisma.declarationTva.deleteMany({ where: { exerciceId: ancien.id } });
    await prisma.compte.deleteMany({ where: { exerciceId: ancien.id } });
    await prisma.exercice.delete({ where: { id: ancien.id } });
  }
  const ex = await prisma.exercice.create({ data: { societeId, annee: 2027, dateOuverture: "01/01/2027" } });
  exerciceId = ex.id;
  const comptes = await prisma.compte.findMany({ where: { exerciceId: ex26.id } });
  for (const c of comptes) {
    await prisma.compte.create({ data: { exerciceId, code: c.code, libelle: c.libelle, classe: c.classe, sensUsuel: c.sensUsuel } }).catch(() => undefined);
  }
  const argon2 = (await import("argon2")).default;
  const hash = await argon2.hash("valid1234");
  await prisma.utilisateur.upsert({
    where: { email: "validateur-tva@compta.local" },
    update: { role: "VALIDATION", societeId },
    create: { email: "validateur-tva@compta.local", passwordHash: hash, role: "VALIDATION", societeId },
  });
  tokenValidateur = (await request(app).post("/api/v1/auth/login").send({ email: "validateur-tva@compta.local", password: "valid1234" })).body.token;
  await prisma.declarationTva.deleteMany({ where: { societeId } });
});

afterAll(async () => {
  await prisma.societe.update({ where: { id: societeId }, data: { regimeTva: "REEL_NORMAL", tvaDateEffet: null } }).catch(() => undefined);
  await prisma.declarationTva.deleteMany({ where: { societeId } }).catch(() => undefined);
  const ecr = await prisma.ecriture.findMany({ where: { exerciceId }, select: { id: true } }).catch(() => []);
  if (ecr.length) {
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: { in: ecr.map((x) => x.id) } } }).catch(() => undefined);
    await prisma.ecriture.deleteMany({ where: { id: { in: ecr.map((x) => x.id) } } }).catch(() => undefined);
  }
  await prisma.compte.deleteMany({ where: { exerciceId } }).catch(() => undefined);
  await prisma.exercice.deleteMany({ where: { societeId, annee: 2027 } }).catch(() => undefined);
  await prisma.$disconnect();
});

async function venteAvecTva() {
  // écriture de vente validée : 411 / 707 / 44571 — date en janvier 2026
  const r = await request(app).post("/api/v1/ecritures").set(H()).send({
    exerciceId,
    journalCode: "VE",
    date: "15/01/2027",
    libelle: "Vente TVA test",
    lignes: [
      { compteCode: "411", libelle: "Client", debit: 1200, credit: 0 },
      { compteCode: "707", libelle: "Vente", debit: 0, credit: 1000 },
      { compteCode: "44571", libelle: "TVA 20%", debit: 0, credit: 200 },
    ],
  });
  expect(r.status).toBe(201);
  const id = r.body.ecriture.id;
  const v = await request(app).post(`/api/v1/ecritures/${id}/valider`).set(HV());
  expect(v.status).toBe(200);
}

describe("TVA-01/03 — paramètre société", () => {
  it("GET paramètre : régime réel normal actif par défaut", async () => {
    const r = await request(app).get("/api/v1/tva/parametre").set(H());
    expect(r.status).toBe(200);
    expect(r.body.regime).toBe("REEL_NORMAL");
    expect(r.body.actif).toBe(true);
  });

  it("PUT régime inconnu → 422 ; date invalide → 422", async () => {
    const r1 = await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "XXX", dateEffet: "01/01/2027" });
    expect(r1.status).toBe(422);
    const r2 = await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "FRANCHISE", dateEffet: "2026-01-01" });
    expect(r2.status).toBe(422);
  });

  it("PUT FRANCHISE avec date d'effet (TVA-03) : mention art. 293 B, TVA inactive", async () => {
    const r = await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "FRANCHISE", dateEffet: "01/01/2026" });
    expect(r.status).toBe(200);
    expect(r.body.actif).toBe(false);
    expect(r.body.mentionFacture).toContain("293 B");
  });
});

describe("TVA-02 / EDI-09 — TVA désactivée", () => {
  it("aucune déclaration calculable en franchise (422)", async () => {
    const r = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId, periode: "2027-01" });
    expect(r.status).toBe(422);
    expect(r.body.message).toContain("293 B");
  });
});

describe("TVA-04 — CA3 calculée depuis la comptabilité", () => {
  beforeAll(async () => {
    await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "REEL_NORMAL", dateEffet: "01/01/2026" });
    // nettoyage des écritures de test d'un run précédent (base persistante, FK lignes d'abord)
    const vieilles = await prisma.ecriture.findMany({ where: { libelle: "Vente TVA test" }, select: { id: true } });
    if (vieilles.length) {
      await prisma.ligneEcriture.deleteMany({ where: { ecritureId: { in: vieilles.map((v) => v.id) } } });
      await prisma.ecriture.deleteMany({ where: { id: { in: vieilles.map((v) => v.id) } } });
    }
    await venteAvecTva();
  });

  it("calcul CA3 2026-01 : CA HT 1000, TVA collectée 200", async () => {
    const r = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId, periode: "2027-01" });
    expect(r.status).toBe(200);
    const d = r.body.declaration;
    expect(d.type).toBe("CA3");
    expect(d.caHt).toBeCloseTo(1000, 5);
    expect(d.tvaCollectee).toBeCloseTo(200, 5);
    expect(d.tvaDue).toBeCloseTo(200, 5);
  });

  it("période invalide → 400 ; période hors exercice → 422", async () => {
    const r1 = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId, periode: "01/2026" });
    expect(r1.status).toBe(400);
    const r2 = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId, periode: "2026-01" });
    expect(r2.status).toBe(422);
  });

  it("validation puis liste", async () => {
    const r = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId, periode: "2027-01" });
    const id = r.body.declaration.id;
    const v = await request(app).post(`/api/v1/tva/declarations/${id}/valider`).set(H());
    expect(v.status).toBe(200);
    expect(v.body.declaration.statut).toBe("VALIDEE");
    const l = await request(app).get(`/api/v1/tva/declarations?exerciceId=${exerciceId}`).set(H());
    expect(l.body.declarations.length).toBeGreaterThanOrEqual(1);
  });

  it("CA12 en réel simplifié (TVA-04)", async () => {
    await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "REEL_SIMPLIFIE", dateEffet: "01/01/2026" });
    const r = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId, periode: "2027" });
    expect(r.status).toBe(200);
    expect(r.body.declaration.type).toBe("CA12");
    await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "REEL_NORMAL", dateEffet: "01/01/2026" });
  });

  it("isolation : déclaration d'un autre exercice → 404", async () => {
    const r = await request(app).post("/api/v1/tva/declarations/calculer").set(H()).send({ exerciceId: 999999, periode: "2027-01" });
    expect([404, 422]).toContain(r.status);
  });
});
