import { describe, it, expect, beforeAll, afterAll } from "vitest";

import request from "supertest";

import app from "../src/server";

import { PrismaClient } from "@prisma/client";

import { creerSocleSociete } from "../prisma/seed/socle";

import argon2 from "argon2";

const prisma = new PrismaClient();

// CFG-07/08/09 (PUT /api/v1/societe) et filtre ?annee= du grand-livre (tableau de bord).
// Société de test DÉDIÉE (siren 000000002) : aucune pollution du socle partagé par les autres suites.

let token = "";
let tokenSaisie = "";
let exerciceId = 0;
let societeId = 0;

async function creerEtValider(date: string, libelle: string): Promise<void> {
  const c = await request(app)
    .post("/api/v1/ecritures")
    .set("Authorization", `Bearer ${token}`)
    .send({
      exerciceId,
      journalCode: "BQ",
      date,
      libelle,
      lignes: [
        { compteCode: "512", libelle, debit: 100, credit: 0 },
        { compteCode: "707", libelle, debit: 0, credit: 100 },
      ],
    });
  expect(c.status).toBe(201);
  const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set("Authorization", `Bearer ${token}`);
  expect(v.status).toBe(200);
}

beforeAll(async () => {
  const societe = await prisma.societe.create({
    data: {
      denomination: "Societe Test Parametres",
      siren: "000000002",
      formeJuridique: "SCI",
      typeSociete: "SCI",
      regimeFiscal: "IS",
      regimeTva: "REEL_NORMAL",
      dateOuvertureExercice: "01/01/2026",
    },
  });
  societeId = societe.id;
  const socle = await creerSocleSociete(prisma, societeId, 2026);
  exerciceId = socle.exerciceId;

  const hashC = await argon2.hash("cloture1234");
  await prisma.utilisateur.upsert({
    where: { email: "cloture-societe@compta.local" },
    update: { passwordHash: hashC, role: "CLOTURE", societeId, totpSecret: null },
    create: { email: "cloture-societe@compta.local", passwordHash: hashC, role: "CLOTURE", societeId },
  });
  const lc = await request(app).post("/api/v1/auth/login").send({ email: "cloture-societe@compta.local", password: "cloture1234" });
  token = lc.body.token;

  const hashS = await argon2.hash("saisie1234");
  await prisma.utilisateur.upsert({
    where: { email: "saisie-societe@compta.local" },
    update: { passwordHash: hashS, role: "SAISIE", societeId, totpSecret: null },
    create: { email: "saisie-societe@compta.local", passwordHash: hashS, role: "SAISIE", societeId },
  });
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-societe@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;

  // Deux écritures validées sur des années différentes (2025 passée, 2026 exercice en cours)
  await creerEtValider("15/03/2025", "ENCAISSEMENT 2025");
  await creerEtValider("15/03/2026", "ENCAISSEMENT 2026");
});

afterAll(async () => {
  // ordre des clés étrangères : audit → lignes → écritures → comptes → exercice → journaux → utilisateurs → société
  const users = await prisma.utilisateur.findMany({ where: { societeId }, select: { id: true } });
  const userIds = users.map((u) => u.id);
  await prisma.auditLog.deleteMany({ where: { OR: [{ utilisateurId: { in: userIds } }, { entite: { startsWith: `societe:${societeId}` } }] } });
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: { exerciceId } } });
  await prisma.ecriture.deleteMany({ where: { exerciceId } });
  await prisma.compte.deleteMany({ where: { exerciceId } });
  await prisma.exercice.deleteMany({ where: { societeId } });
  await prisma.journal.deleteMany({ where: { societeId } });
  await prisma.utilisateur.deleteMany({ where: { societeId } });
  await prisma.societe.delete({ where: { id: societeId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("CFG-07/08 — PUT /api/v1/societe", () => {
  it("met à jour les paramètres société et trace la modification dans l'audit", async () => {
    const r = await request(app)
      .put("/api/v1/societe")
      .set("Authorization", `Bearer ${token}`)
      .send({ denomination: "Société Test Modifiée", typeSociete: "NUMERIQUE", regimeFiscal: "IR", seuilImmobilisation: 600 });
    expect(r.status).toBe(200);
    expect(r.body.societe.denomination).toBe("Société Test Modifiée");
    expect(r.body.societe.typeSociete).toBe("NUMERIQUE");
    expect(r.body.societe.regimeFiscal).toBe("IR");
    expect(r.body.societe.seuilImmobilisation).toBe(600);

    const log = await prisma.auditLog.findFirst({
      where: { action: "MODIFICATION_SOCIETE", entite: { startsWith: `societe:${societeId}` } },
      orderBy: { id: "desc" },
    });
    expect(log).toBeTruthy();
  });

  it("rejette un typeSociete invalide (422)", async () => {
    const r = await request(app)
      .put("/api/v1/societe")
      .set("Authorization", `Bearer ${token}`)
      .send({ typeSociete: "SARL" });
    expect(r.status).toBe(422);
  });

  it("rejette un SIREN invalide (422)", async () => {
    const r = await request(app)
      .put("/api/v1/societe")
      .set("Authorization", `Bearer ${token}`)
      .send({ siren: "12345" });
    expect(r.status).toBe(422);
  });

  it("est interdit au rôle SAISIE (403)", async () => {
    const r = await request(app)
      .put("/api/v1/societe")
      .set("Authorization", `Bearer ${tokenSaisie}`)
      .send({ denomination: "Ne doit pas passer" });
    expect(r.status).toBe(403);
  });
});

describe("Grand-livre — filtre ?annee= (tableau de bord, années passées)", () => {
  it("sans annee, retourne les lignes validées de toutes les années de l'exercice", async () => {
    const r = await request(app).get(`/api/v1/etats/grand-livre?exerciceId=${exerciceId}&compte=512`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    const dates = r.body.grandLivre.map((l: any) => l.date);
    expect(dates).toContain("15/03/2025");
    expect(dates).toContain("15/03/2026");
  });

  it("avec annee=2025, ne retourne que les écritures de 2025", async () => {
    const r = await request(app).get(`/api/v1/etats/grand-livre?exerciceId=${exerciceId}&compte=512&annee=2025`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.body.grandLivre.length).toBeGreaterThan(0);
    for (const l of r.body.grandLivre) expect(l.date.endsWith("/2025")).toBe(true);
  });

  it("avec annee=2024 (sans écriture), retourne une liste vide", async () => {
    const r = await request(app).get(`/api/v1/etats/grand-livre?exerciceId=${exerciceId}&compte=512&annee=2024`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.body.grandLivre).toEqual([]);
  });
});
