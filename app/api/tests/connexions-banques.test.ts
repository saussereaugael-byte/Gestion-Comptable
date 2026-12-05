import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// Axe BAN-01/02/03/10 (CDC §2.5, SFD §6.5) : connexions bancaires RÉELLES
// attendues pour Qonto et Shine (open banking), multi-comptes, synchro manuelle,
// historique 90 jours, anti-doublon, SCA 90 j, identifiants chiffrés au repos.
// ECART-BAN-QONTO / ECART-BAN-SHINE : connexions réelles Qonto/Shine non encore livrées — tests skippés en attendant (convention ECART-xx).
// Les appels réseau banque sont mockés (vi.stubGlobal fetch) : aucun vrai
// identifiant ni aucune donnée bancaire réelle n'est utilisé.

let token = "";
let tokenSaisie = "";
let tokenAutreSociete = "";
let societeId = 0;
let autreSocieteId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });

// Fausses réponses banque (données fictives) ---------------------------------
const QONTO_ORG = { organization: { slug: "societe-test" } };
const QONTO_ACCOUNTS = {
  bank_accounts: [
    { id: 1001, iban: "FR7630001007940000000000000", name: "Compte courant", balance_cents: 123456 },
    { id: 1002, iban: "FR7630001007940000000000001", name: "Livret", balance_cents: 50000 },
  ],
};
const QONTO_TXS = {
  transactions: [
    { id: 9001, amount_cents: -12050, emitted_at: "2026-12-01T10:00:00Z", label: "PRLV FOURNISSEUR TEST", iban: "FR7630001007940000000000000" },
    { id: 9002, amount_cents: 150000, emitted_at: "2026-12-02T10:00:00Z", label: "VIR INST RECU CLIENT TEST", iban: "FR7630001007940000000000000" },
  ],
};
const SHINE_TOKEN = { access_token: "token-shine-fictif" };
const SHINE_ACCOUNTS = [
  { id: "acc-1", iban: "FR7630006000011234567890189", name: "Compte pro", balance: 1000.5 },
];
const SHINE_TXS = [
  { id: "tx-1", amount: -42.9, date: "2026-12-03", description: "CARTE FOURNISSEUR TEST", iban: "FR7630006000011234567890189" },
];

