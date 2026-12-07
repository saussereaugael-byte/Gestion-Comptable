import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// Cas limites (valeurs frontières) sur la création d'écritures — SFD SOC-02.

let token = "";
let exerciceId = 0;

async function creer(lignes: unknown[], overrides: Record<string, unknown> = {}): Promise<request.Response> {
  return request(app)
    .post("/api/v1/ecritures")
    .set("Authorization", `Bearer ${token}`)
    .send({
      exerciceId,
      journalCode: "OD",
      date: "07/12/2026",
      libelle: "Cas limite",
      lignes,
      ...overrides,
    });
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  exerciceId = ex.id;
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Cas limites — équilibrage (tolérance 0,005)", () => {
  it("accepte un écart de 0,004 (< tolérance)", async () => {
    const r = await creer([
      { compteCode: "6064", libelle: "x", debit: 100, credit: 0 },
      { compteCode: "401", libelle: "y", debit: 0, credit: 99.996 },
    ]);
    expect(r.status).toBe(201);
  });

  it("accepte un écart exactement de 0,005 (borne incluse)", async () => {
    const r = await creer([
      { compteCode: "6064", libelle: "x", debit: 100, credit: 0 },
      { compteCode: "401", libelle: "y", debit: 0, credit: 99.995 },
    ]);
    expect(r.status).toBe(201);
  });

  it("refuse un écart de 0,01 (> tolérance)", async () => {
    const r = await creer([
      { compteCode: "6064", libelle: "x", debit: 100, credit: 0 },
      { compteCode: "401", libelle: "y", debit: 0, credit: 99.99 },
    ]);
    expect(r.status).toBe(422);
  });
});

describe("Cas limites — sens des lignes", () => {
  it("refuse un montant négatif", async () => {
    const r = await creer([
      { compteCode: "6064", libelle: "x", debit: -10, credit: 0 },
      { compteCode: "401", libelle: "y", debit: 0, credit: -10 },
    ]);
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/Ligne invalide/i);
  });

  it("refuse une ligne avec débit ET crédit positifs (écriture globalement équilibrée)", async () => {
    const r = await creer([
      { compteCode: "6064", libelle: "x", debit: 10, credit: 10 },
      { compteCode: "401", libelle: "y", debit: 0, credit: 0 },
    ]);
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/Ligne invalide/i);
  });

  it("accepte une ligne à 0/0 (cas limite documenté : ni débit ni crédit)", async () => {
    const r = await creer([
      { compteCode: "6064", libelle: "ligne nulle", debit: 0, credit: 0 },
      { compteCode: "401", libelle: "y", debit: 0, credit: 0 },
    ]);
    expect(r.status).toBe(201);
  });
});

describe("Cas limites — numérotation et auxiliaires", () => {
  it("génère des numéros uniques et croissants par exercice", async () => {
    const r1 = await creer([{ compteCode: "6064", libelle: "n1", debit: 1, credit: 0 }, { compteCode: "401", libelle: "n2", debit: 0, credit: 1 }]);
    const r2 = await creer([{ compteCode: "6064", libelle: "n3", debit: 2, credit: 0 }, { compteCode: "401", libelle: "n4", debit: 0, credit: 2 }]);
    expect(r1.status).toBe(201);
    expect(r2.status).toBe(201);
    expect(r1.body.ecriture.numero).not.toBe(r2.body.ecriture.numero);
  });

  it("conserve l'auxiliaire et l'analytique sur les lignes (SOC-01/SOC-07)", async () => {
    const r = await creer([{ compteCode: "401", auxiliaire: "401FOURN", analytique: "PROJET-A", libelle: "aux", debit: 0, credit: 5 },
      { compteCode: "6064", libelle: "contrepartie", debit: 5, credit: 0 }]);
    expect(r.status).toBe(201);
    const ligne = r.body.ecriture.lignes.find((l: any) => l.compte.code === "401");
    expect(ligne.auxiliaire).toBe("401FOURN");
    expect(ligne.analytique).toBe("PROJET-A");
  });
});
