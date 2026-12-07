import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// BAN-11/15 : import manuel de l'export comptable annualisé (CSV, OFX, QIF) via l'encart
// « Export comptable généré par l'application bancaire ».
// BAN-13/14 : encarts glisser-déposer « Factures » et « Relevés bancaires » (pièces catégorisées).

let token = "";
let socle: { societeId: number; userId: number };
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

// En-tête CDC 24 colonnes, séparateur « ; » (format canonique banque FR)
const ENTETE_CDC_TEST = [
  "Transaction ID", "Date de la valeur", "Date d'opération", "IBAN", "Type de transaction",
  "Transaction personnelle", "Category", "Débit", "Crédit", "Solde mouvement", "Solde bancaire",
  "Libellé", "Nom de la contrepartie", "Montant HT", "Montant de TVA total", "Montant de TVA 20%",
  "Montant de TVA 10%", "Montant de TVA 8.50%", "Montant de TVA 5.50%", "Montant de TVA 2.10%",
  "Montant de TVA personnalisé", "Pièces", "Date d'ajout pièces", "Commentaire",
].join(";");

const CSV_EXPORT = [
  'Transaction ID;Date de la valeur;IBAN;Débit;Crédit;Libellé',
  '"TEXP-CSV-1";"10/11/2026";"FR76TEXP00000000000000000000";"9,99";"0,00";"Abonnement service test"',
  '"TEXP-CSV-2";"12/11/2026";"FR76TEXP00000000000000000000";"0,00";"300,00";"Virement entrant test"',
].join("\n");

beforeAll(async () => {
  socle = await assurerSocleTest();
  token = await loginTest();
  await prisma.fluxBancaire.deleteMany({ where: { OR: [{ reference: { startsWith: "TEXP" } }, { compteIban: { contains: "TEXP" } }, { compteIban: { contains: "FR760000000000" } }] } });
  await prisma.piece.deleteMany({ where: { nom: { startsWith: "TEXP-" } } });
});

