import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { compteDeResultat, sig, crComparatif } from "../src/services/cloture.service";

const prisma = new PrismaClient();

// HIS-12 — États d'un exercice/année clôturé(e) : snapshot `Exercice.etatCloture` figé à la clôture
// + exclusion systématique de l'écriture de soldation (horsCloture) pour le CR/SIG d'un exercice
// verrouillé. Le bilan, lui, conserve l'écriture de soldation (120 au passif).

let token = "";
let tokenB = "";
let societeAId = 0;
let exerciceAId = 0; // exercice 2027 clôturé en test
let exerciceASuivantId = 0;
let societeBId = 0;
let exerciceBId = 0; // exercice 2026 non verrouillé, clôture manuelle de l'année 2022

const H = () => ({ Authorization: `Bearer ${token}` });

async function creerSocieteTest(siren: string, annee: number) {
  const socle = await assurerSocleTest();
  const s = await prisma.societe.create({
    data: { denomination: `Société Test HIS-12 ${siren}`, siren, regimeFiscal: "IS", dateOuvertureExercice: `01/01/${annee}` },
  });
  const ex = await prisma.exercice.create({
    data: { societeId: s.id, annee, dateOuverture: `01/01/${annee}`, planVersion: "2026" },
  });
  const ex2026 = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  const comptes = await prisma.compte.findMany({ where: { exerciceId: ex2026.id } });
  await prisma.compte.createMany({
    data: comptes.map((c) => ({ exerciceId: ex.id, code: c.code, libelle: c.libelle, classe: c.classe, sensUsuel: c.sensUsuel })),
  });
  for (const code of ["BQ", "CA", "AC", "VE", "OD"]) {
    await prisma.journal.upsert({ where: { societeId_code: { societeId: s.id, code } }, update: {}, create: { societeId: s.id, code, libelle: code } });
  }
  return { societeId: s.id, exerciceId: ex.id };
}

async function creerEtValider(exerciceId: number, date: string, libelle: string, lignes: any[], tok = token) {
  const h = { Authorization: `Bearer ${tok}` };
  const c = await request(app).post("/api/v1/ecritures").set(h).send({ exerciceId, journalCode: "OD", date, libelle, lignes });
  expect(c.status).toBe(201);
  const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set(h);
  expect(v.status).toBe(200);
  return c.body.ecriture.id;
}

beforeAll(async () => {
  await assurerSocleTest();
  // nettoyage idempotent (si la suite a déjà tourné sur cette base)
  for (const lib of ["Vente 2027 HIS-12", "Vente 2022 HIS-12"]) {
    const ecr = await prisma.ecriture.findMany({ where: { libelle: lib }, select: { id: true } });
    for (const e of ecr) await prisma.ligneEcriture.deleteMany({ where: { ecritureId: e.id } });
    await prisma.ecriture.deleteMany({ where: { libelle: lib } }).catch(() => undefined);
  }
  // sociétés de test supprimées si une exécution précédente les a laissées
  for (const siren of ["555555557", "555555558"]) {
    const old = await prisma.societe.findFirst({ where: { siren } });
    if (old) {
      const exs = await prisma.exercice.findMany({ where: { societeId: old.id } });
      for (const ex of exs) {
        const ecr = await prisma.ecriture.findMany({ where: { exerciceId: ex.id } });
        for (const e of ecr) await prisma.ligneEcriture.deleteMany({ where: { ecritureId: e.id } });
        await prisma.ecriture.deleteMany({ where: { exerciceId: ex.id } });
        await prisma.compte.deleteMany({ where: { exerciceId: ex.id } });
      }
      await prisma.exercice.deleteMany({ where: { societeId: old.id } });
      await prisma.journal.deleteMany({ where: { societeId: old.id } });
      await prisma.societe.delete({ where: { id: old.id } }).catch(() => undefined);
    }
  }
  const a = await creerSocieteTest("555555557", 2027);
  societeAId = a.societeId;
  exerciceAId = a.exerciceId;
  const b = await creerSocieteTest("555555558", 2026);
  societeBId = b.societeId;
  exerciceBId = b.exerciceId;
  await prisma.utilisateur.upsert({
    where: { email: "his12@compta.local" },
    update: { role: "CLOTURE", statut: "ACTIF", societeId: societeAId, totpSecret: null },
    create: { email: "his12@compta.local", passwordHash: await argon2.hash("his12-1234"), role: "CLOTURE", statut: "ACTIF", societeId: societeAId },
  });
  token = (await request(app).post("/api/v1/auth/login").send({ email: "his12@compta.local", password: "his12-1234" })).body.token;
  await prisma.utilisateur.upsert({
    where: { email: "his12b@compta.local" },
    update: { role: "CLOTURE", statut: "ACTIF", societeId: societeBId, totpSecret: null },
    create: { email: "his12b@compta.local", passwordHash: await argon2.hash("his12b-1234"), role: "CLOTURE", statut: "ACTIF", societeId: societeBId },
  });
  tokenB = (await request(app).post("/api/v1/auth/login").send({ email: "his12b@compta.local", password: "his12b-1234" })).body.token;
  // société A : vente 700 € en 2027 (411 D / 707 C) — résultat 700, IS 105, net 595
  await creerEtValider(exerciceAId, "15/03/2027", "Vente 2027 HIS-12", [
    { compteCode: "411", libelle: "client", debit: 700, credit: 0 },
    { compteCode: "707", libelle: "vente", debit: 0, credit: 700 },
  ]);
  // société B : vente 100 € datée de 2022 (clôture manuelle d'année ensuite)
  await creerEtValider(exerciceBId, "15/03/2022", "Vente 2022 HIS-12", [
    { compteCode: "411", libelle: "client", debit: 100, credit: 0 },
    { compteCode: "707", libelle: "vente 2022", debit: 0, credit: 100 },
  ], tokenB);
});

