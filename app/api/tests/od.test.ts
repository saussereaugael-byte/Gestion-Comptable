import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// OD-02 (modèles récurrents, modifiables avant validation), OD-03 (régularisation
// guidées), OD-05 (puce IA à la demande sur le formulaire OD).

let token = "";
let tokenValidateur = "";
let tokenAutre = "";
let exerciceId = 0;
let modeleId = 0;
let autreSocieteId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HV = () => ({ Authorization: `Bearer ${tokenValidateur}` });
const HA = () => ({ Authorization: `Bearer ${tokenAutre}` });

const LIGNES_MODELE = [
  { compteCode: "613", libelle: "Loyer", debit: 1000, credit: 0 },
  { compteCode: "512", libelle: "Banque", debit: 0, credit: 1000 },
];

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } })).id;
  const hashV = await argon2.hash("valid1234");
  await prisma.utilisateur.upsert({
    where: { email: "validateur@compta.local" },
    update: { role: "VALIDATION" },
    create: { email: "validateur@compta.local", passwordHash: hashV, role: "VALIDATION", societeId: (await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } })).societeId },
  });
  tokenValidateur = (await request(app).post("/api/v1/auth/login").send({ email: "validateur@compta.local", password: "valid1234" })).body.token;

  const s = await prisma.societe.create({
    data: { denomination: "Société B OD", siren: "444444444", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  await prisma.utilisateur.create({
    data: { email: "od-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", societeId: s.id },
  });
  tokenAutre = (await request(app).post("/api/v1/auth/login").send({ email: "od-b@compta.local", password: "autre1234" })).body.token;

  await prisma.modeleOD.deleteMany({ where: { nom: { startsWith: "TESTOD" } } });
});

afterAll(async () => {
  await prisma.modeleOD.deleteMany({ where: { societeId: autreSocieteId } });
  await prisma.modeleOD.deleteMany({ where: { nom: { startsWith: "TESTOD" } } });
  await prisma.utilisateur.deleteMany({ where: { OR: [{ email: "od-b@compta.local" }, { email: "validateur@compta.local" }] } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("OD-02 — Modèles d'OD récurrentes", () => {
  it("crée un modèle (mensuel) avec lignes JSON", async () => {
    const r = await request(app).post("/api/v1/od-modeles").set(H()).send({
      nom: "TESTOD Loyer mensuel",
      frequence: "MENSUELLE",
      prochaineDate: "05/01/2026",
      lignes: LIGNES_MODELE,
    });
    expect(r.status).toBe(201);
    expect(r.body.modele.frequence).toBe("MENSUELLE");
    modeleId = r.body.modele.id;
  });

  it("refuse un modèle sans lignes ou avec fréquence inconnue (422)", async () => {
    const r1 = await request(app).post("/api/v1/od-modeles").set(H()).send({ nom: "TESTOD vide", prochaineDate: "05/01/2026", lignes: [] });
    expect(r1.status).toBe(422);
    const r2 = await request(app).post("/api/v1/od-modeles").set(H()).send({ nom: "TESTOD freq", prochaineDate: "05/01/2026", frequence: "HEBDOMADAIRE", lignes: LIGNES_MODELE });
    expect(r2.status).toBe(422);
  });

  it("génère une écriture BROUILLARD modifiable, et avance la prochaine date d'un mois", async () => {
    const r = await request(app).post(`/api/v1/od-modeles/${modeleId}/generer`).set(H()).send({ exerciceId });
    expect(r.status).toBe(201);
    expect(r.body.ecriture.statut).toBe("BROUILLARD"); // modifiable avant validation (OD-02)
    expect(r.body.ecriture.origine).toBe("OD");
    expect(r.body.ecriture.lignes).toHaveLength(2);
    expect(r.body.prochaineDate).toBe("05/02/2026");
    // le brouillard généré peut être validé par un autre utilisateur (SOC-06)
    const v = await request(app).post(`/api/v1/ecritures/${r.body.ecriture.id}/valider`).set(HV());
    expect(v.status).toBe(200);
    expect(v.body.ecriture.statut).toBe("VALIDEE");
  });

  it("exécute les modèles dus (prochaineDate <= aujourd'hui)", async () => {
    await prisma.modeleOD.update({ where: { id: modeleId }, data: { prochaineDate: "01/01/2020" } });
    const r = await request(app).post("/api/v1/od-modeles/executer").set(H()).send({ exerciceId });
    expect(r.status).toBe(200);
    expect(r.body.generees).toBeGreaterThanOrEqual(1);
  });

  it("refuse la génération cross-sociétés (403) et supprime le modèle (rôle requis)", async () => {
    const r = await request(app).post(`/api/v1/od-modeles/${modeleId}/generer`).set(HA()).send({ exerciceId });
    expect(r.status).toBe(403);
    const d = await request(app).delete(`/api/v1/od-modeles/${modeleId}`).set(H());
    expect(d.status).toBe(200);
    const g = await request(app).get("/api/v1/od-modeles").set(H());
    expect(g.body.modeles.find((m: any) => m.id === modeleId)).toBeUndefined();
  });
});

describe("OD-03 — OD de régularisation guidées", () => {
  it("liste les types de régularisation guidées", async () => {
    const r = await request(app).get("/api/v1/od/regularisations").set(H());
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.regularisations)).toEqual(expect.arrayContaining(["CCA", "PCA", "FNP", "FAE", "TVA"]));
  });

  it("crée une OD de régularisation CCA (486) en brouillard", async () => {
    const r = await request(app).post("/api/v1/od/regularisation").set(H()).send({
      exerciceId,
      type: "CCA",
      date: "31/12/2026",
      lignes: [
        { compteCode: "486", libelle: "Charge constatée d'avance", debit: 300, credit: 0 },
        { compteCode: "613", libelle: "Loyer payé d'avance", debit: 0, credit: 300 },
      ],
    });
    expect(r.status).toBe(201);
    expect(r.body.ecriture.statut).toBe("BROUILLARD");
    expect(r.body.ecriture.libelle).toContain("486");
  });

  it("refuse un type inconnu et un guidage sans lignes (422 avec comptes attendus)", async () => {
    const r1 = await request(app).post("/api/v1/od/regularisation").set(H()).send({ exerciceId, type: "XXX", lignes: LIGNES_MODELE });
    expect(r1.status).toBe(422);
    const r2 = await request(app).post("/api/v1/od/regularisation").set(H()).send({ exerciceId, type: "FNP" });
    expect(r2.status).toBe(422);
    expect(r2.body.message).toContain("4181");
  });

  it("refuse la régularisation sur l'exercice d'une autre société (403)", async () => {
    const r = await request(app).post("/api/v1/od/regularisation").set(HA()).send({ exerciceId, type: "CCA", lignes: LIGNES_MODELE });
    expect(r.status).toBe(403);
  });
});

describe("OD-05 — Puce IA à la demande sur le formulaire OD", () => {
  it("propose des lignes sur mot-clé (salaire → 6411/421), jamais automatiquement", async () => {
    const r = await request(app).post("/api/v1/od/suggestion").set(H()).send({ libelle: "Paie de janvier", montant: 3000 });
    expect(r.status).toBe(200);
    expect(r.body.suggestion.source).toBe("IA_MOCK");
    expect(r.body.suggestion.lignes[0].compteCode).toBe("6411");
    expect(r.body.suggestion.lignes[0].debit).toBeCloseTo(3000, 2);
    expect(r.body.suggestion.lignes[1].compteCode).toBe("421");
  });

  it("sans mot-clé reconnu, renvoie un compte d'attente (pré-remplissage non bloquant)", async () => {
    const r = await request(app).post("/api/v1/od/suggestion").set(H()).send({ libelle: "Opération diverse inconnue", montant: 50 });
    expect(r.body.suggestion.source).toBe("ATTENTE");
    expect(r.body.suggestion.lignes[0].compteCode).toBe("471");
  });

  it("exige un libellé (400)", async () => {
    const r = await request(app).post("/api/v1/od/suggestion").set(H()).send({});
    expect(r.status).toBe(400);
  });
});