afterAll(async () => {
  await prisma.piece.deleteMany({ where: { nom: { startsWith: "TEXP-" } } });
  await prisma.fluxBancaire.deleteMany({ where: { OR: [{ reference: { startsWith: "TEXP" } }, { compteIban: { contains: "TEXP" } }, { compteIban: { contains: "FR760000000000" } }] } });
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

describe("BAN-11 — Export conforme au CDC (24 colonnes type banque FR, séparateur tabulation)", () => {
  // En-tête CDC exact ; données anonymisées (jamais de données bancaires réelles en test).
  const ENTETE_CDC = [
    "Transaction ID", "Date de la valeur", "Date d'opération", "IBAN", "Type de transaction",
    "Transaction personnelle", "Category", "Débit", "Crédit", "Solde mouvement", "Solde bancaire",
    "Libellé", "Nom de la contrepartie", "Montant HT", "Montant de TVA total", "Montant de TVA 20%",
    "Montant de TVA 10%", "Montant de TVA 8.50%", "Montant de TVA 5.50%", "Montant de TVA 2.10%",
    "Montant de TVA personnalisé", "Pièces", "Date d'ajout pièces", "Commentaire",
  ].join("\t");
  const LIGNES_CDC = [
    ["TEXP-CDC-1", "05/11/2026", "05/11/2026", "FR7600000000000000000000000", "Prélèvement", "Non", "DEFAULT", "6,65", "0,00", "-6,65", "1768,52", "Prélèvement test - ref 001", "Tiers Test A", "6,65", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "", "", ""].join("\t"),
    ["TEXP-CDC-2", "12/11/2026", "11/11/2026", "FR7600000000000000000000000", "Carte", "Non", "Logiciels", "172,68", "0,00", "-172,68", "676,16", "MISTRAL.AI", "MISTRAL.AI", "143,90", "28,78", "28,78", "0,00", "0,00", "0,00", "0,00", "0,00", "ACH_2026-11-12_test_f3714816.pdf", "11/11/2026", ""].join("\t"),
    ["TEXP-CDC-3", "23/11/2026", "21/11/2026", "FR7600000000000000000000000", "Carte", "Non", "Services publics", "9,33", "0,00", "-9,33", "537,23", "LAPOSTE L789280", "LAPOSTE L789280", "9,33", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "ACH_2026-11-23_test_ad54533a.jpg", "21/11/2026", ""].join("\t"),
  ];

  it("importe un CSV tabulé à l'en-tête CDC complet, avec nom de pièce (colonne Pièces)", async () => {
    const csv = [ENTETE_CDC, ...LIGNES_CDC].join("\n");
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=BANQUE_2026-11-01_2026-11-30.csv")
      .set(H())
      .set("Content-Type", "text/csv")
      .send(Buffer.from(csv, "utf8"));
    expect(r.status).toBe(201);
    expect(r.body.format).toBe("CSV");
    expect(r.body.importes).toBe(3);
    expect(r.body.erreurs).toEqual([]);
    const f2 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TEXP-CDC-2" } });
    expect(f2.montant).toBe(-172.68);
    expect(f2.compteIban).toBe("FR7600000000000000000000000");
    expect(f2.pieceNom).toBe("ACH_2026-11-12_test_f3714816.pdf");
    const f3 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TEXP-CDC-3" } });
    expect(f3.date).toBe("23/11/2026");
    expect(f3.pieceNom).toBe("ACH_2026-11-23_test_ad54533a.jpg");
  });

  it("lit les caractères spéciaux côté serveur : CSV « ; » canonique avec tabulation et accents dans un libellé entre guillemets", async () => {
    const ligne = [
      "TEXP-CDC-4", "26/11/2026", "26/11/2026", "FR7600000000000000000000000", "Carte", "Non", "DEFAULT",
      "25,00", "0,00", "-25,00", "512,23", '"Paiement; test\tavec tab — éèê ÇA"', "Tiers Test B", "25,00",
      "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "", "", "",
    ].join(";");
    const csv = [ENTETE_CDC.replace(/\t/g, ";"), ligne].join("\n");
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=BANQUE_2026-11-01_2026-11-30.csv")
      .set(H())
      .set("Content-Type", "text/csv; charset=utf-8")
      .send(Buffer.from(csv, "utf8"));
    expect(r.status).toBe(201);
    expect(r.body.importes).toBe(1);
    const f = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TEXP-CDC-4" } });
    expect(f.libelle).toBe("Paiement; test\tavec tab — éèê ÇA");
    expect(f.montant).toBe(-25);
  });

  it("importe le même export encodé en Windows-1252 (accents en 0xE9, ex. « Débit »)", async () => {
    const lignesCp = LIGNES_CDC.map((l) =>
      l.replace("TEXP-CDC-", "TEXP-CP1252-").replace("6,65", "6,66").replace("172,68", "173,68").replace("9,33", "9,34")
    );
    const csv = [ENTETE_CDC, ...lignesCp].join("\r\n");
    const r = await request(app)
      .post("/api/v1/banque/import-export?nom=BANQUE_2026-11-01_2026-11-30_cp1252.csv")
      .set(H())
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.from(csv, "latin1"));
    expect(r.status).toBe(201);
    expect(r.body.format).toBe("CSV");
    expect(r.body.importes).toBe(3);
    const f = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TEXP-CP1252-2" } });
    expect(f.libelle).toBe("MISTRAL.AI");
    expect(f.montant).toBe(-173.68);
  });
});

describe("BAN-16 — Contrôle anti-doublon contre les écritures déjà en base", () => {
  it("réextrait une ligne déjà présente en comptabilité (écriture 512) : conservée, non réimportée, message de résultat", async () => {
    const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
    const journal = await prisma.journal.findFirstOrThrow({ where: { societeId: ex.societeId, code: "BQ" } });
    const compte512 = await prisma.compte.findFirstOrThrow({ where: { exerciceId: ex.id, code: "512" } });
    // Écriture bancaire déjà saisie pour le 05/11/2026, débit 6,66 au compte 512 (ex. saisie des 6 premiers mois)
    const ecriture = await prisma.ecriture.create({
      data: {
        exerciceId: ex.id, journalId: journal.id, numero: "TEXP-ECR", date: "05/11/2026",
        libelle: "Prélèvement déjà comptabilisé", origine: "BANQUE", statut: "VALIDEE",
        lignes: { create: [{ compteId: compte512.id, libelle: "Banque", debit: 6.66, credit: 0 }] },
      },
    });
    try {
      const entete = ENTETE_CDC_TEST;
      const lignes = [
        ["TEXP-ECR-1", "05/11/2026", "05/11/2026", "FR7600000000000000000000000", "Prélèvement", "Non", "DEFAULT", "6,66", "0,00", "-6,66", "100,00", "Prélèvement réextrait novembre", "Tiers Test A", "6,66", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "", "", ""].join(";"),
        ["TEXP-ECR-2", "27/11/2026", "27/11/2026", "FR7600000000000000000000000", "Virement", "Non", "DEFAULT", "0,00", "10,00", "10,00", "110,00", "Virement nouveau novembre", "Tiers Test B", "10,00", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "0,00", "", "", ""].join(";"),
      ];
      const r = await request(app)
        .post("/api/v1/banque/import-export?nom=BANQUE_2026-11-01_2026-11-30.csv")
        .set(H())
        .set("Content-Type", "text/csv; charset=utf-8")
        .send(Buffer.from([entete, ...lignes].join("\n"), "utf8"));
      expect(r.status).toBe(201);
      expect(r.body.importes).toBe(1); // seule la ligne nouvelle est ajoutée
      expect(r.body.dejaEnComptabilite).toBe(1); // la ligne déjà en écriture est conservée, non réimportée
      expect(r.body.doublons).toBe(0);
      expect(r.body.message).toMatch(/1 ligne\(s\) nouvelle/);
      expect(r.body.message).toMatch(/déjà présente\(s\) en comptabilité/);
      const existe = await prisma.fluxBancaire.findFirst({ where: { reference: "TEXP-ECR-1" } });
      expect(existe).toBeNull();
      const nouveau = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TEXP-ECR-2" } });
      expect(nouveau.montant).toBe(10);
    } finally {
      await prisma.ligneEcriture.deleteMany({ where: { ecritureId: ecriture.id } });
      await prisma.ecriture.delete({ where: { id: ecriture.id } });
    }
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
