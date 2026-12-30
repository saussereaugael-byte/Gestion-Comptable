import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import { deflateSync } from "zlib";
import { randomBytes } from "crypto";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { texteDepuisPdf } from "../src/services/pieces.service";

const prisma = new PrismaClient();

// Régression : un PDF contenant un stream FlateDecode qui se décompresse en dizaines
// de Mo (image/police embarquée, ex. avis de dividendes SOFIDY de 611 Ko → 34,8 Mo)
// faisait exploser la pile de backtracking V8 lors de l'extraction texte
// (RangeError "Maximum call stack size exceeded") et bloquait le dépôt (422).
// Bornes : stream ignoré au-delà de 8 Mo décompressés / 2 Mo de contenu texte.

let token = "";
let fluxId = 0;
const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TB" } } });
  await request(app).post("/api/v1/flux/import").set(H()).send([
    { date: "06/12/2026", libelle: "PRLV TESTBORNE", montant: -42, reference: "TB1" },
  ]);
  fluxId = (await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TB1" } })).id;
});

afterAll(async () => {
  await prisma.piece.deleteMany({ where: { flux: { reference: { startsWith: "TB" } } } }).catch(() => undefined);
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TB" } } });
  await prisma.$disconnect();
});

/** Construit un PDF avec un gros stream binaire compressé contenant des opérateurs texte. */
function pdfAvecGrosStream(tailleInflate: number): Buffer {
  const bin = randomBytes(tailleInflate);
  bin.write("BT [ (facture) -20 (2026) ] TJ ET", 1000, "latin1");
  bin.write("TJ", 5000, "latin1");
  const comp = deflateSync(bin, { level: 9 });
  return Buffer.concat([
    Buffer.from("%PDF-1.7\n<< /Filter /FlateDecode >>\nstream\n", "latin1"),
    comp,
    Buffer.from("\nendstream\n%%EOF", "latin1"),
  ]);
}

describe("PDF avec gros stream décompressé (borne anti stack overflow)", () => {
  it("texteDepuisPdf ne lève pas de RangeError sur un stream de 34 Mo", () => {
    const pdf = pdfAvecGrosStream(34 * 1024 * 1024);
    expect(() => texteDepuisPdf(pdf)).not.toThrow();
  });

  it("le dépôt d'un tel PDF réussit (201) au lieu de renvoyer 422", async () => {
    const pdf = pdfAvecGrosStream(12 * 1024 * 1024); // > borne de 8 Mo : stream ignoré
    const r = await request(app)
      .post(`/api/v1/pieces?nom=${encodeURIComponent("avis-dividendes.pdf")}&fluxId=${fluxId}`)
      .set(H())
      .set("Content-Type", "application/pdf")
      .send(pdf);
    expect(r.status).toBe(201);
    expect(r.body.piece.empreinte).toMatch(/^[0-9a-f]{64}$/);
  });

  it("un PDF textuel normal extrait toujours son texte", () => {
    const contenu = "BT /F1 12 Tf (Facture 2026 montant 1 250,00 EUR) Tj ET\n";
    const pdf = Buffer.from("%PDF-1.4\nstream\n" + contenu + "endstream\n%%EOF", "latin1");
    const t = texteDepuisPdf(pdf);
    expect(t).toContain("Facture 2026");
  });
});
