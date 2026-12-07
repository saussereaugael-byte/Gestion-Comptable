import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// EDI-01…09 : liasse depuis exercice clôturé, contrôles, validation, envoi + AR,
// mode dégradé export, calendrier fiscal, cohérence TVA désactivée (EDI-09).

let token = "";
let tokenValidateur = "";
let societeId = 0;
let exerciceId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  societeId = ex.societeId;
  // le seed est SCI/IS (liasse 2072) : on passe la société démo en NUMERIQUE/IS pour tester 2065/2050
  await prisma.societe.update({ where: { id: societeId }, data: { typeSociete: "NUMERIQUE", regimeFiscal: "IS" } });
  // exercice 2025 dédié, recréé proprement (base persistante entre runs)
  const ancien25 = await prisma.exercice.findUnique({ where: { societeId_annee: { societeId, annee: 2025 } } });
  if (ancien25) {
    await prisma.liasseEdi.deleteMany({ where: { exerciceId: ancien25.id } });
    const ecr = await prisma.ecriture.findMany({ where: { exerciceId: ancien25.id }, select: { id: true } });
    if (ecr.length) {
      await prisma.ligneEcriture.deleteMany({ where: { ecritureId: { in: ecr.map((x) => x.id) } } });
      await prisma.ecriture.deleteMany({ where: { id: { in: ecr.map((x) => x.id) } } });
    }
    await prisma.compte.deleteMany({ where: { exerciceId: ancien25.id } });
    await prisma.exercice.delete({ where: { id: ancien25.id } });
  }
  const ex25 = await prisma.exercice.create({ data: { societeId, annee: 2025, dateOuverture: "01/01/2025" } });
  exerciceId = ex25.id;
  // plan de comptes copié depuis l'exercice 2026 (les comptes sont par exercice)
  const ex26 = await prisma.exercice.findFirstOrThrow({ where: { societeId, annee: 2026 } });
  const comptes = await prisma.compte.findMany({ where: { exerciceId: ex26.id } });
  for (const c of comptes) {
    await prisma.compte.create({ data: { exerciceId, code: c.code, libelle: c.libelle, classe: c.classe, sensUsuel: c.sensUsuel } }).catch(() => undefined);
  }
  // validateur distinct (SOC-06)
  const argon2 = (await import("argon2")).default;
  const hash = await argon2.hash("valid1234");
  await prisma.utilisateur.upsert({
    where: { email: "validateur-edi@compta.local" },
    update: { role: "VALIDATION", societeId },
    create: { email: "validateur-edi@compta.local", passwordHash: hash, role: "VALIDATION", societeId },
  });
  tokenValidateur = (await request(app).post("/api/v1/auth/login").send({ email: "validateur-edi@compta.local", password: "valid1234" })).body.token;
  const r = await request(app).post("/api/v1/ecritures").set(H()).send({
    exerciceId,
    journalCode: "VE",
    date: "10/06/2025",
    libelle: "Vente 2025",
    lignes: [
      { compteCode: "411", libelle: "Client", debit: 1200, credit: 0 },
      { compteCode: "707", libelle: "Vente", debit: 0, credit: 1000 },
      { compteCode: "44571", libelle: "TVA", debit: 0, credit: 200 },
    ],
  });
  expect(r.status).toBe(201);
  const hv = { Authorization: `Bearer ${tokenValidateur}` };
  const v = await request(app).post(`/api/v1/ecritures/${r.body.ecriture.id}/valider`).set(hv);
  expect(v.status).toBe(200);
});

