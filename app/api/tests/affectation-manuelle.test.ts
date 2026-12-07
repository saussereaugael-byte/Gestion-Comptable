import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { TAILLE_MAX_PIECE } from "../src/services/pieces.service";

const prisma = new PrismaClient();
let token = "";
let exerciceId = 0;
let societeId = 0;
let fluxId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });

async function nettoyer() {
  // pièces de test (par nom, avant de supprimer les flux qui les référencent)
  await prisma.piece.deleteMany({ where: { societeId, nom: { in: ["piece-700ko.json", "trop-grosse.bin"] } } }).catch(() => undefined);
  const fluxTM = await prisma.fluxBancaire.findMany({ where: { reference: { startsWith: "TM" } }, select: { id: true, ecritureId: true } });
  const ecritureIds = fluxTM.map((f) => f.ecritureId).filter((x): x is number => !!x);
  if (ecritureIds.length) {
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: { in: ecritureIds } } }).catch(() => undefined);
    await prisma.ecriture.deleteMany({ where: { id: { in: ecritureIds } } }).catch(() => undefined);
  }
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TM" } } });
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } })).id;
  await nettoyer();
  await request(app).post("/api/v1/flux/import").set(H()).send([
    { date: "06/12/2026", libelle: "PRLV QUELCONQUE TESTMANUEL", montant: -250, reference: "TM1" },
    { date: "07/12/2026", libelle: "PRLV AUTRE TESTMANUEL", montant: -80, reference: "TM2" },
    { date: "08/12/2026", libelle: "PRLV ENCORE TESTMANUEL", montant: -60, reference: "TM3" },
    { date: "27/04/2026", libelle: "SCPI DISTRIBUTION 2026 TRIM. 1 TESTMANUEL", montant: 1404, reference: "TM5" },
    { date: "27/01/2026", libelle: "SCPI DISTRIBUTION 2025 TRIM. 4 TESTMANUEL", montant: 552, reference: "TM6" },
  ]);
  fluxId = (await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TM1" } })).id;
});

afterAll(async () => {
  await nettoyer();
  await prisma.cleApi.deleteMany({ where: { societeId, service: "IA" } });
  await prisma.$disconnect();
});

describe("Dépôt de justificatifs — seuil relevé", () => {
  it("accepte une pièce de 700 Ko envoyée en application/json (régression : express.json ne cape plus les uploads)", async () => {
    const buf = Buffer.alloc(700 * 1024, 65);
    const r = await request(app)
      .post(`/api/v1/pieces?nom=piece-700ko.json&fluxId=${fluxId}`)
      .set(H())
      .set("Content-Type", "application/json")
      .send(buf);
    expect(r.status).toBe(201);
    expect(r.body.piece.empreinte).toMatch(/^[0-9a-f]{64}$/);
  });

  it(`refuse une pièce de plus de TAILLE_MAX_PIECE (${(TAILLE_MAX_PIECE / 1024 / 1024).toFixed(0)} Mo) avec 413 TROP_GROS`, async () => {
    const buf = Buffer.alloc(TAILLE_MAX_PIECE + 1, 66);
    const r = await request(app)
      .post(`/api/v1/pieces?nom=trop-grosse.bin&fluxId=${fluxId}`)
      .set(H())
      .set("Content-Type", "application/octet-stream")
      .send(buf);
    expect(r.status).toBe(413);
    expect(r.body.code).toBe("TROP_GROS");
    expect(r.body.maxOctets).toBe(TAILLE_MAX_PIECE);
  });
});

