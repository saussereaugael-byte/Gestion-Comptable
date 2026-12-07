import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { parserTableauAmortissement, normaliserTiers } from "../src/services/affectation.service";

const prisma = new PrismaClient();

// AFF-09/10/12 + UC-RAP-01/02 : sélection « même fournisseur, créancier ou client »,
// « Suggérer l'affectation » depuis un document déposé, ventilation propre par échéance.

let token = "";
let tokenAutre = "";
let exerciceId = 0;
let premierFluxId = 0;
let ids12: number[] = [];
let pieceId = 0;
let autreSocieteId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HA = () => ({ Authorization: `Bearer ${tokenAutre}` });

const MOIS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } })).id;

  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TRAP" } } });
  const lignes = MOIS.map((m, i) => ({
    date: `05/${String(i + 1).padStart(2, "0")}/2026`,
    libelle: `PRLV SEPA CREDIT IMMOBILIER ${m.toUpperCase()} TRAP`,
    montant: -1000,
    reference: `TRAP${i + 1}`,
  }));
  lignes.push({ date: "05/01/2026", libelle: "PRLV SEPA FOURNISSEUR Z TRAP", montant: -30, reference: "TRAPZ" });
  const r = await request(app).post("/api/v1/flux/import").set(H()).send(lignes);
  expect(r.status).toBe(201);
  const flux = await prisma.fluxBancaire.findMany({ where: { reference: { startsWith: "TRAP" } } });
  ids12 = flux
    .filter((f) => f.reference !== "TRAPZ")
    .sort((a, b) => Number(a.reference!.slice(4)) - Number(b.reference!.slice(4)))
    .map((f) => f.id);
  premierFluxId = flux.find((f) => f.reference === "TRAP1")!.id;
  expect(ids12.length).toBe(12);

  const s = await prisma.societe.create({
    data: { denomination: "Société B UC-RAP", siren: "333333333", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  await prisma.utilisateur.create({
    data: { email: "ucrap-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", societeId: s.id },
  });
  tokenAutre = (await request(app).post("/api/v1/auth/login").send({ email: "ucrap-b@compta.local", password: "autre1234" })).body.token;
});

afterAll(async () => {
  await prisma.piece.deleteMany({ where: { flux: { reference: { startsWith: "TRAP" } } } }).catch(() => undefined);
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TRAP" } } });
  await prisma.utilisateur.deleteMany({ where: { email: "ucrap-b@compta.local" } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("AFF-09 — sélection du même fournisseur / créancier / client", () => {
  it("normalise un tiers depuis un libellé bancaire", () => {
    expect(normaliserTiers("PRLV SEPA CREDIT IMMOBILIER JANVIER TRAP")).toBe("CREDIT IMMOBILIER TRAP");
    expect(normaliserTiers("VIR INST RECU CLIENT DUPONT 123")).toBe("RECU CLIENT DUPONT");
  });

  it("retourne toutes les lignes du même tiers (12 prélèvements crédit), hors autre tiers", async () => {
    const r = await request(app).get(`/api/v1/flux/memes-tiers?fluxId=${premierFluxId}`).set(H());
    expect(r.status).toBe(200);
    const ids = r.body.flux.map((f: any) => f.id);
    expect(ids.length).toBe(12);
    for (const id of ids12) expect(ids).toContain(id);
    expect(r.body.flux.every((f: any) => f.tiers === "CREDIT IMMOBILIER TRAP")).toBe(true);
  });

  it("AFF-03 : aucune suggestion n'est générée automatiquement à l'import", async () => {
    const f = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: premierFluxId } });
    expect(f.suggestion).toBeNull();
  });

  it("refuse la sélection cross-sociétés (422)", async () => {
    const r = await request(app).get(`/api/v1/flux/memes-tiers?fluxId=${premierFluxId}`).set(HA());
    expect(r.status).toBe(422);
  });
});

describe("Parser de tableau d'amortissement (AFF-12)", () => {
  it("parse principal + intérêts par mois, et les formats CSV/keywords", () => {
    const texte = [
      "Tableau d'amortissement prêt",
      "Janvier 800,00 200,00",
      "Février 810,00 190,00",
      "01/03/2026;1000,00;820,00;180,00",
      "Avril principal 830,00 intérêts 170,00",
      "Mai 840,00",
    ].join("\n");
    const v = parserTableauAmortissement(texte);
    expect(v.length).toBe(5);
    expect(v[0]).toMatchObject({ principal: 800, interets: 200, montant: 1000 });
    expect(v[1]).toMatchObject({ principal: 810, interets: 190 });
    expect(v[2]).toMatchObject({ montant: 1000, principal: 820, interets: 180 });
    expect(v[3]).toMatchObject({ principal: 830, interets: 170 });
    expect(v[4]).toMatchObject({ montant: 840, principal: 0, interets: 0 });
  });
});

describe("UC-RAP-01 — ventilation propre par échéance depuis le document déposé", () => {
  it("dépose le tableau d'amortissement (12 échéances) en pièce du premier flux", async () => {
    const lignes = MOIS.map((m, i) => {
      const principal = 800 + i * 10; // 800 → 910
      const interets = 200 - i * 10; // 200 → 90
      return `${m} ${principal.toFixed(2).replace(".", ",")} ${(interets).toFixed(2).replace(".", ",")}`;
    });
    const contenu = Buffer.from("Tableau d'amortissement\n" + lignes.join("\n") + "\n", "utf8");
    const r = await request(app)
      .post(`/api/v1/pieces?nom=tableau_amortissement.txt&fluxId=${premierFluxId}`)
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(r.status).toBe(201);
    pieceId = r.body.piece.id;
  });

  it("« Suggérer l'affectation » propose une ventilation DISTINCTE par ligne (12 mois = 12 paires 164/6611)", async () => {
    const r = await request(app)
      .post("/api/v1/flux/suggestion-document")
      .set(H())
      .send({ fluxIds: ids12, pieceIds: [pieceId] });
    expect(r.status).toBe(200);
    expect(r.body.suggestions.length).toBe(12);
    const s0 = r.body.suggestions[0];
    const s11 = r.body.suggestions[11];
    expect(s0.suggestion.source).toBe("IA_DOCUMENT");
    expect(s0.suggestion.ventilation).toMatchObject({ principal: 800, interets: 200 });
    expect(s11.suggestion.ventilation).toMatchObject({ principal: 910, interets: 90 });
    // lignes proposées : D 164 principal / D 6611 intérêts / C 512 banque
    const lignes0 = s0.suggestion.lignes;
    expect(lignes0[0]).toMatchObject({ compteCode: "164", debit: 800 });
    expect(lignes0[1]).toMatchObject({ compteCode: "6611", debit: 200 });
    expect(lignes0[2]).toMatchObject({ compteCode: "512", credit: 1000 });
    // la suggestion est enregistrée sur chaque flux, sans appliquer d'écriture (AFF-03)
    const f = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: ids12[0] } });
    expect(f.suggestion).toContain("IA_DOCUMENT");
    expect(f.statut).toBe("A_AFFECTER");
    expect(f.ecritureId).toBeNull();
  });

  it("validation groupée applique les 12 ventilations propres en un seul acte", async () => {
    const r = await request(app).post("/api/v1/flux/valider-selection").set(H()).send({ exerciceId, ids: ids12 });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(12);
    // la 1ère écriture (janvier) : 164=800 / 6611=200 ; la 12e (décembre) : 164=910 / 6611=90
    const e1 = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: ids12[0] }, include: { } });
    const ecriture1 = await prisma.ecriture.findUniqueOrThrow({ where: { id: e1.ecritureId! }, include: { lignes: { include: { compte: true } } } });
    const d164 = ecriture1.lignes.find((l) => l.compte.code === "164")!;
    const d6611 = ecriture1.lignes.find((l) => l.compte.code === "6611")!;
    expect(d164.debit).toBeCloseTo(800, 2);
    expect(d6611.debit).toBeCloseTo(200, 2);
    const e12 = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: ids12[11] } });
    const ecriture12 = await prisma.ecriture.findUniqueOrThrow({ where: { id: e12.ecritureId! }, include: { lignes: { include: { compte: true } } } });
    expect(ecriture12.lignes.find((l) => l.compte.code === "164")!.debit).toBeCloseTo(910, 2);
    expect(ecriture12.lignes.find((l) => l.compte.code === "6611")!.debit).toBeCloseTo(90, 2);
  });

  it("AFF-12 : ventilation modifiable mois par mois avant validation (lignesParFlux)", async () => {
    // deux nouveaux flux + un échéancier de 2 lignes
    await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "05/01/2027", libelle: "PRLV SEPA ASSURANCE TRAP2", montant: -50, reference: "TRAP13" },
      { date: "05/02/2027", libelle: "PRLV SEPA ASSURANCE TRAP2", montant: -60, reference: "TRAP14" },
    ]);
    const flux = await prisma.fluxBancaire.findMany({ where: { reference: { in: ["TRAP13", "TRAP14"] } } });
    const ids = flux.map((f) => f.id);
    const contenu = Buffer.from("Échéancier primes\nJanvier 50,00\nFévrier 60,00\n", "utf8");
    const p = await request(app)
      .post(`/api/v1/pieces?nom=echeancier.txt&fluxId=${ids[0]}`)
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(p.status).toBe(201);
    const sug = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({ fluxIds: ids, pieceIds: [p.body.piece.id] });
    expect(sug.status).toBe(200);
    expect(sug.body.suggestions[0].suggestion.lignes[0].compteCode).toBe("616"); // échéancier simple → charge
    // l'utilisateur modifie la ventilation du 1er flux avant validation
    const r = await request(app).post("/api/v1/flux/valider-selection").set(H()).send({
      exerciceId,
      ids,
      lignesParFlux: {
        [ids[0]]: [
          { compteCode: "6226", libelle: "modifié manuellement", debit: 50, credit: 0 },
          { compteCode: "512", libelle: "Banque", debit: 0, credit: 50 },
        ],
      },
    });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(2);
    const f0 = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: ids[0] } });
    const e0 = await prisma.ecriture.findUniqueOrThrow({ where: { id: f0.ecritureId! }, include: { lignes: { include: { compte: true } } } });
    expect(e0.lignes.find((l) => l.compte.code === "6226")).toBeTruthy();
    expect(e0.lignes.find((l) => l.compte.code === "6226")!.libelle).toBe("modifié manuellement");
  });

  it("422 si aucun document déposé, 400 si fluxIds vide", async () => {
    const r1 = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({ fluxIds: [999999] });
    expect([404, 422]).toContain(r1.status);
    const r2 = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({ fluxIds: [] });
    expect(r2.status).toBe(400);
  });
});
