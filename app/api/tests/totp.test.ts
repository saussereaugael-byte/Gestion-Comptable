import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { genererSecretBase32, totp } from "../src/services/totp.service";

const prisma = new PrismaClient();

// 2FA TOTP (SFD §7 sécurité : authentification forte) — RFC 6238, testé hors réseau.

let token = "";
let userId = 0;
let secret = "";

beforeAll(async () => {
  const r = await request(app).post("/api/v1/auth/login").send({ email: "demo@compta.local", password: "demo1234" });
  token = r.body.token;
  userId = (await prisma.utilisateur.findUniqueOrThrow({ where: { email: "demo@compta.local" } })).id;
  await prisma.utilisateur.update({ where: { id: userId }, data: { totpSecret: null } });
});

afterAll(async () => {
  await prisma.utilisateur.update({ where: { id: userId }, data: { totpSecret: null } }).catch(() => undefined);
  await prisma.$disconnect();
});

const H = () => ({ Authorization: `Bearer ${token}` });

describe("2FA TOTP", () => {
  it("init renvoie un secret base32 + URL otpauth (sans le journaliser)", async () => {
    const r = await request(app).post("/api/v1/auth/totp/init").set(H());
    expect(r.status).toBe(200);
    expect(r.body.secret).toMatch(/^[A-Z2-7]+$/);
    expect(r.body.otpauth).toContain("otpauth://totp/");
    secret = r.body.secret;
  });

  it("activation refusée avec un mauvais code (422)", async () => {
    const r = await request(app).post("/api/v1/auth/totp/activer").set(H()).send({ secret, code: "000000" });
    expect([422, 401]).toContain(r.status);
  });

  it("activation OK avec le bon code ; login exige alors le TOTP", async () => {
    const code = totp(secret);
    const r = await request(app).post("/api/v1/auth/totp/activer").set(H()).send({ secret, code });
    expect(r.status).toBe(200);
    const sans = await request(app).post("/api/v1/auth/login").send({ email: "demo@compta.local", password: "demo1234" });
    expect(sans.status).toBe(401);
    expect(sans.body.code).toBe("TOTP_REQUIRED");
    const mauvais = await request(app).post("/api/v1/auth/login").send({ email: "demo@compta.local", password: "demo1234", totp: "999999" });
    expect(mauvais.status).toBe(401);
    expect(mauvais.body.code).toBe("TOTP_INVALID");
    const bon = await request(app).post("/api/v1/auth/login").send({ email: "demo@compta.local", password: "demo1234", totp: totp(secret) });
    expect(bon.status).toBe(200);
    expect(bon.body.token).toBeTruthy();
  });

  it("désactivation avec le bon code", async () => {
    const r = await request(app).post("/api/v1/auth/totp/desactiver").set(H()).send({ code: totp(secret) });
    expect(r.status).toBe(200);
    const login = await request(app).post("/api/v1/auth/login").send({ email: "demo@compta.local", password: "demo1234" });
    expect(login.status).toBe(200);
  });

  it("init sans token → 401", async () => {
    const r = await request(app).post("/api/v1/auth/totp/init");
    expect(r.status).toBe(401);
  });
});
