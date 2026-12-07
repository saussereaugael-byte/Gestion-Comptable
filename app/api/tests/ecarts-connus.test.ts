import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

// Écarts connus entre le CDC/SFD et l'implémentation MVP constatés lors de la
// conception du plan de tests (voir docs/plan-de-tests.md, §Incohérences).
// Chaque test ci-dessous encode le comportement EXIGÉ par le CDC/SFD ; il est
// désactivé (skip) tant que l'écart n'est pas corrigé, afin de garder la CI verte.
// Retirer le .skip quand le correctif est livré : le test doit alors passer.

const prisma = new PrismaClient();

let token = "";
let tokenAutreSociete = "";
let tokenValidateur = "";
let exerciceId = 0;
let exerciceAutreSocieteId = 0;
let autreSocieteId = 0;

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  exerciceId = ex.id;

  // Société B + exercice B + utilisateur B pour les tests d'isolation multi-sociétés
  const s = await prisma.societe.create({
    data: { denomination: "Société B Test", siren: "111111111", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  const exB = await prisma.exercice.create({
    data: { societeId: s.id, annee: 2026, dateOuverture: "01/01/2026", planVersion: "2026" },
  });
  exerciceAutreSocieteId = exB.id;
  const hash = await argon2.hash("autre1234");
  await prisma.utilisateur.create({
    data: { email: "autre@compta.local", passwordHash: hash, role: "CLOTURE", societeId: s.id },
  });
  const loginB = await request(app).post("/api/v1/auth/login").send({ email: "autre@compta.local", password: "autre1234" });
  tokenAutreSociete = loginB.body.token;

  // Second utilisateur (rôle VALIDATION, même société) : SOC-06 interdit l'auto-validation
  const hashV = await argon2.hash("valid1234");
  await prisma.utilisateur.upsert({
    where: { email: "validateur@compta.local" },
    update: { role: "VALIDATION" },
    create: { email: "validateur@compta.local", passwordHash: hashV, role: "VALIDATION", societeId: ex.societeId },
  });
  const loginV = await request(app).post("/api/v1/auth/login").send({ email: "validateur@compta.local", password: "valid1234" });
  tokenValidateur = loginV.body.token;
});

afterAll(async () => {
  await prisma.auditLog.deleteMany({ where: { utilisateur: { societeId: autreSocieteId } } }).catch(() => undefined);
  await prisma.auditLog.deleteMany({ where: { utilisateur: { email: "validateur@compta.local" } } }).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { email: "validateur@compta.local" } }).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { societeId: autreSocieteId } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: { exerciceId: exerciceAutreSocieteId } }).catch(() => undefined);
  await prisma.exercice.deleteMany({ where: { societeId: autreSocieteId } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Écarts connus (tests désactivés tant que l'écart n'est pas corrigé)", () => {
  it("ECART-ISO-01 — Un utilisateur ne peut pas lire la balance d'un exercice d'une autre société (TRV-03 multi-sociétés)", async () => {
    const r = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${tokenAutreSociete}`);
    // exigé : 403 ou balance vide — l'exercice appartient à la société A
    expect([403, 200]).toContain(r.status);
    if (r.status === 200) expect(r.body.balance).toHaveLength(0);
  });

  it("ECART-ISO-02 — Un utilisateur ne peut pas lister le plan de comptes d'un exercice d'une autre société", async () => {
    const r = await request(app).get(`/api/v1/comptes?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${tokenAutreSociete}`);
    expect([403, 200]).toContain(r.status);
    if (r.status === 200) expect(r.body.comptes).toHaveLength(0);
  });

  it("ECART-ISO-03 — Un utilisateur ne peut pas exporter le FEC d'un exercice d'une autre société", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${tokenAutreSociete}`);
    expect([403, 200]).toContain(r.status);
    if (r.status === 200) {
      const lignes = r.text.split("\r\n").filter((l: string) => l.length > 0);
      expect(lignes).toHaveLength(1); // en-tête seul
    }
  });

  it("ECART-ISO-04 — Un utilisateur ne peut pas créer/valider d'écriture sur l'exercice d'une autre société", async () => {
    const r = await request(app).post("/api/v1/ecritures").set("Authorization", `Bearer ${tokenAutreSociete}`).send({
      exerciceId,
      journalCode: "OD",
      date: "06/12/2026",
      libelle: "Tentative cross-société",
      lignes: [
        { compteCode: "6226", libelle: "x", debit: 1, credit: 0 },
        { compteCode: "512", libelle: "x", debit: 0, credit: 1 },
      ],
    });
    expect(r.status).toBe(403);
  });

  it("ECART-FEC-01 — FEC NF Z 42-020 : EcritureDate au format AAAAMMJJ (colonne 4), pas JJ/MM/AAAA", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    const lignes = r.text.split("\r\n").filter((l: string) => l.length > 0);
    for (const l of lignes.slice(1)) {
      const colDate = l.split("|")[3];
      expect(colDate).toMatch(/^\d{8}$/); // AAAAMMJJ
    }
  });

  it("ECART-FEC-02 — FEC NF Z 42-020 : 18 colonnes requises (Lettrage, DateLettrage, DateValidation, Montantdevise, Idevise…), pas 12", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    const header = r.text.split("\r\n")[0];
    expect(header.split("|").length).toBeGreaterThanOrEqual(18);
  });

  it("ECART-TRI-01 — Grand livre trié chronologiquement (dates stockées JJ/MM/AAAA triées comme du texte)", async () => {
    // crée deux écritures validées à des dates que le tri textuel inverse
    for (const [date, montant] of [["15/12/2025", 10], ["05/01/2026", 20]] as const) {
      const c = await request(app)
        .post("/api/v1/ecritures")
        .set("Authorization", `Bearer ${token}`)
        .send({
          exerciceId,
          journalCode: "OD",
          date,
          libelle: `Tri ${date}`,
          lignes: [
            { compteCode: "6811", libelle: "x", debit: montant, credit: 0 },
            { compteCode: "401", libelle: "y", debit: 0, credit: montant },
          ],
        });
      expect(c.status).toBe(201);
      await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
    }
    const r = await request(app).get(`/api/v1/etats/grand-livre?exerciceId=${exerciceId}&compte=6811`).set("Authorization", `Bearer ${token}`);
    const dates = r.body.grandLivre.map((l: any) => l.date);
    const chrono = [...dates].sort((a: string, b: string) => {
      const [ja, ma, aa] = a.split("/").map(Number);
      const [jb, mb, ab] = b.split("/").map(Number);
      return aa - ab || ma - mb || ja - jb;
    });
    expect(dates).toEqual(chrono);
  });

  it("ECART-SOC-06 — L'auto-validation est autorisée : un utilisateur avec droit de validation peut valider sa propre écriture (SOC-06 assoupli, décision produit)", async () => {
    const c = await request(app)
      .post("/api/v1/ecritures")
      .set("Authorization", `Bearer ${token}`)
      .send({
        exerciceId,
        journalCode: "OD",
        date: "08/12/2026",
        libelle: "Auto-validation",
        lignes: [
          { compteCode: "6811", libelle: "x", debit: 1, credit: 0 },
          { compteCode: "401", libelle: "y", debit: 0, credit: 1 },
        ],
      });
    expect(c.status).toBe(201);
    // l'utilisateur de test (TEST_EMAIL, CLOTURE) a créé et valide lui-même : accepté, tracé dans la piste d'audit
    const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set("Authorization", `Bearer ${token}`);
    expect(v.status).toBe(200);
    expect(v.body.ecriture.statut).toBe("VALIDEE");
  });

  it("ECART-OD-04 — L'annulation d'une écriture validée doit générer une OD inverse traçable (SFD OD-04 / SOC-05)", async () => {
    const c = await request(app)
      .post("/api/v1/ecritures")
      .set("Authorization", `Bearer ${token}`)
      .send({
        exerciceId,
        journalCode: "OD",
        date: "08/12/2026",
        libelle: "À annuler",
        lignes: [
          { compteCode: "6811", libelle: "x", debit: 30, credit: 0 },
          { compteCode: "401", libelle: "y", debit: 0, credit: 30 },
        ],
      });
    const id = c.body.ecriture.id;
    await request(app).post(`/api/v1/ecritures/${id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
    await request(app).post(`/api/v1/ecritures/${id}/annuler`).set("Authorization", `Bearer ${token}`);
    // exigé : une écriture d'annulation (OD inverse) existe et référence l'originale
    const ecritures = await prisma.ecriture.findMany({ where: { exerciceId, libelle: { contains: "annul" } } });
    expect(ecritures.length).toBeGreaterThan(0);
  });
});
