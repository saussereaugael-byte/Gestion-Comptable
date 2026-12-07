import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";

import request from "supertest";

import app from "../src/server";

import { PrismaClient } from "@prisma/client";

import argon2 from "argon2";

import { TEST_EMAIL, TEST_PASSWORD, assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

let token = "";

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  await assurerSocleTest();
  token = await loginTest();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  delete process.env.CONNECTEUR_STUDIO_SHINE;
  delete process.env.STUDIO_CONNECTORS_URL;
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TIA" } } });
  await prisma.$disconnect();
});

describe("Changement de mot de passe (compte créé avec mot de passe temporaire)", () => {
  it("refuse un mauvais ancien mot de passe (401)", async () => {
    const r = await request(app).post("/api/v1/auth/changer-mot-de-passe").set(H()).send({ ancien: "faux", nouveau: "NouveauMdp-123456" });
    expect(r.status).toBe(401);
  });

  it("refuse un nouveau mot de passe trop court (422, min 12)", async () => {
    const r = await request(app).post("/api/v1/auth/changer-mot-de-passe").set(H()).send({ ancien: TEST_PASSWORD, nouveau: "court" });
    expect(r.status).toBe(422);
  });

  it("change le mot de passe, puis permet de se connecter avec le nouveau", async () => {
    const r = await request(app).post("/api/v1/auth/changer-mot-de-passe").set(H()).send({ ancien: TEST_PASSWORD, nouveau: "NouveauMdp-Test-2026!" });
    expect(r.status).toBe(200);
    const login = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: "NouveauMdp-Test-2026!" });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
    // remet le mot de passe de test en base (TEST_PASSWORD fait 11 caractères, refusé par l'endpoint qui exige 12 min)
    const hash = await argon2.hash(TEST_PASSWORD);
    await prisma.utilisateur.update({ where: { email: TEST_EMAIL }, data: { passwordHash: hash } });
  });
});

describe("BAN-17 — endpoint dédié charger-ia (connecteur Studio Shine)", () => {
  it("refuse un fournisseur autre que SHINE (422)", async () => {
    const r = await request(app).post("/api/v1/connexions-bancaires/QONTO/charger-ia").set(H()).send({});
    expect(r.status).toBe(422);
  });

  it("sans CONNECTEUR_STUDIO_SHINE configuré → erreur explicite (422)", async () => {
    delete process.env.CONNECTEUR_STUDIO_SHINE;
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/charger-ia").set(H()).send({});
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/CONNECTEUR_STUDIO_SHINE/);
  });

  it("avec le connecteur configuré, charge les bank lines via la passerelle Studio (fetch mocké)", async () => {
    process.env.CONNECTEUR_STUDIO_SHINE = "shine_4aaf";
    process.env.STUDIO_CONNECTORS_URL = "https://studio.test/v1";
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      const u = String(url);
      const json = async (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
      if (u.includes("setting_list_accounts")) return json({ accounts: [{ id: "acc-ia-1", iban: "FR76TIA" }] });
      if (u.includes("bank_list_bank_lines")) {
        return json({
          bank_lines: [
            { id: "TIA-2026-1", amount: -25.5, entry_date: "2026-12-01", label: "CARTE TIA 2026", iban: "FR76TIA" },
            { id: "TIA-2025-1", amount: 100, entry_date: "2025-06-01", label: "VIR TIA 2025", iban: "FR76TIA" },
          ],
          pageCount: 1,
        });
      }
      return json({}, 404);
    }));
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/charger-ia").set(H()).send({ annee: 2026 });
    expect(r.status).toBe(200);
    expect(r.body.mode).toBe("IA_CONNECTEUR");
    expect(r.body.connecteur).toBe("shine_4aaf");
    expect(r.body.annee).toBe(2026);
    expect(r.body.importes).toBe(1); // seule la ligne 2026 (filtre année BAN-18)
    const f = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TIA-2026-1" } });
    expect(f.date).toBe("01/12/2026");
    expect(f.montant).toBe(-25.5);
    vi.unstubAllGlobals();
  });
});
