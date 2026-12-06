import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

// BAN-17 : repli par chargement IA via le connecteur Shine de Mistral Studio
// (shine_4aaf, outil bank_list_bank_lines) quand la connexion directe Shine n'est pas
// opérationnelle. BAN-18 : sélection d'une année → seules les écritures de cette année
// sont chargées. Appels réseau mockés (vi.stubGlobal fetch).

let token = "";
const H = () => ({ Authorization: `Bearer ${token}` });

const STUDIO_BANK_LINES = [
  { id: "TSTUDIO-2025-1", amount: -100.0, date: "2025-03-15", entry_date: "2025-03-15", label: "PRLV TEST 2025", iban: "FR76TSTUDIO" },
  { id: "TSTUDIO-2026-1", amount: -42.9, date: "2026-11-05", entry_date: "2026-11-05", label: "CARTE TEST 2026", iban: "FR76TSTUDIO" },
  { id: "TSTUDIO-2026-2", amount: 1500.0, date: "2026-11-06", entry_date: "2026-11-06", label: "VIR ENTRANT TEST 2026", iban: "FR76TSTUDIO" },
];

function mockFetch(opts: { shineOk?: boolean; studioStatus?: number } = {}) {
  return vi.fn(async (url: string, init?: any) => {
    const u = String(url);
    const json = async (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (u.includes("api.shine.fr/oauth/token")) {
      return opts.shineOk ? json({ access_token: "tok-test" }) : json({ error: "invalid_client" }, 401);
    }
    if (u.includes("api.shine.fr/1.0/accounts") && !u.includes("transactions")) return json([{ id: "acc-1", iban: "FR76TSTUDIO" }]);
    if (u.includes("api.shine.fr/1.0/accounts/acc-1/transactions")) return json(STUDIO_BANK_LINES);
    if (u.includes("studio.test") && u.includes("bank_list_bank_lines")) {
      return json({ bank_lines: STUDIO_BANK_LINES }, opts.studioStatus ?? 200);
    }
    return json({}, 404);
  });
}

beforeAll(async () => {
  token = (await request(app).post("/api/v1/auth/login").send({ email: "demo@compta.local", password: "demo1234" })).body.token;
  process.env.CONNECTEUR_STUDIO_SHINE = "shine_4aaf";
  process.env.STUDIO_CONNECTORS_URL = "https://studio.test/v1";
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TSTUDIO" } } });
  await prisma.cleApi.deleteMany({ where: { service: "BANQUE_SHINE" } });
  await request(app).put("/api/v1/connexions-bancaires/SHINE").set(H()).send({ identifiants: { clientId: "cid-test", clientSecret: "cs-test" } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  delete process.env.CONNECTEUR_STUDIO_SHINE;
  delete process.env.STUDIO_CONNECTORS_URL;
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TSTUDIO" } } });
  await prisma.cleApi.deleteMany({ where: { service: "BANQUE_SHINE" } });
  await prisma.$disconnect();
});

describe("BAN-17 — Repli IA via le connecteur Studio Shine quand la connexion directe est KO", () => {
  it("connexion directe Shine KO + annee=2026 → mode IA_CONNECTEUR, seules les écritures 2026 sont chargées", async () => {
    vi.stubGlobal("fetch", mockFetch({ shineOk: false }));
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/synchroniser").set(H()).send({ annee: 2026 });
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe("IA_CONNECTEUR");
    expect(r.body.connecteur).toBe("shine_4aaf");
    expect(r.body.annee).toBe(2026);
    expect(r.body.importes).toBe(2);
    expect(r.body.doublons).toBe(0);
    const flux = await prisma.fluxBancaire.findMany({ where: { reference: { startsWith: "TSTUDIO" } } });
    expect(flux.length).toBe(2);
    expect(flux.every((f) => f.date.endsWith("/2026"))).toBe(true);
    vi.unstubAllGlobals();
  });

  it("sans année sélectionnée, le connecteur rapatrie toutes les années (2025 + 2026)", async () => {
    vi.stubGlobal("fetch", mockFetch({ shineOk: false }));
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/synchroniser").set(H()).send({});
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe("IA_CONNECTEUR");
    expect(r.body.annee).toBeNull();
    expect(r.body.importes).toBe(1); // seule la ligne 2025 restante (les 2026 sont des doublons)
    expect(r.body.doublons).toBe(2);
    const f2025 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TSTUDIO-2025-1" } });
    expect(f2025.date).toBe("15/03/2025");
    expect(f2025.montant).toBe(-100);
    vi.unstubAllGlobals();
  });

  it("si le connecteur Studio est indisponible aussi → erreur explicite (422)", async () => {
    vi.stubGlobal("fetch", mockFetch({ shineOk: false, studioStatus: 503 }));
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/synchroniser").set(H()).send({ annee: 2026 });
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/shine_4aaf/);
    vi.unstubAllGlobals();
  });
});

describe("BAN-17/18 — Connexion directe Shine opérationnelle : mode DIRECT avec filtre année", () => {
  it("mode DIRECT, annee=2026 → la transaction 2025 est ignorée", async () => {
    await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TSTUDIO" } } });
    vi.stubGlobal("fetch", mockFetch({ shineOk: true }));
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/synchroniser").set(H()).send({ annee: 2026 });
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe("DIRECT");
    expect(r.body.annee).toBe(2026);
    expect(r.body.importes).toBe(2);
    const flux = await prisma.fluxBancaire.findMany({ where: { reference: { startsWith: "TSTUDIO" } } });
    expect(flux.every((f) => f.date.endsWith("/2026"))).toBe(true);
    vi.unstubAllGlobals();
  });
});

describe("BAN-18 — Filtre par année sur la liste des flux", () => {
  it("GET /api/v1/flux?annee=2026 ne renvoie que les écritures de 2026", async () => {
    // rajoute une ligne 2025 via le connecteur (sans filtre année)
    vi.stubGlobal("fetch", mockFetch({ shineOk: false }));
    await request(app).post("/api/v1/connexions-bancaires/SHINE/synchroniser").set(H()).send({});
    vi.unstubAllGlobals();
    const tous = await request(app).get("/api/v1/flux").set(H());
    const annee2026 = await request(app).get("/api/v1/flux?annee=2026").set(H());
    expect(annee2026.status).toBe(200);
    expect(annee2026.body.annee).toBe(2026);
    const refs2026 = annee2026.body.flux.map((f: any) => f.reference).filter((r: string) => r?.startsWith("TSTUDIO"));
    expect(refs2026.sort()).toEqual(["TSTUDIO-2026-1", "TSTUDIO-2026-2"]);
    expect(annee2026.body.flux.every((f: any) => !f.reference?.startsWith("TSTUDIO") || f.date.endsWith("/2026"))).toBe(true);
    const refsTous = tous.body.flux.map((f: any) => f.reference).filter((r: string) => r?.startsWith("TSTUDIO"));
    expect(refsTous).toContain("TSTUDIO-2025-1");
  });
});
