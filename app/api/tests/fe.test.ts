import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// FE-01…06 (facturation électronique) + TRV-01 (facturation clients) + TVA-06 (propagation).

let token = "";
let tokenSaisie = "";
let societeId = 0;
let exerciceId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  exerciceId = ex.id;
  societeId = ex.societeId;
  const hash = await import("argon2").then((m) => m.default.hash("saisie1234"));
  await prisma.utilisateur.upsert({
    where: { email: "saisie-fe@compta.local" },
    update: { role: "SAISIE", societeId },
    create: { email: "saisie-fe@compta.local", passwordHash: hash, role: "SAISIE", societeId },
  });
  tokenSaisie = (await request(app).post("/api/v1/auth/login").send({ email: "saisie-fe@compta.local", password: "saisie1234" })).body.token;
  const factures = await prisma.facture.findMany({ where: { societeId }, select: { id: true } });
  if (factures.length) {
    await prisma.ligneFacture.deleteMany({ where: { factureId: { in: factures.map((x) => x.id) } } });
    await prisma.facture.deleteMany({ where: { id: { in: factures.map((x) => x.id) } } });
  }
  const fluxFe = await prisma.fluxBancaire.findMany({ where: { societeId, libelle: { startsWith: "FACTURE FOURNISSEUR" } }, select: { id: true } });
  if (fluxFe.length) {
    await prisma.piece.deleteMany({ where: { fluxId: { in: fluxFe.map((x) => x.id) } } });
    await prisma.fluxBancaire.deleteMany({ where: { id: { in: fluxFe.map((x) => x.id) } } });
  }
});

afterAll(async () => {
  await prisma.societe.update({ where: { id: societeId }, data: { regimeTva: "REEL_NORMAL", tvaDateEffet: null } }).catch(() => undefined);
  const factures2 = await prisma.facture.findMany({ where: { societeId }, select: { id: true } }).catch(() => []);
  if (factures2.length) {
    await prisma.ligneFacture.deleteMany({ where: { factureId: { in: factures2.map((x) => x.id) } } }).catch(() => undefined);
    await prisma.facture.deleteMany({ where: { id: { in: factures2.map((x) => x.id) } } }).catch(() => undefined);
  }
  const fluxFe2 = await prisma.fluxBancaire.findMany({ where: { societeId, libelle: { startsWith: "FACTURE FOURNISSEUR" } }, select: { id: true } }).catch(() => []);
  if (fluxFe2.length) {
    await prisma.piece.deleteMany({ where: { fluxId: { in: fluxFe2.map((x) => x.id) } } }).catch(() => undefined);
    await prisma.fluxBancaire.deleteMany({ where: { id: { in: fluxFe2.map((x) => x.id) } } }).catch(() => undefined);
  }
  await prisma.$disconnect();
});

const factureOk = {
  type: "FACTURE",
  clientNom: "Client Test SARL",
  clientSiren: "000000000", // SIREN fictif de test (données aliasées dans le dépôt)
  date: "10/01/2026",
  echeance: "09/02/2026",
  lignes: [{ libelle: "Prestation", quantite: 2, prixUnitaire: 500, tauxTva: 20 }],
};

describe("FE-05 — contrôles avant émission", () => {
  it("SIREN invalide → 422 ; sans lignes → 400 ; date invalide → 400 ; taux inconnu → 422", async () => {
    const r1 = await request(app).post("/api/v1/factures").set(H()).send({ ...factureOk, clientSiren: "12" });
    expect(r1.status).toBe(422);
    const r2 = await request(app).post("/api/v1/factures").set(H()).send({ ...factureOk, lignes: [] });
    expect(r2.status).toBe(400);
    const r3 = await request(app).post("/api/v1/factures").set(H()).send({ ...factureOk, date: "2026-01-10" });
    expect(r3.status).toBe(400);
    const r4 = await request(app).post("/api/v1/factures").set(H()).send({ ...factureOk, lignes: [{ libelle: "x", quantite: 1, prixUnitaire: 10, tauxTva: 7 }] });
    expect(r4.status).toBe(422);
  });
});

