import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// Chantier 1 (docs/revue-chantiers.md) — FEC PieceRef / PieceDate.
// PieceRef = « PJ-<id> » (id zéro-complété 6) ; PieceDate = Piece.datePiece (JJ/MM/AAAA → AAAAMMJJ).
// Colonnes 9 et 10 du format officiel. Règle déterministe : pièce principale d'abord,
// sinon justificatif commun (id croissant) ; aucune pièce → colonnes vides.

let token = "";
let exerciceId = 0;
const H = () => ({ Authorization: `Bearer ${token}` });

async function creerEtValider(libelle: string): Promise<number> {
  const c = await request(app).post("/api/v1/ecritures").set(H()).send({
    exerciceId, journalCode: "OD", date: "10/12/2026", libelle, origine: "MANUELLE",
    lignes: [
      { compteCode: "6226", libelle: "Honoraires", debit: 100, credit: 0 },
      { compteCode: "512", libelle: "Banque", debit: 0, credit: 100 },
    ],
  });
  expect(c.status).toBe(201);
  const id = c.body.ecriture.id as number;
  const v = await request(app).post(`/api/v1/ecritures/${id}/valider`).set(H());
  expect(v.status).toBe(200);
  return id;
}

async function deposerPiece(ecritureId: number, nom: string, datePiece?: string): Promise<number> {
  const q = new URLSearchParams({ nom, ecritureId: String(ecritureId) });
  if (datePiece) q.set("datePiece", datePiece);
  const r = await request(app)
    .post(`/api/v1/pieces?${q.toString()}`)
    .set(H())
    .set("content-type", "text/plain")
    .send(Buffer.from(`contenu ${nom} ${Date.now()}`));
  expect(r.status).toBe(201);
  return r.body.piece.id as number;
}

/** Extrait les colonnes 9 (PieceRef) et 10 (PieceDate) de la ligne FEC de l'écriture. */
async function colonnesPieceFEC(numero: string): Promise<{ pieceRef: string; pieceDate: string }> {
  const r = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set(H());
  expect(r.status).toBe(200);
  const ligne = r.text.split("\r\n").find((l: string) => l.split("|")[2] === numero);
  expect(ligne).toBeDefined();
  const cols = ligne.split("|");
  expect(cols.length).toBe(18);
  return { pieceRef: cols[8], pieceDate: cols[9] };
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { societeId: socle.societeId, annee: 2026 } })).id;
}, 30000);

afterAll(async () => {
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: { libelle: { startsWith: "TEST-FEC-" } } } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: { libelle: { startsWith: "TEST-FEC-" } } }).catch(() => undefined);
  await prisma.piece.deleteMany({ where: { nom: { startsWith: "fec-" } } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Chantier 1 — FEC PieceRef / PieceDate", () => {
  it("pièce simple avec datePiece → PieceRef « PJ-<id> » et PieceDate AAAAMMJJ (colonnes 9-10)", async () => {
    const id = await creerEtValider("TEST-FEC-PIECE-SIMPLE");
    const numero = (await prisma.ecriture.findUniqueOrThrow({ where: { id } })).numero;
    const pieceId = await deposerPiece(id, "fec-simple.pdf", "15/12/2026");
    const { pieceRef, pieceDate } = await colonnesPieceFEC(numero);
    expect(pieceRef).toBe(`PJ-${String(pieceId).padStart(6, "0")}`);
    expect(pieceDate).toBe("20261215");
  });

  it("pièce sans datePiece → PieceRef renseignée, PieceDate vide", async () => {
    const id = await creerEtValider("TEST-FEC-SANS-DATE");
    const numero = (await prisma.ecriture.findUniqueOrThrow({ where: { id } })).numero;
    const pieceId = await deposerPiece(id, "fec-sans-date.pdf"); // pas de datePiece
    const { pieceRef, pieceDate } = await colonnesPieceFEC(numero);
    expect(pieceRef).toBe(`PJ-${String(pieceId).padStart(6, "0")}`);
    expect(pieceDate).toBe("");
  });

  it("écriture sans pièce → PieceRef et PieceDate vides (on n'invente pas de référence)", async () => {
    const id = await creerEtValider("TEST-FEC-SANS-PIECE");
    const numero = (await prisma.ecriture.findUniqueOrThrow({ where: { id } })).numero;
    const { pieceRef, pieceDate } = await colonnesPieceFEC(numero);
    expect(pieceRef).toBe("");
    expect(pieceDate).toBe("");
  });

  it("datePiece au format invalide → 400 à le dépôt", async () => {
    const id = await creerEtValider("TEST-FEC-DATE-INVALIDE");
    const r = await request(app)
      .post(`/api/v1/pieces?nom=fec-bad.pdf&ecritureId=${id}&datePiece=2026-12-15`)
      .set(H())
      .set("content-type", "text/plain")
      .send(Buffer.from("contenu"));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });
});
