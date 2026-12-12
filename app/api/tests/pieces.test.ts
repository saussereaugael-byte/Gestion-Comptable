import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import * as fs from "fs";
import * as path from "path";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { dossierPieces, cheminAbsolu, texteDepuisPdf } from "../src/services/pieces.service";

const prisma = new PrismaClient();

// AFF-06/08/11 + BAN-08/12 : dépôt de justificatifs (un ou N documents),
// détection de doublon par empreinte SHA-256, rattachement flux/écriture.

let token = "";
let tokenAutre = "";
let exerciceId = 0;
let fluxId = 0;
let pieceId = 0;
let autreSocieteId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HA = () => ({ Authorization: `Bearer ${tokenAutre}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } })).id;
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TP" } } });
  await request(app).post("/api/v1/flux/import").set(H()).send([
    { date: "06/12/2026", libelle: "PRLV TESTPIECE", montant: -42, reference: "TP1" },
  ]);
  fluxId = (await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TP1" } })).id;

  // société B pour le test d'isolation
  const s = await prisma.societe.create({
    data: { denomination: "Société B Pièces", siren: "222222222", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  const argon2 = (await import("argon2")).default;
  await prisma.utilisateur.create({
    data: { email: "pieces-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", societeId: s.id },
  });
  tokenAutre = (await request(app).post("/api/v1/auth/login").send({ email: "pieces-b@compta.local", password: "autre1234" })).body.token;
});

afterAll(async () => {
  await prisma.piece.deleteMany({ where: { OR: [{ societeId: autreSocieteId }, { flux: { reference: { startsWith: "TP" } } }] } }).catch(() => undefined);
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TP" } } });
  await prisma.utilisateur.deleteMany({ where: { email: "pieces-b@compta.local" } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Dépôt de pièces justificatives", () => {
  it("dépose un document texte rattaché à un flux bancaire (201, empreinte SHA-256, texte extrait)", async () => {
    const contenu = Buffer.from("Tableau d'amortissement\nJanvier principal 800,00 interets 200,00\n", "utf8");
    const r = await request(app)
      .post(`/api/v1/pieces?nom=tableau_amortissement.txt&fluxId=${fluxId}`)
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(r.status).toBe(201);
    expect(r.body.piece.empreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(r.body.piece.fluxId).toBe(fluxId);
    pieceId = r.body.piece.id;
    const p = await prisma.piece.findUniqueOrThrow({ where: { id: pieceId } });
    expect(p.texteExtrait).toContain("Janvier");
    expect(p.chemin).toBeTruthy();
    expect(fs.existsSync(path.join(dossierPieces(), p.chemin!))).toBe(true);
  });

  it("refuse un doublon (même contenu) avec 409 DOUBLON", async () => {
    const contenu = Buffer.from("Tableau d'amortissement\nJanvier principal 800,00 interets 200,00\n", "utf8");
    const r = await request(app)
      .post(`/api/v1/pieces?nom=copie.txt&fluxId=${fluxId}`)
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe("DOUBLON");
    expect(r.body.piece.id).toBe(pieceId);
  });

  it("exige fluxId ou ecritureId (400 sinon) et un contenu non vide", async () => {
    const r1 = await request(app).post("/api/v1/pieces?nom=x.txt").set(H()).set("Content-Type", "text/plain").send("abc");
    expect(r1.status).toBe(400);
    const r2 = await request(app).post(`/api/v1/pieces?nom=x.txt&fluxId=${fluxId}`).set(H()).set("Content-Type", "text/plain").send("");
    expect(r2.status).toBe(400);
  });

  it("refuse le dépôt sur le flux d'une autre société (422) et l'accès cross-société (404)", async () => {
    const r = await request(app)
      .post(`/api/v1/pieces?nom=x.txt&fluxId=${fluxId}`)
      .set(HA())
      .set("Content-Type", "text/plain")
      .send("contenu-societe-b");
    expect(r.status).toBe(422);
    const g = await request(app).get(`/api/v1/pieces/${pieceId}`).set(HA());
    expect(g.status).toBe(404);
  });

  it("liste les pièces d'un flux et lit les métadonnées + texte extrait", async () => {
    const l = await request(app).get(`/api/v1/pieces?fluxId=${fluxId}`).set(H());
    expect(l.status).toBe(200);
    expect(l.body.pieces.map((p: any) => p.id)).toContain(pieceId);
    const g = await request(app).get(`/api/v1/pieces/${pieceId}`).set(H());
    expect(g.status).toBe(200);
    expect(g.body.piece.texteExtrait).toContain("principal 800,00");
  });

  it("télécharge le fichier déposé (contenu identique)", async () => {
    const r = await request(app).get(`/api/v1/pieces/${pieceId}/fichier`).set(H());
    expect(r.status).toBe(200);
    expect(r.text).toContain("Tableau d'amortissement");
  });

  it("rattache la pièce à une écriture (puis la détache du flux)", async () => {
    const c = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId,
      journalCode: "OD",
      date: "06/12/2026",
      libelle: "Écriture pour pièce",
      lignes: [
        { compteCode: "6226", libelle: "x", debit: 10, credit: 0 },
        { compteCode: "512", libelle: "y", debit: 0, credit: 10 },
      ],
    });
    expect(c.status).toBe(201);
    const ecritureId = c.body.ecriture.id;
    const r = await request(app).post(`/api/v1/pieces/${pieceId}/rattacher`).set(H()).send({ ecritureId, fluxId: null });
    expect(r.status).toBe(200);
    expect(r.body.piece.ecritureId).toBe(ecritureId);
    const l = await request(app).get(`/api/v1/pieces?ecritureId=${ecritureId}`).set(H());
    expect(l.body.pieces.map((p: any) => p.id)).toContain(pieceId);
  });

  it("supprime une pièce (ligne + fichier) — rôle CLOTURE requis", async () => {
    const p = await prisma.piece.findUniqueOrThrow({ where: { id: pieceId } });
    const abs = cheminAbsolu(p)!;
    const r = await request(app).delete(`/api/v1/pieces/${pieceId}`).set(H());
    expect(r.status).toBe(200);
    expect(fs.existsSync(abs)).toBe(false);
    const g = await request(app).get(`/api/v1/pieces/${pieceId}`).set(H());
    expect(g.status).toBe(404);
  });
});

describe("Extraction texte PDF (exports Shine : chaînes hex + CMap ToUnicode)", () => {
  it("décode un PDF avec texte en <hex> Tj via sa table ToUnicode", () => {
    const { deflateSync } = require("zlib");
    // CMap ToUnicode : codes 0001..0005 -> "Factu"
    const cmap = `/CIDInit /ProcSet findresource begin
12 dict begin
begincmap
/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Suppl 0 >> def
/CMapName /Adobe-Identity-UCS def
/CMapType 2 def
1 begincodespacerange
<0000> <FFFF>
endcodespacerange
5 beginbfchar
<0001> <0046>
<0002> <0061>
<0003> <0063>
<0004> <0074>
<0005> <0075>
endbfchar
endcmap
CMapName currentdict /CMap defineresource pop
end
end`;
    // contenu : <00010002000300040005> Tj  puis une ligne avec montant
    const content = `BT /F1 12 Tf <00010002000300040005> Tj ET
BT /F1 12 Tf (Facture N 20261116 - Total 9,00 EUR) Tj ET`;
    const pdf = `%PDF-1.7
1 0 obj << /Type /Catalog >> endobj
2 0 obj << /Length ${cmap.length} /Filter /FlateDecode >> stream
${cmap}
endstream endobj
3 0 obj << /Length ${content.length} /Filter /FlateDecode >> stream
${content}
endstream endobj
trailer << /Root 1 0 R >>
%%EOF`;
    // compresser les streams comme un vrai PDF
    const zlib = require("zlib");
    const parts = pdf.split("stream\n");
    const rebuilt = "%PDF-1.7\n1 0 obj << /Filter /FlateDecode >> stream\n" +
      zlib.deflateSync(Buffer.from(cmap, "latin1")).toString("latin1") + "\nendstream endobj\n" +
      "2 0 obj << /Filter /FlateDecode >> stream\n" +
      zlib.deflateSync(Buffer.from(content, "latin1")).toString("latin1") + "\nendstream endobj\n%%EOF";
    const buf = Buffer.from(rebuilt, "latin1");
    const texte = texteDepuisPdf(buf);
    expect(texte).not.toBeNull();
    expect(texte).toContain("Factu"); // décodé via ToUnicode
    expect(texte).toContain("9,00");  // chaîne littérale classique
  });
});
