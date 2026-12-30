import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import argon2 from "argon2";
import { assurerSocleTest, loginTest } from "./helpers";
import { PALETTES } from "../src/services/pdf.service";

const prisma = new PrismaClient();

// Maquette 17 / HIS-05 : exports Bilan détaillé et Bilan + Résultat (multi-années, thème saisonnier sur les PDF).

let token = "";
let tokenAutre = "";
let exerciceId = 0;
let autreSocieteId = 0;
let ecriture2022Id = 0;

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  exerciceId = ex.id;
  const hashV = await argon2.hash("valid1234");
  await prisma.utilisateur.upsert({
    where: { email: "validateur-exports@compta.local" },
    update: { role: "VALIDATION" },
    create: { email: "validateur-exports@compta.local", passwordHash: hashV, role: "VALIDATION", societeId: ex.societeId },
  });
  const loginV = await request(app).post("/api/v1/auth/login").send({ email: "validateur-exports@compta.local", password: "valid1234" });
  const tokenV = loginV.body.token;

  // écriture validée datée de 2022 : actif 261 + emprunt 164 (restent au bilan cumulé)
  const c = await request(app)
    .post("/api/v1/ecritures")
    .set(H())
    .send({
      exerciceId,
      journalCode: "OD",
      date: "05/04/2022",
      libelle: "Achat titres + emprunt 2022",
      lignes: [
        { compteCode: "261", libelle: "Titres de participation", debit: 199990, credit: 0 },
        { compteCode: "164", libelle: "Emprunt", debit: 0, credit: 202290 },
        { compteCode: "512", libelle: "Banque", debit: 2300, credit: 0 },
      ],
    });
  expect(c.status).toBe(201);
  const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set("Authorization", `Bearer ${tokenV}`);
  expect(v.status).toBe(200);
  ecriture2022Id = c.body.ecriture.id;

  // société B pour le test d'isolation
  const s = await prisma.societe.create({ data: { denomination: "Société B Exports", siren: "333333333", dateOuvertureExercice: "01/01/2026" } });
  autreSocieteId = s.id;
  await prisma.utilisateur.create({
    data: { email: "exports-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", societeId: s.id },
  });
  tokenAutre = (await request(app).post("/api/v1/auth/login").send({ email: "exports-b@compta.local", password: "autre1234" })).body.token;
});

afterAll(async () => {
  await prisma.ligneEcriture.deleteMany({ where: { ecritureId: ecriture2022Id } });
  await prisma.ecriture.delete({ where: { id: ecriture2022Id } }).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { email: { in: ["validateur-exports@compta.local", "exports-b@compta.local"] } } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("HIS-05 — Export Bilan détaillé (maquette 17)", () => {
  it("CSV : par défaut année de la page + N-1, lignes par compte (261/164 cumulés visibles)", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=csv`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-disposition"]).toContain("bilan_");
    expect(r.text).toContain("bilan_2026_EUR;bilan_2025_EUR");
    expect(r.text).toContain("261");
    expect(r.text).toContain("199.990,00".replace(".", "")); // 199990,00
    expect(r.text).toContain("164");
  });

  it("CSV : annees=2026,2024,2022 → plusieurs bilans en colonnes", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=csv&annees=2026,2024,2022`).set(H());
    expect(r.status).toBe(200);
    expect(r.text).toContain("bilan_2026_EUR;bilan_2024_EUR;bilan_2022_EUR");
  });

  it("CSV : annee=2022 (filtre page) → colonnes 2022 + 2021 par défaut", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&annee=2022&format=csv`).set(H());
    expect(r.status).toBe(200);
    expect(r.text).toContain("bilan_2022_EUR;bilan_2021_EUR");
  });

  it("PDF : en-tête %PDF et nom de fichier bilan_*.pdf", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=pdf`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toBe("application/pdf");
    expect(r.headers["content-disposition"]).toMatch(/attachment; filename="bilan_\d+(_\d+-\d+)?\.pdf"/);
    expect(r.body.slice(0, 5).toString("latin1")).toBe("%PDF-");
  });

  it("PDF : thème par défaut = hiver (Iceberg)", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=pdf`).set(H());
    expect(r.body.toString("latin1")).toContain(`${PALETTES.hiver.accent} rg`);
  });

  it("PDF : theme=ete reproduit la palette Été sur le PDF", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=pdf&theme=ete`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.toString("latin1")).toContain(`${PALETTES.ete.accent} rg`);
    expect(r.body.toString("latin1")).not.toContain(`${PALETTES.hiver.accent} rg`);
  });

  it("PDF : theme invalide → retombe sur hiver", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=pdf&theme=pirate`).set(H());
    expect(r.body.toString("latin1")).toContain(`${PALETTES.hiver.accent} rg`);
  });

  it("403 si exercice d'une autre société", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan?exerciceId=${exerciceId}&format=csv`).set("Authorization", `Bearer ${tokenAutre}`);
    expect(r.status).toBe(403);
  });
});

describe("HIS-05 — Export Bilan + Résultat (bilan complet, maquette 17)", () => {
  it("PDF : un seul PDF contenant les sections BILAN et COMPTE DE RÉSULTATS", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan-complet?exerciceId=${exerciceId}&format=pdf`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.slice(0, 5).toString("latin1")).toBe("%PDF-");
    const txt = r.body.toString("latin1");
    expect(txt).toContain("BILAN");
    expect(txt).toContain("RÉSULTATS");
    expect(r.headers["content-disposition"]).toMatch(/bilan_complet_\d+\.pdf/);
  });

  it("PDF : theme=automne reproduit la palette Automne", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan-complet?exerciceId=${exerciceId}&format=pdf&theme=automne`).set(H());
    expect(r.body.toString("latin1")).toContain(`${PALETTES.automne.accent} rg`);
  });

  it("CSV : sections BILAN + COMPTE_DE_RESULTAT + SIG", async () => {
    const r = await request(app).get(`/api/v1/exports/bilan-complet?exerciceId=${exerciceId}&format=csv`).set(H());
    expect(r.status).toBe(200);
    expect(r.text).toContain("BILAN");
    expect(r.text).toContain("COMPTE_DE_RESULTAT");
    expect(r.text).toContain("SIG");
    expect(r.text).toContain("RESULTAT");
  });

  it("le CR PDF existant accepte aussi le paramètre theme (tous les PDF de la page États)", async () => {
    const r = await request(app).get(`/api/v1/exports/compte-de-resultat?exerciceId=${exerciceId}&format=pdf&theme=printemps`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.toString("latin1")).toContain(`${PALETTES.printemps.accent} rg`);
  });
});
