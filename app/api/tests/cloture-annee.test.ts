import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// HIS-10 — clôture manuelle (rattrapage) d'une année passée : filtre année + bouton « Clôturer l'année … ».
// Aucun nouvel exercice, aucun verrouillage ; IS + soldation 6/7 → 120 (31/12/N) + RAN classes 1-5 → 119 (01/01/N+1).

let token = "";
let tokenSaisie = "";
let exerciceId = 0;
let socleId = 0;
let ecriture2022Id = 0;
let idsCreees: number[] = [];

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  socleId = socle.societeId;
  token = await loginTest(); // CLOTURE
  await prisma.utilisateur.upsert({
    where: { email: "clo-annee-saisie@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId: socleId },
    create: { email: "clo-annee-saisie@compta.local", passwordHash: await argon2.hash("saisie1234"), role: "SAISIE", statut: "ACTIF", societeId: socleId },
  });
  tokenSaisie = (await request(app).post("/api/v1/auth/login").send({ email: "clo-annee-saisie@compta.local", password: "saisie1234" })).body.token;
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socleId } });
  exerciceId = ex.id;
  // écriture validée datée de 2022 : vente 100 € (411 D / 707 C) + actif 261
  const c = await request(app).post("/api/v1/ecritures").set(H()).send({
    exerciceId,
    journalCode: "OD",
    date: "15/03/2022",
    libelle: "Vente 2022 + achat titres",
    lignes: [
      { compteCode: "411", libelle: "client", debit: 100, credit: 0 },
      { compteCode: "707", libelle: "vente 2022", debit: 0, credit: 100 },
    ],
  });
  expect(c.status).toBe(201);
  const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set(H());
  expect(v.status).toBe(200);
  ecriture2022Id = c.body.ecriture.id;
});

