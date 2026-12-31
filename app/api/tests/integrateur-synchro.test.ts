// P1 lot 3 (STD §9.6, SFD §6.5 BAN-19…22, RG10, BAN-16/18, BAN-07) : synchronisation
// des écritures via l'intégrateur universel — GET /accounts/{referenceExterne}/transactions
// → normalisation LigneCsvBancaire[] → persisterLignesBancaires (anti-doublon BAN-16)
// → rattacherVirementsInternes (BAN-07), filtre année BAN-18, gardes RG10
// (referenceExterne requis, connexion ACTIF), multi-sociétés.
// Écrit AVANT le code : échoue tant que synchroniserViaIntegrateur et la route
// POST /connexions-bancaires/integrateur/synchroniser n'existent pas.
// fetch mocké (vi.stubGlobal) — aucun appel réseau réel.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { chiffrer } from "../src/chiffrement";
import { assurerSocleTest, loginTest } from "./helpers";
import { synchroniserViaIntegrateur } from "../src/services/integrateur.service";

const prisma = new PrismaClient();
let token = "";
let societeId = 0;
let userId = 0;
let connexionId = 0;
let connexionAutreSocieteId = 0;
let societeAutreId = 0;
const H = () => ({ Authorization: `Bearer ${token}` });

const URL_API = "https://integrateur.test";
const REF_COMPTE = "acc-synchro-1";
const BANQUE_TEST = "BT-SYNCHRO";

// Montants « impairs » pour éviter toute collision d'empreinte avec les autres fichiers
// de tests partageant test.db (clesEcrituresBanque / empreinteDoublon).
const TX = [
  { id: "TX-SYNCHRO-2025-1", bookingDate: "2025-03-15", amount: "-137.29", creditDebitIndicator: "DBIT", remittanceInformation: "PRLV TEST SYNCHRO 2025" },
  { id: "TX-SYNCHRO-2026-1", bookingDate: "2026-11-05", amount: "54.13", creditDebitIndicator: "DBIT", remittanceInformation: "CARTE TEST SYNCHRO 2026" },
  { id: "TX-SYNCHRO-2026-2", bookingDate: "2026-11-06", amount: "1742.55", creditDebitIndicator: "CRDT", remittanceInformation: "VIR ENTRANT TEST SYNCHRO 2026" },
];
const TX_VIREMENT = [
  { id: "TX-SYNCHRO-V1", bookingDate: "2026-02-03", amount: "213.47", creditDebitIndicator: "DBIT", remittanceInformation: "VIREMENT INTERNE TEST A" },
  { id: "TX-SYNCHRO-V2", bookingDate: "2026-02-03", amount: "213.47", creditDebitIndicator: "CRDT", remittanceInformation: "VIREMENT INTERNE TEST B" },
];