afterAll(async () => {
  await prisma.liasseEdi.deleteMany({ where: { exerciceId } }).catch(() => undefined);
  const ecr = await prisma.ecriture.findMany({ where: { exerciceId }, select: { id: true } }).catch(() => []);
  if (ecr.length) {
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: { in: ecr.map((x) => x.id) } } }).catch(() => undefined);
    await prisma.ecriture.deleteMany({ where: { id: { in: ecr.map((x) => x.id) } } }).catch(() => undefined);
  }
  await prisma.compte.deleteMany({ where: { exerciceId } }).catch(() => undefined);
  await prisma.exercice.deleteMany({ where: { societeId, annee: 2025 } }).catch(() => undefined);
  await prisma.societe.update({ where: { id: societeId }, data: { regimeTva: "REEL_NORMAL", regimeFiscal: "IS", typeSociete: "SCI" } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("EDI-02 — génération depuis exercice clôturé uniquement", () => {
  it("exercice non clôturé → 422", async () => {
    const r = await request(app).post("/api/v1/edi/liasses/generer").set(H()).send({ exerciceId, type: "2065" });
    expect(r.status).toBe(422);
    expect(r.body.message).toContain("clôturé");
  });

  it("clôture de l'exercice 2025 puis génération 2065 (IS) + 2050", async () => {
    const c = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer`).set(H()).send({ dateCloture: "31/12/2025" });
    expect(c.status).toBe(200);
    const r1 = await request(app).post("/api/v1/edi/liasses/generer").set(H()).send({ exerciceId, type: "2065" });
    expect(r1.status).toBe(201);
    expect(r1.body.liasse.statut).toBe("BROUILLON");
    expect(r1.body.controles.totalBilanEquilibre).toBe(true);
    expect(r1.body.controles.sirenRenseigne).toBe(true);
    const r2 = await request(app).post("/api/v1/edi/liasses/generer").set(H()).send({ exerciceId, type: "2050" });
    expect(r2.status).toBe(201);
  });

  it("formulaire non applicable au régime → 422 (ex. 2044 pour société NUMERIQUE à l'IS)", async () => {
    const r = await request(app).post("/api/v1/edi/liasses/generer").set(H()).send({ exerciceId, type: "2044" });
    expect(r.status).toBe(422);
  });

  it("SCI à l'IR → liasse 2044 (EDI-01)", async () => {
    await prisma.societe.update({ where: { id: societeId }, data: { typeSociete: "SCI", regimeFiscal: "IR" } });
    const r = await request(app).post("/api/v1/edi/liasses/generer").set(H()).send({ exerciceId, type: "2044" });
    expect(r.status).toBe(201);
    expect(r.body.liasse.type).toBe("2044");
    await prisma.societe.update({ where: { id: societeId }, data: { typeSociete: "NUMERIQUE", regimeFiscal: "IS" } });
  });
});

describe("EDI-08/05 — validation, envoi, accusé de réception", () => {
  it("envoi sans validation → 422 ; validation → VALIDE ; envoi → DEPOSE + AR ; statut ACCEPTE", async () => {
    const l = await request(app).get(`/api/v1/edi/liasses?exerciceId=${exerciceId}`).set(H());
    const liasse2065 = l.body.liasses.find((x: any) => x.type === "2065");
    const e1 = await request(app).post(`/api/v1/edi/liasses/${liasse2065.id}/envoyer`).set(H());
    expect(e1.status).toBe(422);
    const v = await request(app).post(`/api/v1/edi/liasses/${liasse2065.id}/valider`).set(H());
    expect(v.status).toBe(200);
    expect(v.body.liasse.statut).toBe("VALIDE");
    const e2 = await request(app).post(`/api/v1/edi/liasses/${liasse2065.id}/envoyer`).set(H());
    expect(e2.status).toBe(200);
    expect(e2.body.liasse.statut).toBe("DEPOSE");
    expect(e2.body.accuse).toMatch(/^AR-2065-/);
    const s = await request(app).post(`/api/v1/edi/liasses/${liasse2065.id}/statut`).set(H()).send({ statut: "ACCEPTE" });
    expect(s.body.liasse.statut).toBe("ACCEPTE");
  });
});

describe("EDI-06 — mode dégradé export EDI / PDF", () => {
  it("export texte contient la liasse ; export PDF renvoie un PDF", async () => {
    const l = await request(app).get(`/api/v1/edi/liasses?exerciceId=${exerciceId}`).set(H());
    const id = l.body.liasses.find((x: any) => x.type === "2065").id;
    const t = await request(app).get(`/api/v1/edi/liasses/${id}/export?format=edi`).set(H());
    expect(t.status).toBe(200);
    expect(t.text).toContain("LIASSE 2065");
    const p = await request(app).get(`/api/v1/edi/liasses/${id}/export?format=pdf`).set(H());
    expect(p.status).toBe(200);
    expect(p.headers["content-type"]).toContain("application/pdf");
  });
});

describe("EDI-07/09 — calendrier fiscal", () => {
  it("réel normal : 12 échéances CA3 + déclaration de résultats (clôture + 3 mois)", async () => {
    const r = await request(app).get("/api/v1/edi/calendrier").set(H());
    expect(r.status).toBe(200);
    expect(r.body.tvaActive).toBe(true);
    const ca3 = r.body.echeances.filter((e: any) => e.objet.startsWith("CA3"));
    expect(ca3.length).toBe(12);
    const res = r.body.echeances.find((e: any) => e.objet.includes("Déclaration de résultats"));
    expect(res).toBeTruthy();
  });

  it("TVA désactivée (franchise) → aucune échéance TVA (EDI-09)", async () => {
    await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "FRANCHISE", dateEffet: "01/01/2026" });
    const r = await request(app).get("/api/v1/edi/calendrier").set(H());
    expect(r.body.tvaActive).toBe(false);
    expect(r.body.echeances.filter((e: any) => e.objet.startsWith("CA")).length).toBe(0);
    await request(app).put("/api/v1/tva/parametre").set(H()).send({ regime: "REEL_NORMAL", dateEffet: "01/01/2026" });
  });
});