function mockFetchQonto(opts: { orgStatus?: number } = {}) {
  return vi.fn(async (url: string, init?: any) => {
    const u = String(url);
    const json = async (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (u.includes("api.qonto.com/2.0/organizations")) return json(QONTO_ORG, opts.orgStatus ?? 200);
    if (u.includes("api.qonto.com/2.0/bank_accounts")) return json(QONTO_ACCOUNTS);
    if (u.includes("api.qonto.com/2.0/transactions")) return json(QONTO_TXS);
    return json({}, 404);
  });
}

function mockFetchShine(opts: { tokenStatus?: number } = {}) {
  return vi.fn(async (url: string, init?: any) => {
    const u = String(url);
    const json = async (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (u.includes("api.shine.fr/oauth/token")) return json(SHINE_TOKEN, opts.tokenStatus ?? 200);
    if (u.includes("api.shine.fr/1.0/me")) return json({ id: "me" });
    if (u.includes("/1.0/accounts") && !u.includes("transactions")) return json(SHINE_ACCOUNTS);
    if (u.includes("transactions")) return json(SHINE_TXS);
    return json({}, 404);
  });
}

beforeAll(async () => {
  const login = await request(app).post("/api/v1/auth/login").send({ email: "demo@compta.local", password: "demo1234" });
  token = login.body.token;
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026 } });
  societeId = ex.societeId;
  const hash = await argon2.hash("saisie1234");
  await prisma.utilisateur.upsert({
    where: { email: "saisie-banques@compta.local" },
    update: { role: "SAISIE" },
    create: { email: "saisie-banques@compta.local", passwordHash: hash, role: "SAISIE", societeId },
  });
  tokenSaisie = (await request(app).post("/api/v1/auth/login").send({ email: "saisie-banques@compta.local", password: "saisie1234" })).body.token;
  const s = await prisma.societe.create({
    data: { denomination: "Société B Banques", siren: "333333333", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  const hash2 = await argon2.hash("autre1234");
  await prisma.utilisateur.create({ data: { email: "autre-banques@compta.local", passwordHash: hash2, role: "CLOTURE", societeId: s.id } });
  tokenAutreSociete = (await request(app).post("/api/v1/auth/login").send({ email: "autre-banques@compta.local", password: "autre1234" })).body.token;
  await prisma.cleApi.deleteMany({ where: { societeId, service: { startsWith: "BANQUE_" } } });
  await prisma.fluxBancaire.deleteMany({ where: { societeId } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await prisma.cleApi.deleteMany({ where: { service: { startsWith: "BANQUE_" } } });
  await prisma.fluxBancaire.deleteMany({ where: { societeId } });
  await prisma.utilisateur.deleteMany({ where: { societeId: autreSocieteId } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("BAN-01 — Fournisseurs de connexion bancaire supportés", () => {
  it.skip("GET /api/v1/connexions-bancaires liste Qonto et Shine (sans aucun secret)", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires").set(H());
    expect(r.status).toBe(200);
    const ids = r.body.fournisseurs.map((f: any) => f.id);
    expect(ids).toContain("QONTO");
    expect(ids).toContain("SHINE");
    // jamais de valeur d'identifiant en clair dans la réponse
    expect(JSON.stringify(r.body)).not.toContain("secret-fictif");
    expect(JSON.stringify(r.body)).not.toContain("cle-fictive");
  });

  it.skip("refuse sans token (401)", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires");
    expect(r.status).toBe(401);
  });
});

describe("BAN-02 / CFG-06 — Enregistrement chiffré des identifiants (Qonto, Shine)", () => {
  it.skip("PUT QONTO : rôle CLOTURE requis (SAISIE → 403)", async () => {
    const r = await request(app).put("/api/v1/connexions-bancaires/QONTO")
      .set("Authorization", `Bearer ${tokenSaisie}`)
      .send({ identifiants: { apiKey: "cle-fictive", secretKey: "secret-fictif" } });
    expect(r.status).toBe(403);
  });

  it.skip("PUT QONTO : fournisseur inconnu → 400/404", async () => {
    const r = await request(app).put("/api/v1/connexions-bancaires/BANQUE_INCONNUE").set(H())
      .send({ identifiants: { apiKey: "x" } });
    expect([400, 404]).toContain(r.status);
  });

  it.skip("PUT QONTO : identifiants stockés CHIFFRÉS au repos (AES-256-GCM, jamais en clair)", async () => {
    const r = await request(app).put("/api/v1/connexions-bancaires/QONTO").set(H())
      .send({ identifiants: { apiKey: "cle-fictive-qonto", secretKey: "secret-fictif-qonto" } });
    expect([200, 201]).toContain(r.status);
    const cle = await prisma.cleApi.findFirst({ where: { societeId, service: { startsWith: "BANQUE_" } } });
    expect(cle).toBeTruthy();
    expect(cle!.valeurChiffree.startsWith("v1:")).toBe(true); // format AES-256-GCM
    expect(cle!.valeurChiffree).not.toContain("cle-fictive-qonto");
    expect(cle!.valeurChiffree).not.toContain("secret-fictif-qonto");
    // la réponse ne renvoie pas les secrets
    expect(JSON.stringify(r.body)).not.toContain("secret-fictif-qonto");
  });

  it.skip("PUT SHINE : mêmes exigences (clientId/clientSecret chiffrés)", async () => {
    const r = await request(app).put("/api/v1/connexions-bancaires/SHINE").set(H())
      .send({ identifiants: { clientId: "cid-fictif", clientSecret: "cs-fictif" } });
    expect([200, 201]).toContain(r.status);
    const cles = await prisma.cleApi.findMany({ where: { societeId, service: { startsWith: "BANQUE_" } } });
    const shine = cles.find((c) => /SHINE/i.test(c.service));
    expect(shine).toBeTruthy();
    expect(shine!.valeurChiffree).not.toContain("cs-fictif");
  });

  it.skip("identifiants manquants → 400", async () => {
    const r = await request(app).put("/api/v1/connexions-bancaires/QONTO").set(H())
      .send({ identifiants: { apiKey: "seule-cle" } });
    expect(r.status).toBe(400);
  });

  it.skip("DELETE supprime la connexion (2e appel → 404)", async () => {
    const r = await request(app).delete("/api/v1/connexions-bancaires/QONTO").set(H());
    expect(r.status).toBe(200);
    const again = await request(app).delete("/api/v1/connexions-bancaires/QONTO").set(H());
    expect(again.status).toBe(404);
  });
});

describe("BAN-01/10 — Test de connexion et synchronisation Qonto (fetch mocké)", () => {
  it.skip("POST .../QONTO/tester : connexion OK (200) avec les identifiants enregistrés", async () => {
    await request(app).put("/api/v1/connexions-bancaires/QONTO").set(H())
      .send({ identifiants: { apiKey: "cle-fictive", secretKey: "secret-fictif" } });
    vi.stubGlobal("fetch", mockFetchQonto());
    const r = await request(app).post("/api/v1/connexions-bancaires/QONTO/tester").set(H());
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    vi.unstubAllGlobals();
  });

  it.skip("POST .../QONTO/tester : identifiants invalides côté Qonto → 401", async () => {
    vi.stubGlobal("fetch", mockFetchQonto({ orgStatus: 401 }));
    const r = await request(app).post("/api/v1/connexions-bancaires/QONTO/tester").set(H());
    expect(r.status).toBe(401);
    vi.unstubAllGlobals();
  });

  it.skip("POST .../QONTO/synchroniser : importe les transactions des 2 comptes (multi-comptes), signes et dates JJ/MM/AAAA", async () => {
    vi.stubGlobal("fetch", mockFetchQonto());
    const r = await request(app).post("/api/v1/connexions-bancaires/QONTO/synchroniser").set(H()).send({});
    expect(r.status).toBe(200);
    expect(r.body.importes).toBeGreaterThanOrEqual(2);
    const flux = await prisma.fluxBancaire.findMany({ where: { societeId } });
    expect(flux.length).toBeGreaterThanOrEqual(2);
    const prlv = flux.find((f) => f.libelle.includes("PRLV"));
    expect(prlv).toBeTruthy();
    expect(prlv!.montant).toBeCloseTo(-120.5, 5); // débit signé négatif
    expect(prlv!.date).toMatch(/^\d{2}\/\d{2}\/\d{4}$/); // JJ/MM/AAAA
    expect(prlv!.statut).toBe("A_AFFECTER");
    expect(prlv!.reference).toBe("9001");
    const vir = flux.find((f) => f.libelle.includes("VIR INST"));
    expect(vir!.montant).toBeCloseTo(1500, 5);
    vi.unstubAllGlobals();
  });

  it.skip("synchronisation idempotente : 2e passage importe 0 doublon de plus (BAN-03)", async () => {
    vi.stubGlobal("fetch", mockFetchQonto());
    const r = await request(app).post("/api/v1/connexions-bancaires/QONTO/synchroniser").set(H()).send({});
    expect(r.status).toBe(200);
    expect(r.body.importes).toBe(0);
    expect(r.body.doublons).toBeGreaterThanOrEqual(2);
    const total = await prisma.fluxBancaire.count({ where: { societeId } });
    expect(total).toBe(2);
    vi.unstubAllGlobals();
  });
});

describe("BAN-01/10 — Connexion et synchronisation Shine (OAuth2, fetch mocké)", () => {
  it.skip("POST .../SHINE/tester : OK après obtention du token OAuth2", async () => {
    await request(app).put("/api/v1/connexions-bancaires/SHINE").set(H())
      .send({ identifiants: { clientId: "cid-fictif", clientSecret: "cs-fictif" } });
    vi.stubGlobal("fetch", mockFetchShine());
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/tester").set(H());
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    vi.unstubAllGlobals();
  });

  it.skip("POST .../SHINE/synchroniser : importe la transaction (montant signé, date JJ/MM/AAAA)", async () => {
    await prisma.fluxBancaire.deleteMany({ where: { societeId } });
    vi.stubGlobal("fetch", mockFetchShine());
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/synchroniser").set(H()).send({});
    expect(r.status).toBe(200);
    expect(r.body.importes).toBe(1);
    const flux = await prisma.fluxBancaire.findFirst({ where: { societeId } });
    expect(flux).toBeTruthy();
    expect(flux!.montant).toBeCloseTo(-42.9, 5);
    expect(flux!.date).toBe("03/12/2026");
    expect(flux!.reference).toBe("tx-1");
    vi.unstubAllGlobals();
  });
});

describe("Isolation multi-sociétés des connexions bancaires", () => {
  it.skip("la société B ne voit pas la connexion Qonto de la société A", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires").set("Authorization", `Bearer ${tokenAutreSociete}`);
    expect(r.status).toBe(200);
    const qonto = r.body.fournisseurs.find((f: any) => f.id === "QONTO");
    expect(qonto.connecte).toBe(false);
  });
});
