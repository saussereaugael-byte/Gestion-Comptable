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

async function creerEtValider(libelle: string, lignes: unknown[], date = "06/12/2026"): Promise<number> {
  const c = await request(app)
    .post("/api/v1/ecritures")
    .set("Authorization", `Bearer ${token}`)
    .send({ exerciceId, journalCode: "OD", date, libelle, lignes });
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
  // nettoyage idempotent de l'écriture N-1 du test comparatif (si la suite a déjà tourné)
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: { exerciceId, libelle: "Vente 2025 N-1" } } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: { exerciceId, libelle: "Vente 2025 N-1" } }).catch(() => undefined);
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

describe("SOC-03 — Balance : comptes patrimoniaux cumulés, comptes de gestion limités à l'année", () => {
  let ecriture2022Id = 0;

  beforeAll(async () => {
    // écriture validée datée de 2022 rattachée à l'exercice 2026 :
    // actif (261) + emprunt (164) patrimoniaux, et produit (707) de gestion
    ecriture2022Id = await creerEtValider("Écriture 2022 — actif + emprunt + vente", [
      { compteCode: "261", libelle: "Titres participation 2022", debit: 1000, credit: 0 },
      { compteCode: "164", libelle: "Emprunt 2022", debit: 0, credit: 800 },
      { compteCode: "707", libelle: "Vente 2022", debit: 0, credit: 200 },
    ]);
    // date réellement en 2022
    await prisma.ecriture.update({ where: { id: ecriture2022Id }, data: { date: "15/03/2022" } });
  });

  afterAll(async () => {
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: ecriture2022Id } });
    await prisma.ecriture.delete({ where: { id: ecriture2022Id } }).catch(() => undefined);
  });

  it("balance par défaut : classes 1-5 cumulées (y compris 2022), classes 6/7 exclues hors année de l'exercice", async () => {
    const r = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    const c261 = r.body.balance.find((x: any) => x.code === "261");
    expect(c261?.debit).toBeGreaterThanOrEqual(1000); // actif 2022 visible dans la balance courante
    const c164 = r.body.balance.find((x: any) => x.code === "164");
    expect(c164?.credit).toBeGreaterThanOrEqual(800); // emprunt 2022 visible
    const c707 = r.body.balance.find((x: any) => x.code === "707");
    expect(c707?.credit ?? 0).toBeLessThan(200); // produit 2022 NON comptabilisé dans l'exercice 2026
  });

  it("balance annee=2022 : toutes classes filtrées sur 2022 (vue écritures de l'année)", async () => {
    const r = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceId}&annee=2022`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.body.balance.find((x: any) => x.code === "707")?.credit).toBeCloseTo(200, 2);
    expect(r.body.balance.find((x: any) => x.code === "261")?.debit).toBeCloseTo(1000, 2);
  });

  it("le bilan par défaut reprend les actifs/passifs des années passées (cumul classes 1-5)", async () => {
    const r = await request(app).get(`/api/v1/etats/bilan?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    const actif261 = r.body.bilan.actif.postes.find((p: any) => p.code === "261");
    expect(actif261?.montant).toBeGreaterThanOrEqual(1000);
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

  it("a un en-tête de colonnes OFFICIEL (art. A.47 A-1 LPF, PieceRef/PieceDate en 9-10) et des lignes CRLF", async () => {
    const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    const lignes = r.text.split("\r\n").filter((l: string) => l.length > 0);
    // Chantier 1 (revue-chantiers.md) : ordre officiel des 18 colonnes.
    expect(lignes[0]).toBe(
      "JournalCode|JournalLib|EcritureNum|EcritureDate|CompteNum|CompteLib|CompAuxNum|CompAuxLib|PieceRef|PieceDate|EcritureLib|Debit|Credit|EcritureLet|DateLet|ValidDate|Montantdevise|Idevise"
    );
    expect(lignes[0].split("|").length).toBe(18);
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

  it("CR comparatif N/N-1 sans filtre : la colonne N-1 restitue les écritures de l'année N-1 sur le MÊME exercice (pas des 0)", async () => {
    // vente de 300 € datée de 2025 sur l'exercice 2026 (aucun exercice formel 2025)
    await creerEtValider("Vente 2025 N-1", [
      { compteCode: "411", libelle: "Client N-1", debit: 300, credit: 0 },
      { compteCode: "707", libelle: "Vente 2025", debit: 0, credit: 300 },
    ], "15/03/2025");
    const comp = await crComparatif(exerciceId);
    expect(comp.anneeN).toBe(2026);
    expect(comp.anneeN1).toBe(2025);
    const l707 = comp.lignes.find((l) => l.compte === "707");
    expect(l707).toBeTruthy();
    expect(l707!.n).toBeCloseTo(0, 2); // pas de vente 707 en 2026 validée
    expect(l707!.n1).toBeCloseTo(300, 2); // vente 2025 restituée en colonne N-1
    const benef = comp.lignes.find((l) => l.libelle === "Bénéfice ou perte");
    expect(benef!.n1).not.toBe(0); // colonne N-1 non nulle (inclut les autres écritures 2025 du socle)
  });
});
