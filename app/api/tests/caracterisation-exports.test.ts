import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Exports — chantier 4 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 4 routes exports + du cluster PDF (fmtEurPdf / fmtPctPdf /
 * sectionBilanPdf) vers src/routes/exports.ts : ils figent le comportement observable (URLs,
 * statuts, codes d'erreur, rôles, contrats de réponse, en-têtes Content-Type/Disposition) et
 * doivent passer SANS modification après le déplacement. Ils complètent tests/etats-fec.test.ts
 * et tests/exports-bilan.test.ts sur les points non figés : 401, 403 multi-sociétés, rôles,
 * filtres (annee / annees / theme / format).
 * Setup déterministe : 2 écritures validées dédiées (libellés préfixés CARAC-EXPORT-4815,
 * datées N et N-1 sur l'exercice 2026 pour alimenter le comparatif), nettoyées en afterAll.
 * Les octets insécables (U+00A0/U+202F) du formatage monétaire PDF sont garantis par la
 * vérification octet par octet du script de déplacement (cf. PR), pas par ces tests HTTP.
 */

const LIBELLE_N = "CARAC-EXPORT-4815";
const LIBELLE_N1 = "CARAC-EXPORT-4815-N1";

let token = ""; // CLOTURE (peut valider : requireRole VALIDATION|CLOTURE)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let exerciceId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

/** Bufferise une réponse binaire (PDF) — pattern de tests/etats-fec.test.ts. */
function bufferise(r: request.Test) {
  return r.buffer(true).parse((res: any, cb: any) => {
    const chunks: Buffer[] = [];
    res.on("data", (c: Buffer) => chunks.push(c));
    res.on("end", () => cb(null, Buffer.concat(chunks)));
  });
}

async function creerEtValider(date: string, libelle: string) {
  const c = await request(app).post("/api/v1/ecritures").set(H()).send({
    exerciceId,
    journalCode: "OD",
    date,
    libelle,
    lignes: [
      { compteCode: "411", libelle: "Client", debit: 1200, credit: 0 },
      { compteCode: "707", libelle: "Vente", debit: 0, credit: 1000 },
      { compteCode: "44571", libelle: "TVA 20%", debit: 0, credit: 200 },
    ],
  });
  expect(c.status, `création ${libelle}`).toBe(201);
  const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set(H());
  expect(v.status, `validation ${libelle}`).toBe(200);
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } });
  exerciceId = ex.id;
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-exp@compta.local" },
    update: { role: "SAISIE", societeId },
    create: { email: "saisie-carac-exp@compta.local", passwordHash: hash, role: "SAISIE", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-exp@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
  // pré-nettoyage (run précédent interrompu) puis création des 2 écritures dédiées
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: { exerciceId, libelle: { startsWith: "CARAC-EXPORT-4815" } } } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: { exerciceId, libelle: { startsWith: "CARAC-EXPORT-4815" } } }).catch(() => undefined);
  await creerEtValider("15/03/2026", LIBELLE_N);
  await creerEtValider("15/11/2025", LIBELLE_N1); // datée N-1 sur l'exercice support (comparatif)
});