describe("FE-02/04 — cycle de vie et tableau de conformité", () => {
  it("création + totaux (HT 1000, TVA 200, TTC 1200), émission DEPOSEE, cycle LUE → ACCEPTEE", async () => {
    const c = await request(app).post("/api/v1/factures").set(H()).send(factureOk);
    expect(c.status).toBe(201);
    const f = c.body.facture;
    expect(f.totalHt).toBeCloseTo(1000, 5);
    expect(f.totalTva).toBeCloseTo(200, 5);
    expect(f.totalTtc).toBeCloseTo(1200, 5);
    expect(f.statut).toBe("BROUILLON");
    expect(f.mentionTva).toBeNull();

    const e = await request(app).post(`/api/v1/factures/${f.id}/emettre`).set(HS()); // SAISIE → 403
    expect(e.status).toBe(403);
    const e2 = await request(app).post(`/api/v1/factures/${f.id}/emettre`).set(H());
    expect(e2.status).toBe(200);
    expect(e2.body.facture.statut).toBe("DEPOSEE");

    const l = await request(app).post(`/api/v1/factures/${f.id}/cycle`).set(H()).send({ statut: "LUE" });
    expect(l.body.facture.statut).toBe("LUE");
    const a = await request(app).post(`/api/v1/factures/${f.id}/cycle`).set(H()).send({ statut: "ACCEPTEE" });
    expect(a.body.facture.statut).toBe("ACCEPTEE");

    const conf = await request(app).get("/api/v1/fe/conformite").set(H());
    expect(conf.body.total).toBeGreaterThanOrEqual(1);
    expect(conf.body.acceptees).toBeGreaterThanOrEqual(1);
  });

  it("rejet puis relance (FE-04)", async () => {
    const c = await request(app).post("/api/v1/factures").set(H()).send({ ...factureOk, clientNom: "Client Rejet" });
    const id = c.body.facture.id;
    await request(app).post(`/api/v1/factures/${id}/emettre`).set(H());
    await request(app).post(`/api/v1/factures/${id}/cycle`).set(H()).send({ statut: "REJETEE" });
    const rel = await request(app).post(`/api/v1/factures/${id}/relancer`).set(H());
    expect(rel.status).toBe(200);
    expect(rel.body.facture.statut).toBe("DEPOSEE");
    const conf = await request(app).get("/api/v1/fe/conformite").set(H());
    expect(conf.body.rejets).toBe(0); // relancée
  });

  it("comptabilisation : écriture VE 411/707/44571", async () => {
    const c = await request(app).post("/api/v1/factures").set(H()).send({ ...factureOk, clientNom: "Client Compta" });
    const id = c.body.facture.id;
    const r = await request(app).post(`/api/v1/factures/${id}/comptabiliser`).set(H());
    expect(r.status).toBe(201);
    const e = r.body.ecriture;
    const codes = e.lignes.map((l: any) => l.compte.code);
    expect(codes).toContain("411");
    expect(codes).toContain("707");
    expect(codes).toContain("44571");
    const double = await request(app).post(`/api/v1/factures/${id}/comptabiliser`).set(H());
    expect(double.status).toBe(422);
  });
});

describe("FE-03 — réception facture fournisseur → flux d'affectation", () => {
  it("crée un flux A_AFFECTER en débit", async () => {
    const r = await request(app).post("/api/v1/fe/reception").set(H()).send({
      libelle: "Fournisseur Test — facture 2026-001",
      montant: 250.5,
      reference: "FE-FR-001",
      fournisseur: "Fournisseur Test",
      date: "12/01/2026",
      pieceNom: "facture-2026-001.pdf",
    });
    expect(r.status).toBe(201);
    expect(r.body.flux.statut).toBe("A_AFFECTER");
    expect(r.body.flux.montant).toBeCloseTo(-250.5, 5);
    expect(r.body.flux.tiers).toBe("Fournisseur Test");
  });

  it("libelle manquant → 400", async () => {
    const r = await request(app).post("/api/v1/fe/reception").set(H()).send({ montant: 10 });
    expect(r.status).toBe(400);
  });
});

describe("TVA-02/06 — propagation du régime TVA sur les factures", () => {
  it("en franchise : taux forcé à 0, mention art. 293 B ; ligne à 20% → 422", async () => {
    await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "FRANCHISE", dateEffet: "01/01/2026" });
    const r = await request(app).post("/api/v1/factures").set(H()).send({ ...factureOk, lignes: [{ libelle: "x", quantite: 1, prixUnitaire: 100, tauxTva: 20 }] });
    expect(r.status).toBe(422);
    const r2 = await request(app).post("/api/v1/factures").set(H()).send({ ...factureOk, lignes: [{ libelle: "x", quantite: 1, prixUnitaire: 100, tauxTva: 0 }] });
    expect(r2.status).toBe(201);
    expect(r2.body.facture.totalTva).toBe(0);
    expect(r2.body.facture.mentionTva).toContain("293 B");
    await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "REEL_NORMAL", dateEffet: "01/01/2026" });
  });
});