describe("Affectation manuelle — répartition choisie par l'utilisateur", () => {
  it("valider-selection applique les lignesParFlux saisies manuellement (source MANUEL, écriture équilibrée avec contrepartie 512)", async () => {
    const r = await request(app)
      .post("/api/v1/flux/valider-selection")
      .set(H())
      .send({
        exerciceId,
        ids: [fluxId],
        lignesParFlux: {
          [fluxId]: [
            { compteCode: "6064", libelle: "Fournitures", debit: 200, credit: 0 },
            { compteCode: "44566", libelle: "TVA", debit: 50, credit: 0 },
            { compteCode: "512", libelle: "Banque", debit: 0, credit: 250 },
          ],
        },
      });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(1);
    expect(r.body.details[0].source).toBe("MANUEL");
    const ecriture = await prisma.ecriture.findUniqueOrThrow({
      where: { id: r.body.details[0].ecritureId },
      include: { journal: true },
    });
    expect(ecriture.journal.code).toBe("BQ");
    const lignes = await prisma.ligneEcriture.findMany({ where: { ecritureId: ecriture.id }, include: { compte: true } });
    const codes = lignes.map((l) => l.compte.code).sort();
    expect(codes).toEqual(["44566", "512", "6064"]);
    const dr = lignes.reduce((s, l) => s + Number(l.debit), 0);
    const cr = lignes.reduce((s, l) => s + Number(l.credit), 0);
    expect(dr).toBeCloseTo(cr, 2);
    const flux = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: fluxId } });
    expect(flux.statut).toBe("AFFECTE");
  });

  it("valider-selection sans suggestion ni lignes manuelles retombe sur le déterministe (règles/mock), sans appel IA", async () => {
    const f2 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TM2" } });
    const r = await request(app).post("/api/v1/flux/valider-selection").set(H()).send({ exerciceId, ids: [f2.id] });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(1);
    expect(["REGLES_MOCK", "REGLE"]).toContain(r.body.details[0].source);
  });
});

describe("Préremplissage des produits — 7611 au crédit, PCA en janvier", () => {
  it("produit hors janvier : suggestion = 512 au débit / 7611 au crédit", async () => {
    const f5 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TM5" } });
    const r = await request(app).post(`/api/v1/flux/${f5.id}/suggestion`).set(H());
    expect(r.status).toBe(200);
    const lignes = r.body.suggestion.lignes;
    expect(lignes).toEqual([
      expect.objectContaining({ compteCode: "512", debit: 1404, credit: 0 }),
      expect.objectContaining({ compteCode: "7611", debit: 0, credit: 1404 }),
    ]);
  });

  it("produit de janvier = encaissement d'un PCA constaté en N-1 : 512 au débit / 487 au crédit", async () => {
    const f6 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TM6" } });
    const r = await request(app).post(`/api/v1/flux/${f6.id}/suggestion`).set(H());
    expect(r.status).toBe(200);
    const lignes = r.body.suggestion.lignes;
    expect(lignes).toEqual([
      expect.objectContaining({ compteCode: "512", debit: 552, credit: 0 }),
      expect.objectContaining({ compteCode: "487", debit: 0, credit: 552 }),
    ]);
    expect(r.body.suggestion.rule).toMatch(/PCA/i);
  });
});

describe("IA optionnelle — jamais sur le chemin critique de l'affectation", () => {
  it("avec une clé IA configurée mais en panne, valider-selection réussit quand même (repli déterministe)", async () => {
    // clé IA enregistrée mais baseUrl injoignable → tout appel IA échoue
    await request(app)
      .put("/api/v1/configuration/cles/IA")
      .set(H())
      .send({ valeur: JSON.stringify({ apiKey: "sk-test", baseUrl: "http://127.0.0.1:9", model: "m" }) });
    const f3 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TM3" } });
    const r = await request(app).post("/api/v1/flux/valider-selection").set(H()).send({ exerciceId, ids: [f3.id] });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(1);
  });

  it("le bouton IA (suggestion à la demande) repli sur le déterministe si l'API IA est KO, sans erreur 5xx", async () => {
    await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "09/12/2026", libelle: "ABONNEMENT LOGICIEL TESTIA", montant: -30, reference: "TM4" },
    ]);
    const f4 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TM4" } });
    const r = await request(app).post(`/api/v1/flux/${f4.id}/suggestion`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.ia).toBe("api"); // clé présente
    expect(r.body.suggestion.source).not.toBe("IA"); // appel KO → repli mock déterministe
    expect(r.body.suggestion.lignes[0].compteCode).toBe("6511");
  });
});