afterAll(async () => {
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: { exerciceId, libelle: { startsWith: "CARAC-EXPORT-4815" } } } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: { exerciceId, libelle: { startsWith: "CARAC-EXPORT-4815" } } }).catch(() => undefined);
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Exports — authentification (401)", () => {
  it("les 4 routes exports exigent un token (401 UNAUTHORIZED)", async () => {
    const urls = [
      "/api/v1/exports/fec?exerciceId=1",
      "/api/v1/exports/compte-de-resultat?exerciceId=1",
      "/api/v1/exports/bilan?exerciceId=1",
      "/api/v1/exports/bilan-complet?exerciceId=1",
    ];
    for (const url of urls) {
      const r = await request(app).get(url);
      expect(r.status, url).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Exports — isolation multi-sociétés (403)", () => {
  it("exercice inexistant ou d'une autre société → 403 FORBIDDEN sur les 4 routes", async () => {
    const urls = [
      "/api/v1/exports/fec?exerciceId=999999",
      "/api/v1/exports/compte-de-resultat?exerciceId=999999",
      "/api/v1/exports/bilan?exerciceId=999999",
      "/api/v1/exports/bilan-complet?exerciceId=999999",
    ];
    for (const url of urls) {
      const r = await request(app).get(url).set(H());
      expect(r.status, url).toBe(403);
      expect(r.body.code).toBe("FORBIDDEN");
      expect(r.body.message).toBe("Exercice d'une autre société");
    }
  });
});

describe("Caractérisation Exports — FEC", () => {
  it("contrat : 200 text/plain, filename FEC_<id>.txt, en-tête JournalCode", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("text/plain");
    expect(r.headers["content-disposition"]).toContain(`FEC_${exerciceId}`);
    expect(r.headers["content-disposition"]).toContain(".txt");
    expect(r.text).toContain("JournalCode");
  });

  it("filtre année : filename FEC_<id>_<annee>.txt", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}&annee=2026`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-disposition"]).toContain(`FEC_${exerciceId}_2026.txt`);
  });
});

describe("Caractérisation Exports — compte de résultat (CSV / PDF)", () => {
  it("CSV : contrat code;libelle;montant_EUR + lignes TOTAL / RESULTAT", async () => {
    const r = await request(app).get(`/api/v1/exports/compte-de-resultat?exerciceId=${exerciceId}&format=csv`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("text/csv");
    expect(r.headers["content-disposition"]).toContain(`compte_de_resultat_${exerciceId}`);
    expect(r.headers["content-disposition"]).toContain(".csv");
    expect(r.text).toContain("code;libelle;montant_EUR");
    expect(r.text).toContain("RESULTAT;;");
  });

  it("PDF : 200 application/pdf, magic %PDF-, filename .pdf", async () => {
    const r = await bufferise(request(app).get(`/api/v1/exports/compte-de-resultat?exerciceId=${exerciceId}&format=pdf`).set(H()));
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("application/pdf");
    expect(r.headers["content-disposition"]).toContain(".pdf");
    const buf: Buffer = r.body;
    expect(buf.slice(0, 5).toString("latin1")).toBe("%PDF-");
  });
});

describe("Caractérisation Exports — bilan (CSV / PDF, annees / theme)", () => {
  it("CSV : en-tête code;libelle;bilan_<annee>_EUR", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=csv`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("text/csv");
    expect(r.text).toContain("code;libelle;bilan_");
  });

  it("PDF avec annees=2026&theme=ete : filename bilan_<id>_2026.pdf, magic %PDF-", async () => {
    const r = await bufferise(request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=pdf&annees=2026&theme=ete`).set(H()));
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("application/pdf");
    expect(r.headers["content-disposition"]).toContain(`bilan_${exerciceId}_2026.pdf`);
    const buf: Buffer = r.body;
    expect(buf.slice(0, 5).toString("latin1")).toBe("%PDF-");
  });
});

describe("Caractérisation Exports — bilan complet (CSV / PDF)", () => {
  it("CSV : en-tête section;code;libelle; + sections BILAN / COMPTE_DE_RESULTAT", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan-complet?exerciceId=${exerciceId}&format=csv`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("text/csv");
    expect(r.text).toContain("section;code;libelle;");
    expect(r.text).toContain("BILAN");
    expect(r.text).toContain("COMPTE_DE_RESULTAT");
  });

  it("PDF : 200 application/pdf, magic %PDF-, filename bilan_complet_", async () => {
    const r = await bufferise(request(app).get(`/api/v1/exports/bilan-complet?exerciceId=${exerciceId}&format=pdf`).set(H()));
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("application/pdf");
    expect(r.headers["content-disposition"]).toContain("bilan_complet_");
    const buf: Buffer = r.body;
    expect(buf.slice(0, 5).toString("latin1")).toBe("%PDF-");
  });
});

describe("Caractérisation Exports — rôles", () => {
  it("routes ouvertes à tout rôle authentifié : 200 en SAISIE sur le FEC", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set(HS());
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("text/plain");
  });
});