afterAll(async () => {
  for (const societeId of [societeAId, societeBId]) {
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
  }
  await prisma.utilisateur.deleteMany({ where: { email: { in: ["his12@compta.local", "his12b@compta.local"] } } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("HIS-12 — clôture d'exercice : snapshot + CR valorisé après clôture", () => {
  it("clôture de l'exercice 2027 : verrouillage + snapshot etatCloture figé pour 2027", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceAId}/cloturer`).set(H()).send({ dateCloture: "31/12/2027" });
    expect(r.status).toBe(200);
    expect(r.body.exercice.verrouille).toBe(true);
    exerciceASuivantId = r.body.exerciceSuivant.id;

    const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceAId } });
    expect(ex.etatCloture).toBeTruthy();
    const snap = JSON.parse(ex.etatCloture!);
    expect(snap["2027"]).toBeTruthy();
    expect(snap["2027"].dateCloture).toBe("31/12/2027");
    // soldes 6/7 hors soldation : la vente 700 est dans le snapshot
    expect(snap["2027"].soldes67["707"].credit).toBeCloseTo(700, 2);
  });

  it("CR et SIG de l'exercice clôturé restent valorisés (soldation exclue, IS conservé)", async () => {
    const cr = await compteDeResultat(exerciceAId);
    expect(cr.resultat).toBeCloseTo(595, 2); // 700 - 105 d'IS, et non 0 malgré la soldation
    const l707 = cr.lignes.find((l) => l.code === "70");
    expect(l707!.montant).toBeCloseTo(700, 2);
    const s = await sig(exerciceAId);
    expect(s.find((x) => x.code === "RN")!.montant).toBeCloseTo(595, 2);
    // idem via l'API (page États)
    const api = await request(app).get(`/api/v1/etats/compte-de-resultat?exerciceId=${exerciceAId}`).set(H());
    expect(api.status).toBe(200);
    expect(api.body.compteDeResultat.resultat).toBeCloseTo(595, 2);
  });

  it("le bilan de l'exercice clôturé conserve la soldation : 120 au passif", async () => {
    const api = await request(app).get(`/api/v1/etats/bilan?exerciceId=${exerciceAId}`).set(H());
    expect(api.status).toBe(200);
    const p120 = api.body.bilan.passif.postes.find((p: any) => p.code === "120");
    expect(p120).toBeTruthy();
    expect(p120.montant).toBeCloseTo(595, 2); // soldation : résultat en 120
  });

  it("crComparatif de l'exercice N+1 : la colonne N-1 (2027 clôturé) est valorisée depuis le snapshot", async () => {
    const comp = await crComparatif(exerciceASuivantId);
    expect(comp.anneeN).toBe(2028);
    expect(comp.anneeN1).toBe(2027);
    const l707 = comp.lignes.find((l) => l.compte === "707");
    expect(l707).toBeTruthy();
    expect(l707!.n1).toBeCloseTo(700, 2); // et non 0
  });
});

describe("HIS-12 — clôture manuelle d'une année (HIS-10) : snapshot par année + horsCloture", () => {
  it("clôture de l'année 2022 : snapshot etatCloture['2022'] figé, CR de 2022 valorisé malgré la soldation d'année", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceBId}/cloturer-annee`).set("Authorization", `Bearer ${tokenB}`).send({ annee: 2022 });
    expect(r.status).toBe(200);
    expect(r.body.resultat).toBeCloseTo(85, 2); // 100 - 15 % IS

    const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceBId } });
    const snap = JSON.parse(ex.etatCloture ?? "{}");
    expect(snap["2022"]).toBeTruthy();
    expect(snap["2022"].soldes67["707"].credit).toBeCloseTo(100, 2);

    // CR filtré sur 2022 : la soldation « Clôture de l'année 2022 » est exclue → résultat 85
    const cr = await compteDeResultat(exerciceBId, 2022);
    expect(cr.resultat).toBeCloseTo(85, 2);
    // le bilan cumulé, lui, inclut la soldation (120 au passif)
    const { bilan } = await import("../src/services/cloture.service");
    const bl = await bilan(exerciceBId);
    const p120 = bl.passif.postes.find((p) => p.code === "120");
    expect(p120).toBeTruthy();
    expect(p120!.montant).toBeCloseTo(85, 2); // soldation seule — v1.21 : plus de RAN en clôture d'année
    const a411 = bl.actif.postes.find((p) => p.code === "411");
    expect(a411!.montant).toBeCloseTo(100, 2); // actif non doublé (pas de RAN au 01/01/2023)
  });
});
