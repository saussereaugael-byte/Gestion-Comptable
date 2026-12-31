// F3 (STD §9.7, docs/mise-en-production-mvp-local.md §3 / DEP-03) : 2FA TOTP
// obligatoire en mode exposé (TOTP_OBLIGATOIRE=true) — un compte SANS TOTP ne peut
// plus se connecter et la désactivation de la 2FA est interdite. L'enrôlement se
// fait en local (mode non exposé) avant exposition. Écrit AVANT le correctif :
// échoue tant que `totpObligatoire` n'existe pas et que les gardes ne sont posés.
import { describe, it, expect, beforeAll, afterAll, afterEach } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { TEST_EMAIL, TEST_PASSWORD, assurerSocleTest, loginTest } from "./helpers";
import { totpObligatoire } from "../src/http/exposition";

const prisma = new PrismaClient();
let userId = 0;
const obligInitial = process.env.TOTP_OBLIGATOIRE;

beforeAll(async () => {
  const socle = await assurerSocleTest();
  userId = socle.userId;
  await prisma.utilisateur.update({ where: { id: userId }, data: { totpSecret: null } });
});

afterAll(async () => {
  await prisma.utilisateur.update({ where: { id: userId }, data: { totpSecret: null } }).catch(() => undefined);
  await prisma.$disconnect();
});

afterEach(() => {
  if (obligInitial === undefined) delete process.env.TOTP_OBLIGATOIRE;
  else process.env.TOTP_OBLIGATOIRE = obligInitial;
});

describe("F3 — 2FA TOTP obligatoire en mode exposé", () => {
  it("totpObligatoire() : faux par défaut, vrai pour « true » (casse/espaces tolérés)", () => {
    delete process.env.TOTP_OBLIGATOIRE;
    expect(totpObligatoire()).toBe(false);
    process.env.TOTP_OBLIGATOIRE = "true";
    expect(totpObligatoire()).toBe(true);
    process.env.TOTP_OBLIGATOIRE = " TRUE ";
    expect(totpObligatoire()).toBe(true);
    process.env.TOTP_OBLIGATOIRE = "1";
    expect(totpObligatoire()).toBe(false);
  });

  it("compte SANS TOTP + obligation → login refusé 403 TOTP_OBLIGATOIRE", async () => {
    process.env.TOTP_OBLIGATOIRE = "true";
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("TOTP_OBLIGATOIRE");
  });

  it("compte SANS TOTP + pas d'obligation → login OK (comportement dev préservé)", async () => {
    delete process.env.TOTP_OBLIGATOIRE;
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(200);
  });

  it("compte AVEC TOTP + obligation → flux existant préservé (401 TOTP_REQUIRED sans code)", async () => {
    await prisma.utilisateur.update({ where: { id: userId }, data: { totpSecret: "JBSWY3DPEHPK3PXP" } });
    process.env.TOTP_OBLIGATOIRE = "true";
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe("TOTP_REQUIRED");
    await prisma.utilisateur.update({ where: { id: userId }, data: { totpSecret: null } });
  });

  it("désactivation 2FA interdite quand obligatoire (403 TOTP_OBLIGATOIRE), garde absent sinon", async () => {
    delete process.env.TOTP_OBLIGATOIRE;
    const token = await loginTest(); // login OK : pas d'obligation, pas de TOTP
    process.env.TOTP_OBLIGATOIRE = "true";
    const refuse = await request(app)
      .post("/api/v1/auth/totp/desactiver")
      .set({ Authorization: `Bearer ${token}` })
      .send({ code: "000000" });
    expect(refuse.status).toBe(403);
    expect(refuse.body.code).toBe("TOTP_OBLIGATOIRE");
    delete process.env.TOTP_OBLIGATOIRE;
    const sansGarde = await request(app)
      .post("/api/v1/auth/totp/desactiver")
      .set({ Authorization: `Bearer ${token}` })
      .send({ code: "000000" });
    expect(sansGarde.body.code).not.toBe("TOTP_OBLIGATOIRE"); // erreur métier classique, pas le garde F3
  });
});
