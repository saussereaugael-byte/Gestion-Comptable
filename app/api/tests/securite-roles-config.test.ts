import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { TEST_EMAIL, TEST_PASSWORD, assurerSocleTest, loginTest } from "./helpers";
import { dechiffrer } from "../src/chiffrement";

const prisma = new PrismaClient();

// Axes sécurité/authentification, SOC-06 (rôles) et CFG-01…06 (Configuration, clés API).

let token = "";
let tokenSaisie = "";
let saisieUserId = 0;
let societeId = 0;

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  societeId = ex.societeId;
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-secu@compta.local" },
    update: { role: "SAISIE" },
    create: { email: "saisie-secu@compta.local", passwordHash: hash, role: "SAISIE", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-secu@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.cleApi.deleteMany({ where: { service: "TEST" } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Authentification", () => {
  it("login nominal renvoie un token JWT et l'utilisateur", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(200);
    expect(r.body.token).toMatch(/^eyJ/);
    expect(r.body.user.email).toBe(TEST_EMAIL);
    expect(r.body.user.role).toBe("CLOTURE");
  });

  it("refuse un mauvais mot de passe (401) et un email inconnu (401)", async () => {
    const mauvais = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: "faux" });
    expect(mauvais.status).toBe(401);
    const inconnu = await request(app).post("/api/v1/auth/login").send({ email: "nobody@compta.local", password: TEST_PASSWORD });
    expect(inconnu.status).toBe(401);
  });

  it("refuse un login sans email ni password (400)", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("refuse l'accès sans token (401) et avec un token invalide (401 TOKEN_INVALID)", async () => {
    const sans = await request(app).get("/api/v1/ecritures");
    expect(sans.status).toBe(401);
    const bidon = await request(app).get("/api/v1/ecritures").set("Authorization", "Bearer pas-un-jwt");
    expect(bidon.status).toBe(401);
    expect(bidon.body.code).toBe("TOKEN_INVALID");
  });

  it("/moi renvoie le profil de l'utilisateur authentifié", async () => {
    const r = await request(app).get("/api/v1/moi").set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.body.user.email).toBe(TEST_EMAIL);
  });
});

describe("CFG-01…06 — Configuration des clés API", () => {
  it("exige une authentification (401 sans token)", async () => {
    const r = await request(app).get("/api/v1/configuration/cles");
    expect(r.status).toBe(401);
  });

  it("exige le rôle CLOTURE (403 pour un utilisateur SAISIE)", async () => {
    const get = await request(app).get("/api/v1/configuration/cles").set("Authorization", `Bearer ${tokenSaisie}`);
    expect(get.status).toBe(403);
    const put = await request(app).put("/api/v1/configuration/cles/TEST").set("Authorization", `Bearer ${tokenSaisie}`).send({ valeur: "x" });
    expect(put.status).toBe(403);
  });

  it("refuse une clé sans valeur (400)", async () => {
    const r = await request(app).put("/api/v1/configuration/cles/TEST").set("Authorization", `Bearer ${token}`).send({});
    expect(r.status).toBe(400);
  });

  it("enregistre une clé sans jamais la renvoyer en clair ni encodée (CFG-06)", async () => {
    const put = await request(app).put("/api/v1/configuration/cles/TEST").set("Authorization", `Bearer ${token}`).send({ valeur: "cle-secrete-test", dateExpiration: "31/12/2027" });
    expect(put.status).toBe(200);
    expect(put.body.cle.service).toBe("TEST");
    const get = await request(app).get("/api/v1/configuration/cles").set("Authorization", `Bearer ${token}`);
    expect(get.status).toBe(200);
    expect(JSON.stringify(get.body)).not.toContain("cle-secrete-test");
    expect(JSON.stringify(get.body)).not.toContain(Buffer.from("cle-secrete-test", "utf8").toString("base64"));
    const cle = get.body.cles.find((c: any) => c.service === "TEST");
    expect(cle).toBeTruthy();
    expect(cle.dateExpiration).toBe("31/12/2027");
    expect(cle).not.toHaveProperty("valeurChiffree");
  });

  it("met à jour une clé existante sans créer de doublon (upsert par service)", async () => {
    await request(app).put("/api/v1/configuration/cles/TEST").set("Authorization", `Bearer ${token}`).send({ valeur: "v1" });
    await request(app).put("/api/v1/configuration/cles/TEST").set("Authorization", `Bearer ${token}`).send({ valeur: "v2" });
    const get = await request(app).get("/api/v1/configuration/cles").set("Authorization", `Bearer ${token}`);
    expect(get.body.cles.filter((c: any) => c.service === "TEST")).toHaveLength(1);
  });

  it("ne journalise jamais la valeur de la clé", async () => {
    await request(app).put("/api/v1/configuration/cles/TEST").set("Authorization", `Bearer ${token}`).send({ valeur: "cle-ne-doit-pas-apparaître" });
    const logs = await prisma.auditLog.findMany();
    expect(JSON.stringify(logs)).not.toContain("cle-ne-doit-pas-apparaître");
  });

  it("stocke la clé chiffrée AES-256-GCM au repos, jamais en base64 (ECART-CFG)", async () => {
    await request(app).put("/api/v1/configuration/cles/TEST").set("Authorization", `Bearer ${token}`).send({ valeur: "cle-secrete-test" });
    const raw = await prisma.cleApi.findFirstOrThrow({ where: { service: "TEST" } });
    expect(raw.valeurChiffree.startsWith("v1:")).toBe(true); // format AES-256-GCM
    expect(raw.valeurChiffree).not.toBe(Buffer.from("cle-secrete-test", "utf8").toString("base64")); // plus de base64
    expect(dechiffrer(raw.valeurChiffree)).toBe("cle-secrete-test"); // round-trip OK
  });
});

describe("Référentiels (lecture)", () => {
  it("expose la société, les exercices, le plan de comptes et les journaux", async () => {
    const s = await request(app).get("/api/v1/societe").set("Authorization", `Bearer ${token}`);
    expect(s.status).toBe(200);
    expect(s.body.societe.denomination).toBeTruthy();
    const ex = await request(app).get("/api/v1/exercices").set("Authorization", `Bearer ${token}`);
    expect(ex.body.exercices.length).toBeGreaterThan(0);
    const exId = ex.body.exercices[0].id;
    const comptes = await request(app).get(`/api/v1/comptes?exerciceId=${exId}`).set("Authorization", `Bearer ${token}`);
    expect(comptes.body.comptes.length).toBeGreaterThan(500); // PCG 2026 complet
    const journaux = await request(app).get("/api/v1/journaux").set("Authorization", `Bearer ${token}`);
    const codes = journaux.body.journaux.map((j: any) => j.code);
    for (const code of ["BQ", "CA", "AC", "VE", "OD"]) expect(codes).toContain(code);
  });
});
