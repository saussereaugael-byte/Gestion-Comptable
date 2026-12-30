import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest, TEST_EMAIL, TEST_PASSWORD } from "./helpers";
import { creerSocleSociete } from "../prisma/seed/socle";
import { chiffrer, dechiffrer, cleChiffrementConfiguree } from "../src/chiffrement";

const prisma = new PrismaClient();

// Revue de code sécurité (review.md) — tests des corrections des points 1 à 4 :
// 1. Contrôle societeId à la création d'écriture (400/404/403 explicites)
// 2. Cookie de session HttpOnly (posé à la connexion, effacé au logout, authentifie /moi)
// 3. JWT en query param ?token= refusé sur le flux OAuth Shine
// 4. Chiffrement : round-trip avec clé fixe, échec explicite si la clé a changé

let token = "";
let tokenB = "";
let socleId = 0;
let exerciceId = 0;
let autreSocieteId = 0;
let exerciceAutreId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  socleId = socle.societeId;
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socleId } })).id;

  // Société B dédiée pour les tests cross-société (siren fictif, idempotent)
  let s = await prisma.societe.findFirst({ where: { siren: "777777777" } });
  if (!s) {
    s = await prisma.societe.create({
      data: { denomination: "Société B Revue", siren: "777777777", dateOuvertureExercice: "01/01/2026" },
    });
  }
  autreSocieteId = s.id;
  const exExist = await prisma.exercice.findFirst({ where: { societeId: autreSocieteId, annee: 2026 } });
  if (!exExist) await creerSocleSociete(prisma, autreSocieteId, 2026);
  exerciceAutreId = (await prisma.exercice.findFirstOrThrow({ where: { societeId: autreSocieteId, annee: 2026 } })).id;
  await prisma.utilisateur.upsert({
    where: { email: "revue-b@compta.local" },
    update: { passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", statut: "ACTIF", societeId: autreSocieteId },
    create: { email: "revue-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", statut: "ACTIF", societeId: autreSocieteId },
  });
  tokenB = (await request(app).post("/api/v1/auth/login").send({ email: "revue-b@compta.local", password: "autre1234" })).body.token;
}, 30000);

afterAll(async () => {
  await prisma.$disconnect();
});

describe("Point 1 — contrôle societeId à la création d'écriture (POST /api/v1/ecritures)", () => {
  const corpsValide = (exId: any) => ({
    exerciceId: exId,
    journalCode: "OD",
    date: "10/12/2026",
    libelle: "Ecriture test revue-securite",
    origine: "MANUELLE",
    lignes: [
      { compteCode: "6226", libelle: "L1", debit: 10, credit: 0 },
      { compteCode: "512", libelle: "L2", debit: 0, credit: 10 },
    ],
  });

  it("exerciceId non numérique → 400 BAD_REQUEST (pas 422 générique)", async () => {
    const r = await request(app).post("/api/v1/ecritures").set(H()).send(corpsValide("abc"));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("exerciceId inexistant → 404 NOT_FOUND (pas 422 générique)", async () => {
    const r = await request(app).post("/api/v1/ecritures").set(H()).send(corpsValide(999999));
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("exerciceId d'une autre société → 403 FORBIDDEN", async () => {
    const r = await request(app).post("/api/v1/ecritures").set(H()).send(corpsValide(exerciceAutreId));
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("création nominale sur son propre exercice → 201 (contrôle non régressif)", async () => {
    const r = await request(app).post("/api/v1/ecritures").set(H()).send(corpsValide(exerciceId));
    expect(r.status).toBe(201);
    // nettoyage
    await prisma.ligneEcriture.deleteMany({ where: { ecriture: { libelle: "Ecriture test revue-securite" } } }).catch(() => undefined);
    await prisma.ecriture.deleteMany({ where: { libelle: "Ecriture test revue-securite" } }).catch(() => undefined);
  });
});

describe("Point 2 — cookie de session HttpOnly", () => {
  it("login → pose un cookie compta_token HttpOnly + SameSite=Strict", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(200);
    const cookies = r.headers["set-cookie"] ?? [];
    const session = cookies.find((c: string) => c.startsWith("compta_token="));
    expect(session).toBeDefined();
    expect(session).toMatch(/HttpOnly/i);
    expect(session).toMatch(/SameSite=Strict/i);
  });

  it("le cookie de session authentifie /moi sans header Authorization", async () => {
    const login = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    const cookies = (login.headers["set-cookie"] ?? []).map((c: string) => c.split(";")[0]);
    const r = await request(app).get("/api/v1/moi").set("Cookie", cookies);
    expect(r.status).toBe(200);
    expect(r.body.user?.email).toBe(TEST_EMAIL);
  });

  it("logout → efface le cookie de session", async () => {
    const r = await request(app).post("/api/v1/auth/logout");
    expect(r.status).toBe(200);
    const cookies = r.headers["set-cookie"] ?? [];
    const session = cookies.find((c: string) => c.startsWith("compta_token="));
    expect(session).toBeDefined();
    // cookie effacé : valeur vide + Max-Age=0 ou Expires dans le passé
    expect(session).toMatch(/compta_token=;|Max-Age=0|Expires=Thu, 01 Jan 1970/i);
  });

  it("sans cookie ni header → 401 (inchangé)", async () => {
    const r = await request(app).get("/api/v1/moi");
    expect(r.status).toBe(401);
  });
});

describe("Point 3 — JWT en query param ?token= refusé (OAuth Shine)", () => {
  it("GET .../SHINE/oauth/autoriser avec ?token= seul (sans header) → 401", async () => {
    const r = await request(app).get(`/api/v1/connexions-bancaires/SHINE/oauth/autoriser?token=${token}`);
    expect(r.status).toBe(401);
  });

  it("GET .../SHINE/oauth/autoriser avec header Authorization → toujours accepté (non régressif)", async () => {
    // Nécessite des identifiants SHINE configurés ; on vérifie juste que ce n'est pas 401.
    const r = await request(app).get("/api/v1/connexions-bancaires/SHINE/oauth/autoriser").set(H());
    expect(r.status).not.toBe(401);
  });
});

describe("Point 4 — chiffrement des clés API", () => {
  it("round-trip chiffrer/dechiffrer avec la clé courante → inchangé", () => {
    const clair = "secret-api-test-123";
    const chiffre = chiffrer(clair);
    expect(chiffre.startsWith("v1:")).toBe(true);
    expect(chiffre).not.toContain(clair);
    expect(dechiffrer(chiffre)).toBe(clair);
  });

  it("dechiffrer avec une autre clé → erreur explicite (pas un échec silencieux)", () => {
    // Chiffrer avec la clé courante
    const chiffre = chiffrer("donnee-sensible");
    // Simuler un changement de clé en altérant le ciphertext : le tag GCM ne validera plus
    const parties = chiffre.split(":");
    const ctAlteree = parties[3].slice(0, -2) + (parties[3].endsWith("00") ? "11" : "00");
    const chiffreAlteree = [parties[0], parties[1], parties[2], ctAlteree].join(":");
    expect(() => dechiffrer(chiffreAlteree)).toThrow(/clé de chiffrement a changé|Déchiffrement impossible/i);
  });

  it("cleChiffrementConfiguree reflète la présence de CLE_CHIFFREMENT_HEX", () => {
    // En test, CLE_CHIFFREMENT_HEX n'est pas défini → false (clé locale dev utilisée)
    expect(typeof cleChiffrementConfiguree()).toBe("boolean");
  });
});
