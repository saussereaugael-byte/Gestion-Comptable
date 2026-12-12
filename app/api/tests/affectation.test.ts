import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();
let token = "";
let exerciceId = 0;
let fluxIds: number[] = [];

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } })).id;
  // nettoie les flux de test d'un run précédent, puis importe des flux propres à cette suite
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "T" } } });
  const r = await request(app).post("/api/v1/flux/import").set(H()).send([
    { date: "06/12/2026", libelle: "PRLV SEPA FOURNISSEUR ALPHA TESTAFF", montant: -100, reference: "T1" },
    { date: "06/12/2026", libelle: "ABONNEMENT LOGICIEL TESTAFF", montant: -12, reference: "T2" },
    { date: "06/12/2026", libelle: "FRAIS BANCAIRES TESTAFF", montant: -5, reference: "T3" },
    { date: "06/12/2026", libelle: "VIR INST RECU CLIENT TESTAFF", montant: 500, reference: "T4" },
  ]);
  expect(r.status).toBe(201);
  const flux = await prisma.fluxBancaire.findMany({ where: { reference: { startsWith: "T" } } });
  fluxIds = flux.map((f) => f.id);
  expect(fluxIds.length).toBe(4);
});

describe("Affectation bancaire (AFF)", () => {
  it("liste les flux à affecter", async () => {
    const r = await request(app).get("/api/v1/flux?statut=A_AFFECTER").set(H());
    expect(r.status).toBe(200);
    const ids = r.body.flux.map((f: any) => f.id);
    for (const id of fluxIds) expect(ids).toContain(id);
  });

  it("suggestion applique la règle enregistrée (FOURNISSEUR ALPHA → 6226)", async () => {
    const flux = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "T1" } });
    const r = await request(app).post(`/api/v1/flux/${flux.id}/suggestion`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.suggestion.source).toBe("REGLE");
    expect(r.body.suggestion.lignes[0].compteCode).toBe("6226");
    expect(r.body.suggestion.lignes[1].compteCode).toBe("512"); // contrepartie banque
  });

  it("suggestion mock IA sur mot-clé (ABONNEMENT → 6511)", async () => {
    const flux = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "T2" } });
    const r = await request(app).post(`/api/v1/flux/${flux.id}/suggestion`).set(H());
    expect(r.body.suggestion.lignes[0].compteCode).toBe("6511");
  });

  it("affecter un flux crée une écriture BQ équilibrée et marque le flux AFFECTE", async () => {
    const flux = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "T3" } });
    const sug = await request(app).post(`/api/v1/flux/${flux.id}/suggestion`).set(H());
    const r = await request(app)
      .post(`/api/v1/flux/${flux.id}/affecter`)
      .set(H())
      .send({ exerciceId, lignes: sug.body.suggestion.lignes });
    expect(r.status).toBe(200);
    expect(r.body.flux.statut).toBe("AFFECTE");
    expect(r.body.ecriture.journal.code).toBe("BQ");
    expect(r.body.ecriture.origine).toBe("BANQUE");
    const dr = r.body.ecriture.lignes.reduce((s: number, l: any) => s + l.debit, 0);
    const cr = r.body.ecriture.lignes.reduce((s: number, l: any) => s + l.credit, 0);
    expect(dr).toBeCloseTo(cr, 2);
  });

  it("validation groupée applique les suggestions à tous les flux sélectionnés", async () => {
    const restants = await prisma.fluxBancaire.findMany({ where: { id: { in: fluxIds }, statut: "A_AFFECTER" } });
    const ids = restants.map((f) => f.id);
    expect(ids.length).toBeGreaterThan(0);
    for (const id of ids) await request(app).post(`/api/v1/flux/${id}/suggestion`).set(H());
    const avant = await prisma.fluxBancaire.count({ where: { id: { in: ids }, statut: "A_AFFECTER" } });
    const r = await request(app).post("/api/v1/flux/valider-selection").set(H()).send({ exerciceId, ids });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(avant);
    const apres = await prisma.fluxBancaire.count({ where: { id: { in: ids }, statut: "A_AFFECTER" } });
    expect(apres).toBe(0);
  });

  it("liste les flux triés par date décroissante (plus récent en haut), tri chronologique réel sur JJ/MM/AAAA", async () => {
    const imp = await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "05/01/2025", libelle: "JANVIER 2025 TRI", montant: -1, reference: "T6" },
      { date: "31/12/2026", libelle: "31 DECEMBRE 2026 TRI", montant: -2, reference: "T7" },
      { date: "15/03/2025", libelle: "MARS 2025 TRI", montant: -3, reference: "T8" },
    ]);
    expect(imp.status).toBe(201);
    const r = await request(app).get("/api/v1/flux").set(H());
    expect(r.status).toBe(200);
    const refs = r.body.flux.map((f: any) => f.reference);
    const i6 = refs.indexOf("T6"), i7 = refs.indexOf("T7"), i8 = refs.indexOf("T8");
    // 31/12/2026 (T7) > 15/03/2025 (T8) > 05/01/2025 (T6) — un tri lexicographique mettrait "31/12/2026" avant "15/03/2025" mais "05/01/2025" après, etc.
    expect(i7).toBeLessThan(i8);
    expect(i8).toBeLessThan(i6);
  });

  it("renvoie anneesFlux (années des flux, y compris non affectés) et filtre par année", async () => {
    // flux en 2025, volontairement non affecté : aucune écriture comptable en 2025 n'en découle
    const imp = await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "15/03/2025", libelle: "FLUX 2025 NON AFFECTE TESTAFF", montant: -42, reference: "T5" },
    ]);
    expect(imp.status).toBe(201);

    const r = await request(app).get("/api/v1/flux").set(H());
    expect(r.status).toBe(200);
    expect(r.body.anneesFlux).toContain(2026);
    expect(r.body.anneesFlux).toContain(2025);

    const r2025 = await request(app).get("/api/v1/flux?annee=2025").set(H());
    expect(r2025.status).toBe(200);
    expect(r2025.body.flux.some((f: any) => f.reference === "T5")).toBe(true);
    expect(r2025.body.flux.every((f: any) => String(f.date).endsWith("/2025"))).toBe(true);
  });

  it("une règle s'enregistre et se supprime", async () => {
    const c = await request(app).post("/api/v1/regles").set(H()).send({
      nom: "Test règle", critere: "libelle_contient", valeur: "TESTXYZ", compteCode: "606",
    });
    expect(c.status).toBe(201);
    const d = await request(app).delete(`/api/v1/regles/${c.body.regle.id}`).set(H());
    expect(d.status).toBe(200);
    const again = await request(app).delete(`/api/v1/regles/${c.body.regle.id}`).set(H());
    expect(again.status).toBe(404); // regle deja supprimee / hors societe -> 404, pas de fuite cross-societe
  });
});
