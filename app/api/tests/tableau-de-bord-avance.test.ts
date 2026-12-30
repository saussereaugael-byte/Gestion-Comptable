import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { loginTest } from "./helpers";
import { creerSocleSociete } from "../prisma/seed/socle";

const prisma = new PrismaClient();

// Item 5 — TRV-05 avancé : aging créances (411) / dettes (401) par ancienneté,
// alertes et compteurs de justification (JUS-32) sur le tableau de bord.
// Société dédiée (siren fictif 123123123) pour isoler les données d'aging.

let token = "";
let exerciceId = 0;
let societeCId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });

function ecriture(journalCode: string, date: string, lignes: any[], libelle: string) {
  return request(app).post("/api/v1/ecritures").set(H()).send({ exerciceId, journalCode, date, libelle, origine: "MANUELLE", lignes });
}

beforeAll(async () => {
  await loginTest(); // socle partagé (charge aussi la société de test 000000001)
  let s = await prisma.societe.findFirst({ where: { siren: "123123123" } });
  if (!s) {
    s = await prisma.societe.create({
      data: { denomination: "Société C TDB", siren: "123123123", dateOuvertureExercice: "01/01/2026" },
    });
  }
  societeCId = s.id;
  const exExist = await prisma.exercice.findFirst({ where: { societeId: societeCId, annee: 2026 } });
  if (!exExist) await creerSocleSociete(prisma, societeCId, 2026);
  await prisma.utilisateur.upsert({
    where: { email: "tdb-c@compta.local" },
    update: { passwordHash: await argon2.hash("tdb12345678"), role: "CLOTURE", statut: "ACTIF", societeId: societeCId },
    create: { email: "tdb-c@compta.local", passwordHash: await argon2.hash("tdb12345678"), role: "CLOTURE", statut: "ACTIF", societeId: societeCId },
  });
  token = (await request(app).post("/api/v1/auth/login").send({ email: "tdb-c@compta.local", password: "tdb12345678" })).body.token;
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: societeCId } })).id;
}, 30000);

afterAll(async () => {
  const exC = await prisma.exercice.findFirst({ where: { societeId: societeCId } });
  if (exC) {
    await prisma.ligneEcriture.deleteMany({ where: { ecriture: { exerciceId: exC.id } } }).catch(() => undefined);
    await prisma.ecriture.deleteMany({ where: { exerciceId: exC.id } }).catch(() => undefined);
    await prisma.compte.deleteMany({ where: { exerciceId: exC.id } }).catch(() => undefined);
    await prisma.exercice.deleteMany({ where: { societeId: societeCId } }).catch(() => undefined);
  }
  await prisma.journal.deleteMany({ where: { societeId: societeCId } }).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { email: "tdb-c@compta.local" } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: societeCId } }).catch(() => undefined);
  await prisma.$disconnect();
}, 30000);

describe("TRV-05 avancé — aging et alertes du tableau de bord", () => {
  it("GET /tableaux-de-bord/aging : buckets d'ancienneté créances 411 et dettes 401 (lignes non lettrées)", async () => {
    // créance ancienne (> 90 j) et créance récente (0-30 j), dette échue > 90 j
    await ecriture("VE", "15/01/2026", [
      { compteCode: "4111", auxiliaire: "411CLI1", libelle: "Vente ancienne", debit: 1000, credit: 0 },
      { compteCode: "707", libelle: "Vente", debit: 0, credit: 1000 },
    ], "TDB creance ancienne");
    await ecriture("VE", "05/12/2026", [
      { compteCode: "4111", auxiliaire: "411CLI2", libelle: "Vente récente", debit: 200, credit: 0 },
      { compteCode: "707", libelle: "Vente", debit: 0, credit: 200 },
    ], "TDB creance recente");
    await ecriture("AC", "20/02/2026", [
      { compteCode: "6226", libelle: "Achat", debit: 500, credit: 0 },
      { compteCode: "4011", auxiliaire: "401FOU1", libelle: "Fournisseur", debit: 0, credit: 500 },
    ], "TDB dette ancienne");

    const r = await request(app).get(`/api/v1/tableaux-de-bord/aging?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    const a = r.body.aging;
    expect(a).toBeTruthy();
    expect(a.creances.total).toBe(1200);
    expect(a.dettes.total).toBe(500);
    // bucket > 90 jours : 1000 créance + 500 dette (au 12/2026)
    const gt90c = a.creances.buckets.find((b: any) => b.tranche === ">90");
    const gt90d = a.dettes.buckets.find((b: any) => b.tranche === ">90");
    expect(gt90c.montant).toBe(1000);
    expect(gt90d.montant).toBe(500);
    const r0c = a.creances.buckets.find((b: any) => b.tranche === "0-30");
    expect(r0c.montant).toBe(200);
    // alertes : créances échues > 90 j
    expect(Array.isArray(r.body.alertes)).toBe(true);
    expect(r.body.alertes.some((x: any) => x.type === "CREANCES_ECHOUES" && x.montant === 1000)).toBe(true);
  });

  it("inclut les compteurs de justification (JUS-32) pour le tableau de bord", async () => {
    const r = await request(app).get(`/api/v1/tableaux-de-bord/aging?exerciceId=${exerciceId}`).set(H());
    expect(typeof r.body.justification?.nonJustifiees).toBe("number");
    expect(typeof r.body.justification?.aTransmettre).toBe("number");
  });

  it("403 si exercice d'une autre société", async () => {
    const r = await request(app).get("/api/v1/tableaux-de-bord/aging?exerciceId=999999").set(H());
    expect(r.status).toBe(403);
  });
});