function jsonRes(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

function mockFetchSynchro(transactions: any[]) {
  const urls: string[] = [];
  const fn = vi.fn(async (url: string) => {
    urls.push(String(url));
    const u = String(url);
    if (u.startsWith(`${URL_API}/accounts/${REF_COMPTE}/transactions`)) return jsonRes({ transactions });
    return jsonRes({}, 404);
  });
  return { fn, urls };
}

async function nettoyerFlux() {
  await prisma.fluxBancaire.deleteMany({ where: { societeId, reference: { startsWith: "TX-SYNCHRO" } } });
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  userId = socle.userId;
  token = await loginTest();
  await nettoyerFlux();
  await prisma.connexionBanque.deleteMany({ where: { societeId, banque: { startsWith: "BT-SYNCHRO" } } });
  await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
  await prisma.cleApi.create({
    data: { societeId, service: "BANQUE_INTEGRATEUR", valeurChiffree: chiffrer(JSON.stringify({ urlApi: URL_API, cleApi: "cle-synchro" })) },
  });
  // Connexion intégrateur ACTIVE avec referenceExterne (issue d'un consentement finalisé, lot 2)
  const c = await prisma.connexionBanque.create({
    data: {
      societeId, banque: BANQUE_TEST, compteIban: "FR76SYNCHRO01",
      consentementDu: "01/01/2026", consentementExpireLe: "01/04/2026",
      statut: "ACTIF", referenceExterne: REF_COMPTE, actif: true,
    },
  });
  connexionId = c.id;
  // Connexion d'une AUTRE société (multi-sociétés)
  const autre = await prisma.societe.create({
    data: { denomination: "Societe Autre Test", siren: "000000002", formeJuridique: "SCI", typeSociete: "SCI", regimeFiscal: "IS", regimeTva: "REEL_NORMAL", dateOuvertureExercice: "01/01/2026" },
  });
  societeAutreId = autre.id;
  const cAutre = await prisma.connexionBanque.create({
    data: {
      societeId: societeAutreId, banque: "BT-SYNCHRO-AUTRE", compteIban: "FR76AUTRE01",
      consentementDu: "01/01/2026", consentementExpireLe: "01/04/2026",
      statut: "ACTIF", referenceExterne: REF_COMPTE, actif: true,
    },
  });
  connexionAutreSocieteId = cAutre.id;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await nettoyerFlux();
  await prisma.connexionBanque.deleteMany({ where: { banque: { startsWith: "BT-SYNCHRO" } } });
  await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
  await prisma.societe.delete({ where: { id: societeAutreId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("P1 lot 3 — synchronisation via intégrateur (RG10, BAN-16/18, BAN-07)", () => {
  it("POST .../integrateur/synchroniser exige une authentification (401) et connexionId (400)", async () => {
    const r401 = await request(app).post("/api/v1/connexions-bancaires/integrateur/synchroniser").send({ connexionId });
    expect(r401.status).toBe(401);
    const r400 = await request(app).post("/api/v1/connexions-bancaires/integrateur/synchroniser").set(H()).send({});
    expect(r400.status).toBe(400);
    expect(r400.body.code).toBe("BAD_REQUEST");
  });

  it("refuse une connexion inexistante ou appartenant à une autre société (404, multi-sociétés)", async () => {
    await expect(synchroniserViaIntegrateur(societeId, 999999, userId)).rejects.toMatchObject({ status: 404 });
    await expect(synchroniserViaIntegrateur(societeId, connexionAutreSocieteId, userId)).rejects.toMatchObject({ status: 404 });
  });

  it("gardes RG10 : sans referenceExterne ou connexion non ACTIF → 422 explicite", async () => {
    // connexion native (type Qonto/Shine) : ACTIF mais sans referenceExterne
    const native = await prisma.connexionBanque.create({
      data: { societeId, banque: "BT-SYNCHRO-NATIVE", compteIban: "FR76NATIVE01", consentementDu: "01/01/2026", consentementExpireLe: "01/04/2026", statut: "ACTIF" },
    });
    // connexion intégrateur expirée : referenceExterne présente mais statut EXPIRE
    const expiree = await prisma.connexionBanque.create({
      data: { societeId, banque: "BT-SYNCHRO-EXPIREE", compteIban: "FR76EXPIREE1", consentementDu: "01/01/2025", consentementExpireLe: "01/04/2025", statut: "EXPIRE", referenceExterne: REF_COMPTE },
    });
    try {
      await expect(synchroniserViaIntegrateur(societeId, native.id, userId)).rejects.toMatchObject({ status: 422, code: "SYNCHRO_SANS_REFERENCE_EXTERNE" });
      await expect(synchroniserViaIntegrateur(societeId, expiree.id, userId)).rejects.toMatchObject({ status: 422, code: "CONNEXION_NON_ACTIVE" });
    } finally {
      await prisma.connexionBanque.deleteMany({ where: { id: { in: [native.id, expiree.id] } } });
    }
  });

  it("synchronise les transactions : date JJ/MM/AAAA, montant signé (négatif = débit), reference, dernierRafraichissement", async () => {
    await nettoyerFlux();
    vi.stubGlobal("fetch", mockFetchSynchro(TX).fn);
    const r = await synchroniserViaIntegrateur(societeId, connexionId, userId);
    expect(r.mode).toBe("INTEGRATEUR");
    expect(r.importes).toBe(3);
    expect(r.doublons).toBe(0);
    const flux = await prisma.fluxBancaire.findMany({ where: { societeId, reference: { startsWith: "TX-SYNCHRO" } } });
    expect(flux).toHaveLength(3);
    const f1 = flux.find((f) => f.reference === "TX-SYNCHRO-2026-1")!;
    expect(f1.date).toBe("05/11/2026"); // AAAA-MM-JJ → JJ/MM/AAAA
    expect(f1.montant).toBeCloseTo(-54.13, 2); // DBIT → négatif (débit)
    expect(f1.libelle).toBe("CARTE TEST SYNCHRO 2026");
    expect(f1.compteIban).toBe("FR76SYNCHRO01"); // repli sur l'IBAN de la connexion
    expect(f1.statut).toBe("A_AFFECTER");
    const f2 = flux.find((f) => f.reference === "TX-SYNCHRO-2026-2")!;
    expect(f2.montant).toBeCloseTo(1742.55, 2); // CRDT → positif (crédit)
    const connexion = await prisma.connexionBanque.findUnique({ where: { id: connexionId } });
    expect(connexion!.dernierRafraichissement).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
  });

  it("anti-doublon BAN-16 : une seconde synchronisation ne réimporte rien", async () => {
    // (les flux du test précédent sont encore en base)
    vi.stubGlobal("fetch", mockFetchSynchro(TX).fn);
    const r = await synchroniserViaIntegrateur(societeId, connexionId, userId);
    expect(r.importes).toBe(0);
    expect(r.doublons).toBe(3);
    const flux = await prisma.fluxBancaire.findMany({ where: { societeId, reference: { startsWith: "TX-SYNCHRO" } } });
    expect(flux).toHaveLength(3);
  });

  it("filtre année BAN-18 : params date_from/date_to + filtre applicatif, seuls les flux de l'année demandée", async () => {
    await nettoyerFlux();
    const { fn, urls } = mockFetchSynchro(TX);
    vi.stubGlobal("fetch", fn);
    const r = await synchroniserViaIntegrateur(societeId, connexionId, userId, 2026);
    expect(r.annee).toBe(2026);
    expect(r.importes).toBe(2); // la transaction 2025 est écartée
    expect(urls[0]).toContain("date_from=2026-01-01");
    expect(urls[0]).toContain("date_to=2026-12-31");
    const flux = await prisma.fluxBancaire.findMany({ where: { societeId, reference: { startsWith: "TX-SYNCHRO" } } });
    expect(flux.map((f) => f.reference).sort()).toEqual(["TX-SYNCHRO-2026-1", "TX-SYNCHRO-2026-2"]);
  });

  it("virements internes BAN-07 : paire opposée même date rattachée par lienInterneId", async () => {
    await nettoyerFlux();
    vi.stubGlobal("fetch", mockFetchSynchro(TX_VIREMENT).fn);
    const r = await synchroniserViaIntegrateur(societeId, connexionId, userId);
    expect(r.importes).toBe(2);
    expect(r.virementsInternes).toBe(1);
    const v1 = await prisma.fluxBancaire.findFirst({ where: { societeId, reference: "TX-SYNCHRO-V1" } });
    const v2 = await prisma.fluxBancaire.findFirst({ where: { societeId, reference: "TX-SYNCHRO-V2" } });
    expect(v1!.lienInterneId).toBe(v2!.id);
    expect(v2!.lienInterneId).toBe(v1!.id);
  });

  it("route POST .../integrateur/synchroniser de bout en bout (200) et 404 pour une connexion d'une autre société", async () => {
    await nettoyerFlux();
    vi.stubGlobal("fetch", mockFetchSynchro(TX).fn);
    const r = await request(app)
      .post("/api/v1/connexions-bancaires/integrateur/synchroniser")
      .set(H())
      .send({ connexionId, annee: 2026 });
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe("INTEGRATEUR");
    expect(r.body.importes).toBe(2);
    const r404 = await request(app)
      .post("/api/v1/connexions-bancaires/integrateur/synchroniser")
      .set(H())
      .send({ connexionId: connexionAutreSocieteId });
    expect(r404.status).toBe(404);
  });
});
