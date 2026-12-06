import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// BAN-11/15 : import manuel de l'export comptable annualisé (CSV, OFX, QIF) via l'encart
// « Export comptable généré par l'application bancaire ».
// BAN-13/14 : encarts glisser-déposer « Factures » et « Relevés bancaires » (pièces catégorisées).

let token = "";
const H = () => ({ Authorization: `Bearer ${token}` });

const OFX = [
  "OFXHEADER:100",
  "DATA:OFXSGML",
  "VERSION:102",
  "<OFX>",
  "<BANKMSGSRSV1><STMTTRNRS><STMTRS>",
  "<BANKACCTFROM><BANKID>TESTBANK<ACCTID>FR76TEXP00000000000000000000",
  "<BANKTRANLIST>",
  "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261105<TRNAMT>-120,50<FITID>TEXP-OFX-1<NAME>FOURNISSEUR TEST A<MEMO>Prélèvement fournisseur test",
  "<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261106<TRNAMT>1500.00<FITID>TEXP-OFX-2<NAME>CLIENT TEST B<MEMO>Virement entrant client test",
  "<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261106<TRNAMT>-500,00<FITID>TEXP-OFX-3<MEMO>Virement interne sortant",
  "<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261106<TRNAMT>500,00<FITID>TEXP-OFX-4<MEMO>Virement interne entrant",
  "</BANKTRANLIST>",
  "</STMTRS></STMTTRNRS></BANKMSGSRSV1>",
  "</OFX>",
].join("\r\n");

const QIF = [
  "!Type:Bank",
  "!Account:Compte test FR76TEXP00000000000000000000",
  "D11/7/2026",
  "T-42,90",
  "PFournisseur Test C",
  "MPaiement carte fournisseur test",
  "NTEXP-QIF-1",
  "^",
  "D11/9/'26",
  "T2500.00",
  "PClient Test D",
  "MVirement entrant client test",
  "^",
].join("\n");

const CSV_EXPORT = [
  'Transaction ID;Date de la valeur;IBAN;Débit;Crédit;Libellé',
  '"TEXP-CSV-1";"10/11/2026";"FR76TEXP00000000000000000000";"9,99";"0,00";"Abonnement service test"',
  '"TEXP-CSV-2";"12/11/2026";"FR76TEXP00000000000000000000";"0,00";"300,00";"Virement entrant test"',
].join("\n");

beforeAll(async () => {
  token = (await request(app).post("/api/v1/auth/login").send({ email: "demo@compta.local", password: "demo1234" })).body.token;
  await prisma.fluxBancaire.deleteMany({ where: { OR: [{ reference: { startsWith: "TEXP" } }, { compteIban: { contains: "TEXP" } }] } });
  await prisma.piece.deleteMany({ where: { nom: { startsWith: "TEXP-" } } });
});

afterAll(async () => {
  await prisma.piece.deleteMany({ where: { nom: { startsWith: "TEXP-" } } });
  await prisma.fluxBancaire.deleteMany({ where: { OR: [{ reference: { startsWith: "TEXP" } }, { compteIban: { contains: "TEXP" } }] } });
  await prisma.$disconnect();
});

