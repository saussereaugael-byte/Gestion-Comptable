import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { creerSocleSociete } from "../prisma/seed/socle";

const prisma = new PrismaClient();

// Item 3 — écarts corrigés :
//  - DOC-06 : multi-versions du plan PCG selon la date d'ouverture (fallback sur la version dispo)
//  - DOC-07 : clé IA obligatoire (CFG-02) — mode bloquant si cleIaBloquante
//  - BAN-05 : OCR des images (mode dégradé tracé sans clé IA)

let token = "";
let socleId = 0;
let exerciceId = 0;
let societeCId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  socleId = socle.societeId;
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socleId } })).id;
}, 30000);

afterAll(async () => {
  // nettoyage société C (DOC-06)
  const exC = await prisma.exercice.findFirst({ where: { societeId: societeCId } });
  if (exC) {
    await prisma.compte.deleteMany({ where: { exerciceId: exC.id } }).catch(() => undefined);
    await prisma.exercice.deleteMany({ where: { societeId: societeCId } }).catch(() => undefined);
  }
  await prisma.journal.deleteMany({ where: { societeId: societeCId } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: societeCId } }).catch(() => undefined);
  await prisma.$disconnect();
}, 30000);

describe("DOC-06 — multi-versions du plan PCG selon la date d'ouverture", () => {
  it("creerSocleSociete pour une année sans CSV dédié (2024) : fallback sur la version disponible, planVersion tracé", { timeout: 30000 }, async () => {
    const s = await prisma.societe.create({
      data: { denomination: "Société C DOC06", siren: "999999999", dateOuvertureExercice: "01/01/2024" },
    });
    societeCId = s.id;
    const r = await creerSocleSociete(prisma, s.id, 2024); // ne doit plus échouer (ENOENT pcg-2024.csv)
    expect(r.comptes).toBeGreaterThan(0);
    const ex = await prisma.exercice.findUniqueOrThrow({ where: { societeId_annee: { societeId: s.id, annee: 2024 } } });
    expect(ex.planVersion).toBeTruthy(); // version résolue (fallback 2026 tant que pcg-2024.csv absent)
    const nbComptes = await prisma.compte.count({ where: { exerciceId: ex.id } });
    expect(nbComptes).toBe(r.comptes);
  });
});

describe("DOC-07 — clé IA obligatoire (CFG-02), mode bloquant", () => {
  it("cleIaBloquante=true + aucune clé IA → 422 CLE_IA_MANQUANTE sur la puce IA ; false → repli mock 200", async () => {
    // isolation : aucune clé IA sur la société de test (d'autres suites peuvent en avoir déposé une)
    const clesIA = await prisma.cleApi.findMany({ where: { societeId: socleId, service: "IA" } });
    await prisma.cleApi.deleteMany({ where: { societeId: socleId, service: "IA" } });
    await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "DOC07" } } });
    await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "12/12/2026", libelle: "PRLV DOC07", montant: -10, reference: "DOC07-1" },
    ]);
    const flux = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "DOC07-1" } });
    await prisma.societe.update({ where: { id: socleId }, data: { cleIaBloquante: true } });
    const bloque = await request(app).post(`/api/v1/flux/${flux.id}/suggestion`).set(H()).send({});
    expect(bloque.status).toBe(422);
    expect(bloque.body.code).toBe("CLE_IA_MANQUANTE");
    await prisma.societe.update({ where: { id: socleId }, data: { cleIaBloquante: false } });
    const ok = await request(app).post(`/api/v1/flux/${flux.id}/suggestion`).set(H()).send({});
    expect(ok.status).toBe(200);
    expect(ok.body.ia).toBe("mock");
    await prisma.fluxBancaire.deleteMany({ where: { reference: "DOC07-1" } });
    // restaure les clés IA supprimées pour les autres suites
    for (const c of clesIA) {
      await prisma.cleApi.create({ data: { societeId: c.societeId, service: c.service, valeurChiffree: c.valeurChiffree, dateExpiration: c.dateExpiration } }).catch(() => undefined);
    }
  });
});

describe("BAN-05 — OCR des images (mode dégradé tracé sans clé IA)", () => {
  it("dépôt d'une image sans clé IA → 201, texteExtrait null (mode dégradé), pièce rattachable", async () => {
    // PNG minimal (1x1)
    const png = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    );
    const r = await request(app)
      .post("/api/v1/pieces?nom=scan-facture-doc05.png&categorie=FACTURE")
      .set(H())
      .set("content-type", "image/png")
      .send(png);
    expect(r.status).toBe(201);
    const detail = await request(app).get(`/api/v1/pieces/${r.body.piece.id}`).set(H());
    expect(detail.body.piece.texteExtrait ?? null).toBeNull(); // pas de clé IA → dégradé
    await prisma.piece.deleteMany({ where: { id: r.body.piece.id } }).catch(() => undefined);
  });
});
