import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import crypto from "crypto";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// Axe 12 — SFD §6.12 (ORG-01…06) + §6.13 (AUT-01…06), STD v1.9 §9.2.

let token = "";
let tokenAdmin = "";
let tokenSaisie = "";
let tokenAutre = "";
let socleId = 0;
let autreSocieteId = 0;
let userSaisieId = 0;
let userAutreId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });

beforeAll(async () => {
  const socle = await assurerSocleTest();
  socleId = socle.societeId;
  token = await loginTest(); // CLOTURE
  // utilisateur SAISIE de la même société
  await prisma.utilisateur.upsert({
    where: { email: "org-saisie@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId: socleId },
    create: { email: "org-saisie@compta.local", passwordHash: await argon2.hash("saisie1234"), role: "SAISIE", statut: "ACTIF", societeId: socleId },
  });
  userSaisieId = (await prisma.utilisateur.findUniqueOrThrow({ where: { email: "org-saisie@compta.local" } })).id;
  tokenSaisie = (await request(app).post("/api/v1/auth/login").send({ email: "org-saisie@compta.local", password: "saisie1234" })).body.token;
  // administrateur
  await prisma.utilisateur.upsert({
    where: { email: "org-admin@compta.local" },
    update: { role: "ADMINISTRATEUR", statut: "ACTIF", societeId: socleId },
    create: { email: "org-admin@compta.local", passwordHash: await argon2.hash("admin1234"), role: "ADMINISTRATEUR", statut: "ACTIF", societeId: socleId },
  });
  tokenAdmin = (await request(app).post("/api/v1/auth/login").send({ email: "org-admin@compta.local", password: "admin1234" })).body.token;
  // société B (isolation)
  const s = await prisma.societe.create({ data: { denomination: "Société B Org", siren: "888888888", dateOuvertureExercice: "01/01/2026" } });
  autreSocieteId = s.id;
  await prisma.utilisateur.create({
    data: { email: "org-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", statut: "ACTIF", societeId: s.id },
  });
  userAutreId = (await prisma.utilisateur.findUniqueOrThrow({ where: { email: "org-b@compta.local" } })).id;
  tokenAutre = (await request(app).post("/api/v1/auth/login").send({ email: "org-b@compta.local", password: "autre1234" })).body.token;
});

afterAll(async () => {
  await prisma.jetonReinitialisation.deleteMany({ where: { utilisateur: { email: { startsWith: "org-" } } } }).catch(() => undefined); // peut échouer si pas de relation — ignoré
  await prisma.jetonReinitialisation.deleteMany({}).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { email: { in: ["org-saisie@compta.local", "org-admin@compta.local", "org-b@compta.local", "org-nouveau@compta.local", "org-refuse@compta.local"] } } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("ORG — page Organisation (API)", () => {
  it("GET /organisation → société + utilisateurs de la société + utilisateur actif (ORG-01/02/05)", async () => {
    const r = await request(app).get("/api/v1/organisation").set(H());
    expect(r.status).toBe(200);
    expect(r.body.societe.id).toBe(socleId);
    expect(r.body.societe.denomination).toBeTruthy();
    expect(r.body.moi.email).toBe("test@compta.local");
    const emails = r.body.utilisateurs.map((u: any) => u.email);
    expect(emails).toContain("org-saisie@compta.local");
    expect(emails).not.toContain("org-b@compta.local"); // autre société filtrée
  });

  it("GET /utilisateurs → filtré par societeId du JWT (ORG-05)", async () => {
    const r = await request(app).get("/api/v1/utilisateurs").set(H());
    expect(r.status).toBe(200);
    expect(r.body.utilisateurs.every((u: any) => u.societeId === socleId)).toBe(true);
    const rA = await request(app).get("/api/v1/utilisateurs").set(tokenAutre ? { Authorization: `Bearer ${tokenAutre}` } : H());
    expect(rA.body.utilisateurs.every((u: any) => u.societeId === autreSocieteId)).toBe(true);
  });

  it("PUT /utilisateurs/:id/role : CLOTURE requis (403 pour SAISIE), tracé audit (ORG-05)", async () => {
    const interdit = await request(app).put(`/api/v1/utilisateurs/${userSaisieId}/role`).set({ Authorization: `Bearer ${tokenSaisie}` }).send({ role: "VALIDATION" });
    expect(interdit.status).toBe(403);
    const r = await request(app).put(`/api/v1/utilisateurs/${userSaisieId}/role`).set(H()).send({ role: "VALIDATION" });
    expect(r.status).toBe(200);
    expect(r.body.utilisateur.role).toBe("VALIDATION");
    const a = await prisma.auditLog.findFirst({ where: { action: "CHANGEMENT_ROLE", entite: { startsWith: `utilisateur:${userSaisieId}` } } });
    expect(a).toBeTruthy();
    // restaure
    await request(app).put(`/api/v1/utilisateurs/${userSaisieId}/role`).set(H()).send({ role: "SAISIE" });
  });

  it("PUT /utilisateurs/:id/role : 403 cross-société + impossible de modifier son propre rôle (ORG-05)", async () => {
    const cross = await request(app).put(`/api/v1/utilisateurs/${userAutreId}/role`).set(H()).send({ role: "SAISIE" });
    expect(cross.status).toBe(403);
    const soi = await request(app).put(`/api/v1/utilisateurs/${socleId ? (await prisma.utilisateur.findUniqueOrThrow({ where: { email: "test@compta.local" } })).id : 0}/role`).set(H()).send({ role: "SAISIE" });
    expect(soi.status).toBe(403);
  });
});

describe("AUT — habilitations (SFD §6.13)", () => {
  it("AUT-01 : auto-enregistrement → statut EN_ATTENTE, connexion refusée (401) tant que non validé", async () => {
    await prisma.utilisateur.deleteMany({ where: { email: "org-nouveau@compta.local" } }).catch(() => undefined);
    const r = await request(app).post("/api/v1/auth/register").send({ email: "org-nouveau@compta.local", password: "nouveau12345" });
    expect(r.status).toBe(201);
    expect(r.body.statut).toBe("EN_ATTENTE");
    const login = await request(app).post("/api/v1/auth/login").send({ email: "org-nouveau@compta.local", password: "nouveau12345" });
    expect(login.status).toBe(401);
  });

  it("AUT-02/03 : cloche admin — liste des demandes, validation → ACTIF + connexion possible, tracée", async () => {
    const demandes = await request(app).get("/api/v1/admin/demandes").set({ Authorization: `Bearer ${tokenAdmin}` });
    expect(demandes.status).toBe(200);
    const d = demandes.body.demandes.find((x: any) => x.email === "org-nouveau@compta.local");
    expect(d).toBeTruthy();
    expect(d.statut).toBe("EN_ATTENTE");
    // un non-admin ne voit pas les demandes
    const interdit = await request(app).get("/api/v1/admin/demandes").set(H());
    expect(interdit.status).toBe(403);
    const val = await request(app).put(`/api/v1/admin/demandes/${d.id}`).set({ Authorization: `Bearer ${tokenAdmin}` }).send({ decision: "VALIDER" });
    expect(val.status).toBe(200);
    expect(val.body.utilisateur.statut).toBe("ACTIF");
    expect(val.body.utilisateur.societeId).toBe(socleId);
    const login = await request(app).post("/api/v1/auth/login").send({ email: "org-nouveau@compta.local", password: "nouveau12345" });
    expect(login.status).toBe(200);
  });

  it("AUT-03 : refus → statut REFUSE, connexion toujours refusée", async () => {
    await prisma.utilisateur.deleteMany({ where: { email: "org-refuse@compta.local" } }).catch(() => undefined);
    await request(app).post("/api/v1/auth/register").send({ email: "org-refuse@compta.local", password: "refuse123456" });
    const demandes = await request(app).get("/api/v1/admin/demandes").set({ Authorization: `Bearer ${tokenAdmin}` });
    const d = demandes.body.demandes.find((x: any) => x.email === "org-refuse@compta.local");
    const ref = await request(app).put(`/api/v1/admin/demandes/${d.id}`).set({ Authorization: `Bearer ${tokenAdmin}` }).send({ decision: "REFUSER" });
    expect(ref.status).toBe(200);
    expect(ref.body.utilisateur.statut).toBe("REFUSE");
    const login = await request(app).post("/api/v1/auth/login").send({ email: "org-refuse@compta.local", password: "refuse123456" });
    expect(login.status).toBe(401);
  });

  it("AUT-04/05 : mot de passe oublié — réponse générique identique, jeton créé si email connu ; réinitialisation à usage unique", async () => {
    const rConnu = await request(app).post("/api/v1/auth/mot-de-passe-oublie").send({ email: "test@compta.local" });
    const rInconnu = await request(app).post("/api/v1/auth/mot-de-passe-oublie").send({ email: "inconnu@compta.local" });
    expect(rConnu.status).toBe(200);
    expect(rInconnu.status).toBe(200);
    expect(rConnu.body.message).toBe(rInconnu.body.message); // réponse générique (ne divulgue pas les utilisateurs)
    const userTest = await prisma.utilisateur.findUniqueOrThrow({ where: { email: "test@compta.local" } });
    const jeton = await prisma.jetonReinitialisation.findFirst({ where: { utilisateurId: userTest.id, usedAt: null }, orderBy: { id: "desc" } });
    expect(jeton).toBeTruthy();
    // le jeton en clair n'est jamais stocké : on simule la réinitialisation via le hash
    // (en prod, le lien email contient le jeton en clair ; ici on teste via l'API avec un jeton généré côté test)
    // -> on crée un jeton connu pour le test :
    const clair = crypto.randomBytes(24).toString("hex");
    await prisma.jetonReinitialisation.create({
      data: {
        utilisateurId: (await prisma.utilisateur.findUniqueOrThrow({ where: { email: "test@compta.local" } })).id,
        tokenHash: crypto.createHash("sha256").update(clair).digest("hex"),
        expireLe: new Date(Date.now() + 3600_000),
      },
    });
    const r1 = await request(app).post("/api/v1/auth/reinitialiser").send({ token: clair, nouveau: "Nouveau-1234!x" });
    expect(r1.status).toBe(200);
    const loginOld = await request(app).post("/api/v1/auth/login").send({ email: "test@compta.local", password: "Test-1234!x" });
    expect(loginOld.status).toBe(401);
    const loginNew = await request(app).post("/api/v1/auth/login").send({ email: "test@compta.local", password: "Nouveau-1234!x" });
    expect(loginNew.status).toBe(200);
    // usage unique : deuxième appel refusé
    const r2 = await request(app).post("/api/v1/auth/reinitialiser").send({ token: clair, nouveau: "Encore-1234!x" });
    expect(r2.status).toBe(400);
    // restaure le mot de passe de test pour les autres suites
    await prisma.utilisateur.update({
      where: { email: "test@compta.local" },
      data: { passwordHash: await argon2.hash("Test-1234!x") },
    });
  });
});

describe("ORG-03 — chargement manuel du guide de comptabilité interne", () => {
  afterAll(async () => {
    // restaure l'état initial (pas de guide) pour ne pas polluer les autres suites
    await prisma.societe.update({ where: { id: socleId }, data: { guideInterne: null } }).catch(() => undefined);
  });

  it("POST /organisation/guide (HTML, rôle CLÔTURE) → 201, texte extrait stocké, relu par GET /organisation, tracé en audit", async () => {
    const html = Buffer.from("<html><body><h1>Guide SCI GAEL</h1><p>Règle 1 : TVA mensuelle.</p><p>Règle 2 : dividendes en 7611.</p></body></html>", "utf8");
    const r = await request(app)
      .post("/api/v1/organisation/guide?nom=guide.html")
      .set(H())
      .set("Content-Type", "text/html")
      .send(html);
    expect(r.status).toBe(201);
    expect(r.body.longueur).toBeGreaterThan(10);
    expect(r.body.extrait).toContain("Guide SCI GAEL");

    const g = await request(app).get("/api/v1/organisation").set(H());
    expect(g.body.societe.guideInterne).toContain("Règle 2 : dividendes en 7611");

    const trace = await prisma.auditLog.findFirst({ where: { action: "CHARGEMENT_GUIDE_INTERNE" }, orderBy: { id: "desc" } });
    expect(trace).toBeTruthy();
    expect(trace!.entite).toContain("guide.html");
  });

  it("POST /organisation/guide (TXT) → 201 et remplace le guide précédent", async () => {
    const r = await request(app)
      .post("/api/v1/organisation/guide?nom=guide.txt")
      .set(H())
      .set("Content-Type", "text/plain")
      .send(Buffer.from("Guide version 2 — seuil d'immobilisation revu\n", "utf8"));
    expect(r.status).toBe(201);
    const g = await request(app).get("/api/v1/organisation").set(H());
    expect(g.body.societe.guideInterne).toContain("Guide version 2");
    expect(g.body.societe.guideInterne).not.toContain("Règle 1");
  });

  it("POST /organisation/guide sans contenu → 400", async () => {
    const r = await request(app)
      .post("/api/v1/organisation/guide?nom=guide.txt")
      .set(H())
      .set("Content-Type", "text/plain")
      .send("");
    expect(r.status).toBe(400);
  });

  it("POST /organisation/guide avec un binaire sans texte (image) → 422 TEXTE_NON_EXTRACTIBLE", async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(2048, 7)]);
    const r = await request(app)
      .post("/api/v1/organisation/guide?nom=scan.png")
      .set(H())
      .set("Content-Type", "image/png")
      .send(png);
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("TEXTE_NON_EXTRACTIBLE");
  });

  it("POST /organisation/guide avec un rôle SAISIE → 403", async () => {
    const r = await request(app)
      .post("/api/v1/organisation/guide?nom=guide.txt")
      .set("Authorization", `Bearer ${tokenSaisie}`)
      .set("Content-Type", "text/plain")
      .send(Buffer.from("texte", "utf8"));
    expect(r.status).toBe(403);
  });
});