describe("BAN-11 — Import de l'export comptable (CSV / OFX / QIF)", () => {
  it("importe un export OFX déposé en fichier (détection par extension), avec virements internes détectés", async () => {
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=GAEL_ASEL_BANQUE_2026-11-01_2026-11-30.ofx")
      .set(H())
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from(OFX, "utf8"));
    expect(r.status).toBe(201);
    expect(r.body.format).toBe("OFX");
    expect(r.body.lignes).toBe(4);
    expect(r.body.importes).toBe(4);
    expect(r.body.doublons).toBe(0);
    expect(r.body.virementsInternes).toBeGreaterThanOrEqual(1);
    const f3 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TEXP-OFX-3" } });
    const f4 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TEXP-OFX-4" } });
    expect(f3.lienInterneId).toBe(f4.id);
    expect(f4.date).toBe("06/11/2026");
    expect(f4.montant).toBe(500);
  });

  it("ré importe le même export OFX : tous les flux sont des doublons", async () => {
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=export.ofx")
      .set(H())
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from(OFX, "utf8"));
    expect(r.status).toBe(201);
    expect(r.body.importes).toBe(0);
    expect(r.body.doublons).toBe(4);
  });

  it("importe un export QIF (détection par extension, dates M/D/YYYY et M/D/'YY)", async () => {
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=export.qif")
      .set(H())
      .set("Content-Type", "text/plain")
      .send(Buffer.from(QIF, "utf8"));
    expect(r.status).toBe(201);
    expect(r.body.format).toBe("QIF");
    expect(r.body.importes).toBe(2);
    const f1 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TEXP-QIF-1" } });
    expect(f1.date).toBe("07/11/2026");
    expect(f1.montant).toBe(-42.9);
    const f2 = await prisma.fluxBancaire.findFirstOrThrow({ where: { libelle: "Virement entrant client test", reference: null } });
    expect(f2.date).toBe("09/11/2026");
  });

  it("importe un export CSV Qonto-like déposé en fichier", async () => {
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=export.csv")
      .set(H())
      .set("Content-Type", "text/csv")
      .send(Buffer.from(CSV_EXPORT, "utf8"));
    expect(r.status).toBe(201);
    expect(r.body.format).toBe("CSV");
    expect(r.body.importes).toBe(2);
  });

  it("détecte le format OFX par le contenu quand l'extension est absente", async () => {
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=export_sans_extension")
      .set(H())
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from(OFX, "utf8"));
    expect(r.status).toBe(201);
    expect(r.body.format).toBe("OFX");
    expect(r.body.doublons).toBe(4);
  });

  it("rejette un format non reconnu (422)", async () => {
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=notes.txt")
      .set(H())
      .set("Content-Type", "text/plain")
      .send(Buffer.from("bonjour ceci n'est pas un export bancaire", "utf8"));
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/CSV, OFX ou QIF/);
  });
});

describe("BAN-13/14 — Dépôt catégorisé Factures / Relevés bancaires", () => {
  it("dépose une facture sans flux ni écriture (categorie=FACTURE)", async () => {
    const r = await request(app)
      .post("/api/v1/pieces?nom=TEXP-facture-001.pdf&categorie=FACTURE")
      .set(H())
      .set("Content-Type", "application/pdf")
      .send(Buffer.from("%PDF-1.4 facture test TEXP", "latin1"));
    expect(r.status).toBe(201);
    expect(r.body.piece.categorie).toBe("FACTURE");
    expect(r.body.piece.fluxId).toBeNull();
  });

  it("détecte le doublon par empreinte sur un relevé redéposé (409 DOUBLON)", async () => {
    const body = Buffer.from("%PDF-1.4 releve test TEXP", "latin1");
    const r1 = await request(app)
      .post("/api/v1/pieces?nom=TEXP-releve-11-2026.pdf&categorie=RELEVE")
      .set(H())
      .set("Content-Type", "application/pdf")
      .send(body);
    expect(r1.status).toBe(201);
    expect(r1.body.piece.categorie).toBe("RELEVE");
    const r2 = await request(app)
      .post("/api/v1/pieces?nom=TEXP-releve-11-2026-copie.pdf&categorie=RELEVE")
      .set(H())
      .set("Content-Type", "application/pdf")
      .send(body);
    expect(r2.status).toBe(409);
    expect(r2.body.code).toBe("DOUBLON");
  });

  it("exige fluxId, ecritureId ou categorie (400 sinon)", async () => {
    const r = await request(app)
      .post("/api/v1/pieces?nom=TEXP-sans-cible.pdf")
      .set(H())
      .set("Content-Type", "application/pdf")
      .send(Buffer.from("%PDF-1.4 test", "latin1"));
    expect(r.status).toBe(400);
  });

  it("filtre les pièces par categorie (GET /pieces?categorie=...)", async () => {
    const factures = await request(app).get("/api/v1/pieces?categorie=FACTURE").set(H());
    expect(factures.status).toBe(200);
    expect(factures.body.pieces.length).toBeGreaterThanOrEqual(1);
    expect(factures.body.pieces.every((p: any) => p.categorie === "FACTURE")).toBe(true);
    const releves = await request(app).get("/api/v1/pieces?categorie=RELEVE").set(H());
    expect(releves.body.pieces.length).toBeGreaterThanOrEqual(1);
    expect(releves.body.pieces.every((p: any) => p.categorie === "RELEVE")).toBe(true);
  });
});
