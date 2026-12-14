import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { crComparatif } from "../src/services/cloture.service";
import argon2 from "argon2";

const prisma = new PrismaClient();

// Axes SOC-03 (états comptables) et HIS-05 (export FEC) — SFD §6.1 / §6.4.

let token = "";
let tokenValidateur = "";
let exerciceId = 0;

async function creerEtValider(libelle: string, lignes: unknown[]): Promise<number> {
  const c = await request(app)
    .post("/api/v1/ecritures")
    .set("Authorization", `Bearer ${token}`)
    .send({ exerciceId, journalCode: "OD", date: "06/12/2026", libelle, lignes });
  expect(c.status).toBe(201);
  const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
  expect(v.status).toBe(200);
  return c.body.ecriture.id;
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  exerciceId = ex.id;
  // Second utilisateur VALIDATION : SOC-06 interdit l'auto-validation
  const hashV = await argon2.hash("valid1234");
  await prisma.utilisateur.upsert({
    where: { email: "validateur@compta.local" },
    update: { role: "VALIDATION" },
    create: { email: "validateur@compta.local", passwordHash: hashV, role: "VALIDATION", societeId: ex.societeId },
  });
  const loginV = await request(app).post("/api/v1/auth/login").send({ email: "validateur@compta.local", password: "valid1234" });
  tokenValidateur = loginV.body.token;
  // écriture validée de référence pour les états
  await creerEtValider("État de test validée", [
    { compteCode: "6811", libelle: "Fournitures état", debit: 250, credit: 0 },
    { compteCode: "401", auxiliaire: "401FOURN", libelle: "Fournisseur état", debit: 0, credit: 250 },
  ]);
  // écriture brouillard : ne doit apparaître ni dans la balance ni dans le FEC
  await request(app)
    .post("/api/v1/ecritures")
    .set("Authorization", `Bearer ${token}`)
    .send({
      exerciceId,
      journalCode: "OD",
      date: "06/12/2026",
      libelle: "BROUILLARD-NON-EXPORTÉ",
      lignes: [
        { compteCode: "707", libelle: "Vente brouillard", debit: 500, credit: 0 },
        { compteCode: "401", libelle: "Client brouillard", debit: 0, credit: 500 },
      ],
    });
});

afterAll(async () => {
  await prisma.$disconnect();
});

describe("SOC-03 — Balance générale", () => {
  it("ne contient que les écritures VALIDEE, avec solde = débit − crédit", async () => {
    const r = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    const c = r.body.balance.find((x: any) => x.code === "6811");
    expect(c).toBeTruthy();
    expect(c.debit).toBeGreaterThanOrEqual(250);
    expect(c.solde).toBeCloseTo(c.debit - c.credit, 5);
    // le compte 707 de l'écriture brouillard ne doit pas apparaître
    const c707 = r.body.balance.find((x: any) => x.code === "707");
    expect(c707).toBeUndefined();
  });
});

describe("SOC-03 — Grand livre", () => {
  it("retourne les lignes validées avec solde cumulé", async () => {
    const r = await request(app).get(`/api/v1/etats/grand-livre?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.body.grandLivre.length).toBeGreaterThan(0);
    let solde = 0;
    for (const l of r.body.grandLivre) {
      solde += l.debit - l.credit;
      expect(l.solde).toBeCloseTo(solde, 5);
      expect(l).toHaveProperty("journal");
      expect(l).toHaveProperty("numero");
    }
  });

  it("filtre par compte", async () => {
    const r = await request(app).get(`/api/v1/etats/grand-livre?exerciceId=${exerciceId}&compte=6811`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    for (const l of r.body.grandLivre) expect(l.compte).toBe("6811");
  });
});

describe("HIS-05 — Export FEC (NF Z 42-020)", () => {
  it("renvoie un texte téléchargeable nommé FEC_<exercice>.txt", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toMatch(/text\/plain/);
    expect(r.headers["content-disposition"]).toBe(`attachment; filename="FEC_${exerciceId}.txt"`);
  });

  it("a un en-tête de colonnes et des lignes séparées par CRLF", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    const lignes = r.text.split("\r\n").filter((l: string) => l.length > 0);
    expect(lignes[0]).toBe(
      "JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|EcritureLib|Debit|Credit|EcritureSens|DateLettrage|Lettrage|DateValidation|Montantdevise|Idevise|PieceRef"
    );
    expect(lignes.length).toBeGreaterThan(1);
  });

  it("contient les écritures validées avec montants au format français (virgule)", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(r.text).toContain("6811");
    expect(r.text).toContain("250,00");
    expect(r.text).toMatch(/OD-\d{5}/);
  });

  it("exclut les écritures brouillard", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(r.text).not.toContain("BROUILLARD-NON-EXPORTÉ");
  });
});

describe("HIS-05 — Export PDF Compte de résultats (rendu maquette 16)", () => {
  it("renvoie un PDF valide avec encart société, niveaux 0-4 et comparatif N/N-1", async () => {
    const r = await request(app)
      .get(`/api/v1/exports/compte-de-resultat?exerciceId=${exerciceId}&format=pdf`)
      .set("Authorization", `Bearer ${token}`)
      .buffer(true)
      .parse((res: any, cb: any) => {
        const chunks: Buffer[] = [];
        res.on("data", (c: Buffer) => chunks.push(c));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toContain("application/pdf");
    const buf: Buffer = r.body;
    expect(buf.slice(0, 5).toString("latin1")).toBe("%PDF-");
    // lu par l'extracteur interne : encart société, titre, résultats, n° de compte au niveau détaillé
    const { texteDepuisPdf } = await import("../src/services/pieces.service");
    const texte = texteDepuisPdf(buf)!;
    expect(texte).toContain("COMPTE DE RÉSULTATS");
    expect(texte).toContain("SIREN");
    expect(texte).toContain("Bénéfice ou perte");
    expect(texte).toContain("Résultat d'exploitation");
    expect(texte).toContain("6811"); // n° de compte au niveau détaillé (poste non nul)
    expect(texte).toMatch(/Balance \d{4} \(.\)/); // colonnes comparatif N/N-1 « Balance 2026 (€) » (€ = 0x80 en WinAnsi)
    // structure : chaque page référence un stream de contenu distinct (pas elle-même)
    const brut = buf.toString("latin1");
    expect(brut).toMatch(/\/Contents 6 0 R/);
    expect(brut).not.toMatch(/\/Contents 5 0 R/);
  });

  it("rattache le compte 616 (primes d'assurance, groupe 61) aux « Autres achats et charges externes », pas aux achats 60", async () => {
    await creerEtValider("Prime d'assurance", [
      { compteCode: "616", libelle: "Prime d'assurance", debit: 120, credit: 0 },
      { compteCode: "401", auxiliaire: "401FOURN", libelle: "Fournisseur", debit: 0, credit: 120 },
    ]);
    const comp = await crComparatif(exerciceId);
    const i616 = comp.lignes.findIndex((l) => l.compte === "616");
    expect(i616).toBeGreaterThan(-1);
    // remonter au grand poste (niveau 1) englobant le compte 616
    let poste = "";
    for (let i = i616; i >= 0; i--) {
      if (comp.lignes[i].niveau === 1) { poste = comp.lignes[i].libelle; break; }
    }
    expect(poste).toBe("Autres achats et charges externes");
  });
});
