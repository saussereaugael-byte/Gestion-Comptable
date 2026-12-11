import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { loginTest } from "./helpers";

const prisma = new PrismaClient();

// BAN-17 : repli par chargement IA via le connecteur Shine de Mistral Studio
// (shine_4aaf, outil bank_list_bank_lines) quand la connexion directe Shine n'est pas
// opérationnelle. BAN-18 : sélection d'une année → seules les écritures de cette année
// sont chargées. Appels réseau mockés (vi.stubGlobal fetch).

let token = "";
const H = () => ({ Authorization: `Bearer ${token}` });

// Format RÉEL du connecteur Studio (Billy/Shine) : camelCase, bankLines, entryDate AAAA-MM-JJ,
// description, amount toujours positif + side "debit"/"credit" (constaté en live 12/2026).
const STUDIO_BANK_LINES = [
  { id: "TSTUDIO-2025-1", amount: 100.0, side: "debit", entryDate: "2025-03-15", description: "PRLV TEST 2025", accountIban: "FR76TSTUDIO" },
  { id: "TSTUDIO-2026-1", amount: 42.9, side: "debit", entryDate: "2026-11-05", description: "CARTE TEST 2026", accountIban: "FR76TSTUDIO" },
  { id: "TSTUDIO-2026-2", amount: 1500.0, side: "credit", entryDate: "2026-11-06", description: "VIR ENTRANT TEST 2026", accountIban: "FR76TSTUDIO" },
];

// Format de l'API directe Shine /1.0 (transactions) : date AAAA-MM-JJ, amount déjà signé.
const SHINE_DIRECT_TX = [
  { id: "TSTUDIO-2025-1", amount: -100.0, date: "2025-03-15", description: "PRLV TEST 2025", iban: "FR76TSTUDIO" },
  { id: "TSTUDIO-2026-1", amount: -42.9, date: "2026-11-05", description: "CARTE TEST 2026", iban: "FR76TSTUDIO" },
  { id: "TSTUDIO-2026-2", amount: 1500.0, date: "2026-11-06", description: "VIR ENTRANT TEST 2026", iban: "FR76TSTUDIO" },
];

function mockFetch(opts: { shineOk?: boolean; studioStatus?: number } = {}) {
  return vi.fn(async (url: string, init?: any) => {
    const u = String(url);
    const json = async (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (u.includes("api.shine.fr/v2/authentication/oauth2/token")) {
      return opts.shineOk ? json({ access_token: "tok-test" }) : json({ error: "invalid_client" }, 401);
    }
    if (u.includes("public.api.shine.fr/accounts") && !u.includes("transactions")) return json([{ id: "acc-1", iban: "FR76TSTUDIO" }]);
    if (u.includes("public.api.shine.fr/accounts/acc-1/transactions")) return json(SHINE_DIRECT_TX);
    if (u.includes("studio.test") && u.includes("bank_list_bank_lines")) {
      // Le service appelle is_reconciled=false puis true : une ligne n'est que dans l'un des deux.
      // Comme le vrai tool Billy : une requête ne porte que sur l'année de min_entry_date.
      const args = JSON.parse(String(init?.body ?? "{}")).arguments ?? {};
      const annee = String(args.min_entry_date ?? "").slice(0, 4);
      const toutes = args.is_reconciled === true ? [] : STUDIO_BANK_LINES;
      const lines = annee ? toutes.filter((l) => String(l.entryDate ?? "").startsWith(annee)) : toutes;
      return json({ bankLines: lines, page: 1, pageCount: 1, total: lines.length }, opts.studioStatus ?? 200);
    }
    return json({}, 404);
  });
}

beforeAll(async () => {
  token = await loginTest();
  process.env.CONNECTEUR_STUDIO_SHINE = "shine_4aaf";
  process.env.STUDIO_CONNECTORS_URL = "https://studio.test/v1";
  process.env.STUDIO_FETCH_DELAY_MS = "0";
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

    // Le format live du connecteur (amount positif + side) doit être normalisé :
    // date JJ/MM/AAAA et montant signé (négatif = débit) attendu par LigneCsvBancaire.
    const carte = flux.find((f) => f.reference === "TSTUDIO-2026-1")!;
    const vir = flux.find((f) => f.reference === "TSTUDIO-2026-2")!;
    expect(carte.date).toBe("05/11/2026");
    expect(carte.montant).toBe(42.9); // convention Studio : side "debit" = entrée (positif)
    expect(carte.libelle).toBe("CARTE TEST 2026");
    expect(vir.date).toBe("06/11/2026");
    expect(vir.montant).toBe(-1500); // convention Studio : side "credit" = sortie (négatif)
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
    expect(f2025.montant).toBe(100); // side "debit" = entrée (positif)
    vi.unstubAllGlobals();
  });

  it("GET .../SHINE/annees-disponibles renvoie les années présentes chez le connecteur + la plus ancienne (BAN-18)", async () => {
    vi.stubGlobal("fetch", mockFetch({ shineOk: false }));
    const r = await request(app).get("/api/v1/connexions-bancaires/SHINE/annees-disponibles").set(H());
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe("IA_CONNECTEUR");
    expect(r.body.annees).toEqual([2026, 2025]);
    expect(r.body.plusAncienne).toBe(2025);
    vi.unstubAllGlobals();
  });

  it("si le connecteur Studio est indisponible aussi → erreur explicite (503)", async () => {
    vi.stubGlobal("fetch", mockFetch({ shineOk: false, studioStatus: 503 }));
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/synchroniser").set(H()).send({ annee: 2026 });
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/shine_4aaf/);
    vi.unstubAllGlobals();
  });

  it("si la passerelle Studio est injoignable au niveau réseau (fetch failed) → 503 explicite, pas un 422 opaque", async () => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url);
      if (u.includes("api.shine.fr")) return { ok: false, status: 401, json: async () => ({ error: "invalid_client" }) };
      throw new TypeError("fetch failed"); // panne réseau vers STUDIO_CONNECTORS_URL
    }));
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/synchroniser").set(H()).send({ annee: 2026 });
    expect(r.status).toBe(503);
    expect(r.body.message).toMatch(/injoignable/);
    expect(r.body.message).toMatch(/fetch failed/);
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
