import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest, TEST_EMAIL } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Auth — chantier 4, étape 2 (docs/plan-decoupage-server.md).
 * Écrits AVANT le déplacement des 12 routes (login, logout, moi, register, admin/demandes,
 * mot-de-passe-oublie, reinitialiser, changer-mot-de-passe, totp init/activer/desactiver) vers
 * src/routes/auth.ts : ils figent le comportement observable (URLs, statuts, codes, rôles,
 * contrats de réponse, cookie de session) et doivent passer SANS modification après le
 * déplacement. Ils complètent tests/securite-roles-config.test.ts, tests/revue-securite.test.ts,
 * tests/totp.test.ts, tests/compte-et-ia.test.ts et tests/organisation.test.ts.
 * Domaine sensible (login / cookie HttpOnly / CSRF, revue sécurité point 2) : toutes les
 * mutations sont confinées à des utilisateurs DÉDIÉS (préfixe carac-auth), nettoyés en
 * afterAll ; aucun test ne touche au compte TEST_EMAIL ni n'active de TOTP.
 */

const EMAIL_SAISIE = "saisie-carac-auth@compta.local";
const EMAIL_ADMIN = "admin-carac-auth@compta.local";
const EMAIL_REGISTER = "register-carac-auth@compta.local";

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = "";
let tokenAdmin = "";
let saisieUserId = 0;
let adminUserId = 0;
let societeId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });
const HA = () => ({ Authorization: `Bearer ${tokenAdmin}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  const hash = await argon2.hash("carac-auth-1234");
  const saisie = await prisma.utilisateur.upsert({
    where: { email: EMAIL_SAISIE },
    update: { role: "SAISIE", societeId, statut: "ACTIF", totpSecret: null },
    create: { email: EMAIL_SAISIE, passwordHash: hash, role: "SAISIE", societeId, statut: "ACTIF" },
  });
  saisieUserId = saisie.id;
  const admin = await prisma.utilisateur.upsert({
    where: { email: EMAIL_ADMIN },
    update: { role: "ADMINISTRATEUR", societeId, statut: "ACTIF", totpSecret: null },
    create: { email: EMAIL_ADMIN, passwordHash: hash, role: "ADMINISTRATEUR", societeId, statut: "ACTIF" },
  });
  adminUserId = admin.id;
  // pré-nettoyage du compte register dédié (run précédent interrompu)
  await prisma.utilisateur.deleteMany({ where: { email: EMAIL_REGISTER } }).catch(() => undefined);
  tokenSaisie = (await request(app).post("/api/v1/auth/login").send({ email: EMAIL_SAISIE, password: "carac-auth-1234" })).body.token;
  tokenAdmin = (await request(app).post("/api/v1/auth/login").send({ email: EMAIL_ADMIN, password: "carac-auth-1234" })).body.token;
});

afterAll(async () => {
  await prisma.jetonReinitialisation.deleteMany({ where: { utilisateurId: adminUserId } }).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { email: { in: [EMAIL_SAISIE, EMAIL_ADMIN, EMAIL_REGISTER] } } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Auth — login", () => {
  it("400 BAD_REQUEST sans email ni password", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("401 UNAUTHORIZED identifiants invalides (mauvais mot de passe)", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({ email: EMAIL_SAISIE, password: "faux-mot-de-passe" });
    expect(r.status).toBe(401);
    expect(r.body.code).toBe("UNAUTHORIZED");
    expect(r.body.message).toBe("Identifiants invalides");
  });

  it("contrat nominal : 200, token JWT, user, cookie compta_token HttpOnly SameSite=Strict", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({ email: EMAIL_SAISIE, password: "carac-auth-1234" });
    expect(r.status).toBe(200);
    expect(r.body.token).toMatch(/^eyJ/);
    expect(r.body.user.email).toBe(EMAIL_SAISIE);
    expect(r.body.user.role).toBe("SAISIE");
    expect(r.body.user.societeId).toBe(societeId);
    const cookies = r.headers["set-cookie"] ?? [];
    const session = cookies.find((c: string) => c.startsWith("compta_token="));
    expect(session, "cookie de session posé").toBeTruthy();
    expect(session).toContain("HttpOnly");
    expect(session).toContain("SameSite=Strict");
  });
});

describe("Caractérisation Auth — logout / moi", () => {
  it("logout : 200 { ok: true } + Set-Cookie effaçant compta_token", async () => {
    const r = await request(app).post("/api/v1/auth/logout").set(H());
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const cookies = r.headers["set-cookie"] ?? [];
    expect(cookies.some((c: string) => c.startsWith("compta_token="))).toBe(true);
  });

  it("moi : 200 { user } avec token, 401 sans token", async () => {
    const ok = await request(app).get("/api/v1/moi").set(HS());
    expect(ok.status).toBe(200);
    expect(ok.body.user.email).toBe(EMAIL_SAISIE);
    const ko = await request(app).get("/api/v1/moi");
    expect(ko.status).toBe(401);
    expect(ko.body.code).toBe("UNAUTHORIZED");
  });
});

describe("Caractérisation Auth — register (AUT-01)", () => {
  it("email invalide → 422 ; mot de passe < 12 → 422 ; email existant → 409 DEJA_EXISTE", async () => {
    const r1 = await request(app).post("/api/v1/auth/register").send({ email: "pas-un-email", password: "carac-auth-1234" });
    expect(r1.status).toBe(422);
    expect(r1.body.code).toBe("UNPROCESSABLE");
    const r2 = await request(app).post("/api/v1/auth/register").send({ email: EMAIL_REGISTER, password: "court" });
    expect(r2.status).toBe(422);
    const r3 = await request(app).post("/api/v1/auth/register").send({ email: TEST_EMAIL, password: "carac-auth-1234" });
    expect(r3.status).toBe(409);
    expect(r3.body.code).toBe("DEJA_EXISTE");
  });

  it("nominal : 201 compte EN_ATTENTE, non connectable (401 au login)", async () => {
    const r = await request(app).post("/api/v1/auth/register").send({ email: EMAIL_REGISTER, password: "carac-auth-1234" });
    expect(r.status).toBe(201);
    expect(r.body.ok).toBe(true);
    expect(r.body.statut).toBe("EN_ATTENTE");
    const login = await request(app).post("/api/v1/auth/login").send({ email: EMAIL_REGISTER, password: "carac-auth-1234" });
    expect(login.status).toBe(401);
    expect(login.body.code).toBe("UNAUTHORIZED");
  });
});

describe("Caractérisation Auth — admin/demandes (AUT-02/03)", () => {
  it("GET réservé ADMINISTRATEUR : 403 FORBIDDEN en CLOTURE ; 200 en admin avec contrat", async () => {
    const ko = await request(app).get("/api/v1/admin/demandes").set(H());
    expect(ko.status).toBe(403);
    expect(ko.body.code).toBe("FORBIDDEN");
    const ok = await request(app).get("/api/v1/admin/demandes").set(HA());
    expect(ok.status).toBe(200);
    expect(Array.isArray(ok.body.demandes)).toBe(true);
    expect(typeof ok.body.enAttente).toBe("number");
  });

  it("PUT : decision invalide → 422 UNPROCESSABLE ; demande inexistante → 404 NOT_FOUND", async () => {
    const r1 = await request(app).put("/api/v1/admin/demandes/1").set(HA()).send({ decision: "PEUT_ETRE" });
    expect(r1.status).toBe(422);
    expect(r1.body.code).toBe("UNPROCESSABLE");
    const r2 = await request(app).put("/api/v1/admin/demandes/999999").set(HA()).send({ decision: "VALIDER" });
    expect(r2.status).toBe(404);
    expect(r2.body.code).toBe("NOT_FOUND");
  });
});

describe("Caractérisation Auth — mot de passe oublié / réinitialisation (AUT-04/05)", () => {
  it("mot-de-passe-oublie : réponse générique identique pour email inconnu et connu (ne divulgue pas)", async () => {
    const inconnu = await request(app).post("/api/v1/auth/mot-de-passe-oublie").send({ email: "inconnu-carac-auth@compta.local" });
    expect(inconnu.status).toBe(200);
    expect(inconnu.body.ok).toBe(true);
    const connu = await request(app).post("/api/v1/auth/mot-de-passe-oublie").send({ email: EMAIL_ADMIN });
    expect(connu.status).toBe(200);
    expect(connu.body.ok).toBe(true);
    expect(connu.body.message).toBe(inconnu.body.message);
    expect(JSON.stringify(connu.body)).not.toContain("token");
  });

  it("reinitialiser : 400 sans token, 400 JETON_INVALIDE si bidon, 422 si nouveau trop court", async () => {
    const r1 = await request(app).post("/api/v1/auth/reinitialiser").send({});
    expect(r1.status).toBe(400);
    expect(r1.body.code).toBe("BAD_REQUEST");
    const r2 = await request(app).post("/api/v1/auth/reinitialiser").send({ token: "jeton-bidon", nouveau: "carac-auth-1234" });
    expect(r2.status).toBe(400);
    expect(r2.body.code).toBe("JETON_INVALIDE");
    const r3 = await request(app).post("/api/v1/auth/reinitialiser").send({ token: "jeton-bidon", nouveau: "court" });
    expect(r3.status).toBe(422);
    expect(r3.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation Auth — changer-mot-de-passe", () => {
  it("400 sans champs, 422 si nouveau trop court, 401 si ancien incorrect (sans mutation)", async () => {
    const r1 = await request(app).post("/api/v1/auth/changer-mot-de-passe").set(HS()).send({});
    expect(r1.status).toBe(400);
    expect(r1.body.code).toBe("BAD_REQUEST");
    const r2 = await request(app).post("/api/v1/auth/changer-mot-de-passe").set(HS()).send({ ancien: "carac-auth-1234", nouveau: "court" });
    expect(r2.status).toBe(422);
    expect(r2.body.code).toBe("UNPROCESSABLE");
    const r3 = await request(app).post("/api/v1/auth/changer-mot-de-passe").set(HS()).send({ ancien: "faux", nouveau: "carac-auth-5678" });
    expect(r3.status).toBe(401);
    expect(r3.body.code).toBe("UNAUTHORIZED");
  });
});

describe("Caractérisation Auth — 2FA TOTP", () => {
  it("init / activer / desactiver exigent un token (401 UNAUTHORIZED, sans mutation)", async () => {
    for (const action of ["init", "activer", "desactiver"]) {
      const r = await request(app).post(`/api/v1/auth/totp/${action}`).send({ secret: "x", code: "000000" });
      expect(r.status, action).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});
