import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { readFileSync } from "fs";
import { join } from "path";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { parserCsv, parseMontantFr, convertirLignes } from "../src/services/csv-bancaire.service";

const prisma = new PrismaClient();

// Axe BAN (SFD §6.5) : mode dégradé — import des exports bancaires annualisés CSV
// (CDC §2.5). Le fixture tests/fixtures/banque-exemple.csv est ANONYMISÉ (montants,
// IBAN, dates, fournisseurs, références fictifs) ; seule la structure est réelle.

let token = "";
let tokenAutreSociete = "";
let societeId = 0;
let autreSocieteId = 0;
const FIXTURE = readFileSync(join(__dirname, "fixtures", "banque-exemple.csv"), "utf8");

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  societeId = ex.societeId;
  const s = await prisma.societe.create({
    data: { denomination: "Société B Test CSV", siren: "222222222", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  const hash = await argon2.hash("autre1234");
  await prisma.utilisateur.create({ data: { email: "autre-csv@compta.local", passwordHash: hash, role: "CLOTURE", societeId: s.id } });
  tokenAutreSociete = (await request(app).post("/api/v1/auth/login").send({ email: "autre-csv@compta.local", password: "autre1234" })).body.token;
  await prisma.fluxBancaire.deleteMany({ where: { societeId } });
});

afterAll(async () => {
  await prisma.fluxBancaire.deleteMany({ where: { societeId } });
  await prisma.utilisateur.deleteMany({ where: { societeId: autreSocieteId } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Parseur CSV bancaire (unitaire)", () => {
  it("parse les montants au format français", () => {
    expect(parseMontantFr("28,31")).toBeCloseTo(28.31, 5);
    expect(parseMontantFr("-28,31")).toBeCloseTo(-28.31, 5);
    expect(parseMontantFr("1 500,00")).toBeCloseTo(1500, 5);
    expect(parseMontantFr("0,00")).toBe(0);
    expect(Number.isNaN(parseMontantFr("abc"))).toBe(true);
  });

  it("détecte le séparateur ; et lit le fixture (en-tête + 6 lignes)", () => {
    const rows = parserCsv(FIXTURE);
    expect(rows[0][0]).toBe("Transaction ID");
    expect(rows[0]).toContain("Débit");
    expect(rows[0]).toContain("Pièces");
    expect(rows).toHaveLength(7); // 1 en-tête + 6 lignes (dont 1 doublon)
  });

  it("convertit les lignes : montant = crédit si > 0, sinon −débit ; date JJ/MM/AAAA conservée", () => {
    const { lignes, erreurs } = convertirLignes(parserCsv(FIXTURE));
    expect(erreurs).toHaveLength(0);
    expect(lignes).toHaveLength(6);
    expect(lignes[0].montant).toBeCloseTo(-120.5, 5); // débit 120,50
    expect(lignes[0].date).toBe("10/01/2022");
    expect(lignes[0].reference).toBe("00000000-0000-4000-8000-000000000001");
    expect(lignes[0].pieceNom).toContain("ACH_2022-01-10");
    expect(lignes[2].montant).toBeCloseTo(1500, 5); // crédit 1 500,00
    expect(lignes[2].contrepartie).toBe("Client Exemple C");
  });

  it("rejette un en-tête sans les colonnes requises", () => {
    const { erreurs } = convertirLignes(parserCsv("A;B;C\n1;2;3\n"));
    expect(erreurs[0]).toMatch(/Colonnes requises manquantes/);
  });

  it("signale une date invalide sans bloquer les autres lignes", () => {
    const csv = FIXTURE.replace('"14/01/2022";"14/01/2022"', '"2022-01-14";"2022-01-14"');
    const { lignes, erreurs } = convertirLignes(parserCsv(csv));
    expect(lignes).toHaveLength(5);
    expect(erreurs.some((e) => e.includes("date de valeur invalide"))).toBe(true);
  });
});

describe("POST /api/v1/flux/import-csv (intégration)", () => {
  it("refuse sans token (401)", async () => {
    const r = await request(app).post("/api/v1/flux/import-csv").set("Content-Type", "text/csv").send(FIXTURE);
    expect(r.status).toBe(401);
  });

  it("refuse un body vide (400)", async () => {
    const r = await request(app).post("/api/v1/flux/import-csv").set("Authorization", `Bearer ${token}`).set("Content-Type", "text/csv").send("");
    expect(r.status).toBe(400);
  });

  it("importe le fixture anonymisé : 5 importés, 1 doublon (Transaction ID dupliqué)", async () => {
    const r = await request(app).post("/api/v1/flux/import-csv").set("Authorization", `Bearer ${token}`).set("Content-Type", "text/csv").send(FIXTURE);
    expect(r.status).toBe(201);
    expect(r.body.lignes).toBe(6);
    expect(r.body.importes).toBe(5);
    expect(r.body.doublons).toBe(1);
  });

  it("est idempotent : réimporter le même fichier ne crée aucun doublon de plus", async () => {
    const r = await request(app).post("/api/v1/flux/import-csv").set("Authorization", `Bearer ${token}`).set("Content-Type", "text/csv").send(FIXTURE);
    expect(r.status).toBe(200);
    expect(r.body.importes).toBe(0);
    expect(r.body.doublons).toBe(6);
    const total = await prisma.fluxBancaire.count({ where: { societeId } });
    expect(total).toBe(5);
  });

  it("accepte aussi un JSON { contenu }", async () => {
    await prisma.fluxBancaire.deleteMany({ where: { societeId } });
    const r = await request(app).post("/api/v1/flux/import-csv").set("Authorization", `Bearer ${token}`).send({ contenu: FIXTURE });
    expect(r.status).toBe(201);
    expect(r.body.importes).toBe(5);
  });

  it("rejette un CSV illisible (422)", async () => {
    const r = await request(app).post("/api/v1/flux/import-csv").set("Authorization", `Bearer ${token}`).set("Content-Type", "text/csv").send("a;b;c\n1;2;3\n");
    expect(r.status).toBe(422);
  });

  it("les flux importés sont listés via GET /api/v1/flux avec le bon signe de montant", async () => {
    const r = await request(app).get("/api/v1/flux?statut=A_AFFECTER").set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.body.flux).toHaveLength(5);
    const virement = r.body.flux.find((f: any) => f.libelle.includes("Client Exemple C"));
    expect(virement.montant).toBeCloseTo(1500, 5);
    const prel = r.body.flux.find((f: any) => f.libelle.includes("Fournisseur Exemple A"));
    expect(prel.montant).toBeCloseTo(-120.5, 5);
    expect(prel.reference).toBe("00000000-0000-4000-8000-000000000001");
    expect(prel.pieceNom).toContain(".pdf");
  });

  it("isolation multi-sociétés : la société B ne voit pas les flux de la société A", async () => {
    const r = await request(app).get("/api/v1/flux").set("Authorization", `Bearer ${tokenAutreSociete}`);
    expect(r.status).toBe(200);
    expect(r.body.flux).toHaveLength(0);
  });
});