afterAll(async () => {
  // nettoyage : écritures de clôture de l'année 2022 créées par les tests + écriture 2022 initiale
  const aSupprimer = await prisma.ecriture.findMany({
    where: { exerciceId, OR: [{ id: ecriture2022Id }, { libelle: { contains: "année 2022" } }, { libelle: { contains: "2022 → 2023" } }] },
    select: { id: true },
  });
  for (const e of aSupprimer) {
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: e.id } });
    await prisma.ecriture.delete({ where: { id: e.id } }).catch(() => undefined);
  }
  await prisma.utilisateur.deleteMany({ where: { email: "clo-annee-saisie@compta.local" } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("HIS-10 — clôture manuelle d'une année (rattrapage)", () => {
  it("clôture l'année 2022 : IS + soldation 6/7→120 au 31/12/2022 + RAN vers 2023 au 01/01/2023, sans nouvel exercice ni verrouillage", async () => {
    const nbExercicesAvant = await prisma.exercice.count({ where: { societeId: socleId } });
    // montant du 411 au bilan cumulé AVANT clôture (autres suites de test peuvent avoir ajouté des écritures)
    const { bilan } = await import("../src/services/cloture.service");
    const avant411 = (await bilan(exerciceId)).actif.postes.find((p) => p.code === "411")?.montant ?? 0;
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer-annee`).set(H()).send({ annee: 2022 });
    expect(r.status).toBe(200);
    expect(r.body.annee).toBe(2022);
    expect(r.body.resultat).toBeCloseTo(85, 2); // 100 - 15 % d'IS (taux réduit PME, CA < 10 695 000 €)
    expect(r.body.impot).toBeCloseTo(15, 2);
    expect(r.body.exerciceVerrouille).toBe(false);
    expect(r.body.nouvelExercice).toBeNull();
    expect(r.body.ecritureSoldation).toMatch(/^OD-/);
    // RAN créé au 01/01/N+1 (solde d'ouverture de l'année suivante en vue filtrée)…
    expect(r.body.ecritureRAN).toMatch(/^OD-/);

    // aucun nouvel exercice, exercice 2026 non verrouillé
    expect(await prisma.exercice.count({ where: { societeId: socleId } })).toBe(nbExercicesAvant);
    const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } });
    expect(ex.verrouille).toBe(false);

    // écriture de soldation datée 31/12/2022 avec ligne 120 crédit 75
    const sold = await prisma.ecriture.findFirstOrThrow({ where: { exerciceId, libelle: { startsWith: "Clôture de l'année 2022" } } });
    expect(sold.date).toBe("31/12/2022");
    expect(sold.statut).toBe("VALIDEE");
    expect(sold.numero).toBe(r.body.ecritureSoldation);
    const l120 = await prisma.ligneEcriture.findFirstOrThrow({ where: { ecritureId: sold.id, compte: { code: "120" } } });
    expect(l120.credit).toBeCloseTo(85, 2);
    idsCreees.push(sold.id);

    // …mais le RAN de clôture manuelle est EXCLU du cumulé : l'actif n'est PAS doublé au bilan
    const bl = await bilan(exerciceId);
    const a411 = bl.actif.postes.find((p) => p.code === "411");
    expect(a411!.montant).toBeCloseTo(avant411, 2); // inchangé malgré le RAN (écriture 2022 + RAN exclus du cumulé)
    // en revanche le RAN existe bien et sert de solde d'ouverture en vue filtrée 2023
    const ran = await prisma.ecriture.findFirstOrThrow({ where: { exerciceId, libelle: { contains: "2022 → 2023" } } });
    expect(ran.date).toBe("01/01/2023");
    const l411 = await prisma.ligneEcriture.findFirstOrThrow({ where: { ecritureId: ran.id, compte: { code: "411" } } });
    expect(l411.debit).toBeCloseTo(100, 2);
    const { balance, grandLivre } = await import("../src/services/compta.service");
    const b2023 = await balance(exerciceId, 2023);
    const s411 = b2023.find((c) => c.code === "411");
    expect(s411!.debit).toBeGreaterThanOrEqual(100); // solde d'ouverture reporté visible en filtre 2023 (RAN 411 D 100 + éventuelles écritures de démo 2023 du socle)
    // v1.21 : en vue CUMULÉE (grand-livre sans filtre), le RAN est exclu — le solde n'est pas doublé au 01/01/2023
    const gl = await grandLivre(exerciceId);
    expect(gl.some((l) => String(l.date).endsWith("/01/2023") && String(l.numero) === ran.numero)).toBe(false);
    idsCreees.push(ran.id);

    // tracé en audit
    const trace = await prisma.auditLog.findFirst({ where: { action: "CLOTURE_ANNEE" }, orderBy: { id: "desc" } });
    expect(trace).toBeTruthy();
    expect(trace!.entite).toContain("annee:2022");
  });

  it("est idempotente : seconde clôture de 2022 → 409 DEJA_CLOTUREE", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer-annee`).set(H()).send({ annee: 2022 });
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("DEJA_CLOTUREE");
  });

  it("année sans écriture → 422", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer-annee`).set(H()).send({ annee: 2021 });
    expect(r.status).toBe(422);
  });

  it("année invalide → 400/422", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer-annee`).set(H()).send({ annee: "abc" });
    expect([400, 422]).toContain(r.status);
  });

  it("rôle SAISIE → 403", async () => {
    const r = await request(app)
      .post(`/api/v1/exercices/${exerciceId}/cloturer-annee`)
      .set("Authorization", `Bearer ${tokenSaisie}`)
      .send({ annee: 2023 });
    expect(r.status).toBe(403);
  });
});

describe("Barème IS PME — calculIS", () => {
  it("15 % jusqu'à 42 500 € de bénéfice si CA HT < 10 695 000 €, 25 % au-delà", async () => {
    const { calculIS } = await import("../src/services/cloture.service");
    expect(calculIS(700, 1200)).toBeCloseTo(105, 2); // 700 × 15 %
    expect(calculIS(30000, 1000000)).toBeCloseTo(4500, 2); // 30 000 × 15 %
    expect(calculIS(100000, 5000000)).toBeCloseTo(20750, 2); // 42 500 × 15 % + 57 500 × 25 %
    expect(calculIS(100000, 20000000)).toBeCloseTo(25000, 2); // CA ≥ seuil → 25 % à plat
    expect(calculIS(0, 1200)).toBe(0); // pas de bénéfice → pas d'IS
    expect(calculIS(-500, 1200)).toBe(0); // perte → 0
  });
});
