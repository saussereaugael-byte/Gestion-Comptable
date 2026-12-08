import { describe, it, expect, beforeAll } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { TEST_EMAIL, assurerSocleTest, loginTest } from "./helpers";
import argon2 from "argon2";

const prisma = new PrismaClient();
let token = "";
let tokenValidateur = "";
let exerciceId = 0;

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  exerciceId = ex.id;
  // Second utilisateur VALIDATION : SOC-06 interdit l'auto-validation
  const hashV = await argon2.hash("valid1234");
  await prisma.utilisateur.upsert({
    where: { email: "validateur@compta.local" },
    update: { role: "VALIDATION" },
    create: { email: "validateur@compta.local", passwordHash: hashV, role: "VALIDATION", societeId: ex.societeId },
  });
  const loginV = await request(app).post("/api/v1/auth/login").send({ email: "validateur@compta.local", password: "valid1234" });
  tokenValidateur = loginV.body.token;
});

describe("API compta MVP", () => {
  it("health", async () => {
    const r = await request(app).get("/api/v1/health");
    expect(r.status).toBe(200);
    expect(r.body.status).toBe("ok");
  });

  it("login refuse un mauvais mot de passe", async () => {
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: "faux" });
    expect(r.status).toBe(401);
  });

  it("refuse l'accès sans token", async () => {
    const r = await request(app).get("/api/v1/ecritures");
    expect(r.status).toBe(401);
  });

  it("crée une écriture équilibrée puis la valide", async () => {
    const create = await request(app)
      .post("/api/v1/ecritures")
      .set("Authorization", `Bearer ${token}`)
      .send({
        exerciceId,
        journalCode: "OD",
        date: "05/12/2026",
        libelle: "Achat fournitures",
        lignes: [
          { compteCode: "6064", libelle: "Fournitures administratives", debit: 100, credit: 0 },
          { compteCode: "44566", libelle: "TVA sur ABS", debit: 20, credit: 0 },
          { compteCode: "401", auxiliaire: "401FOURN", libelle: "Fournisseur", debit: 0, credit: 120 },
        ],
      });
    expect(create.status).toBe(201);
    const id = create.body.ecriture.id;
    expect(create.body.ecriture.statut).toBe("BROUILLARD");

    const val = await request(app)
      .post(`/api/v1/ecritures/${id}/valider`)
      .set("Authorization", `Bearer ${tokenValidateur}`);
    expect(val.status).toBe(200);
    expect(val.body.ecriture.statut).toBe("VALIDEE");
    expect(val.body.ecriture.empreinte).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuse une écriture déséquilibrée", async () => {
    const r = await request(app)
      .post("/api/v1/ecritures")
      .set("Authorization", `Bearer ${token}`)
      .send({
        exerciceId,
        journalCode: "OD",
        date: "05/12/2026",
        libelle: "Déséquilibrée",
        lignes: [
          { compteCode: "6064", libelle: "x", debit: 100, credit: 0 },
          { compteCode: "401", libelle: "y", debit: 0, credit: 90 },
        ],
      });
    expect(r.status).toBe(422);
  });

  it("refuse un compte inconnu du plan", async () => {
    const r = await request(app)
      .post("/api/v1/ecritures")
      .set("Authorization", `Bearer ${token}`)
      .send({
        exerciceId,
        journalCode: "OD",
        date: "05/12/2026",
        libelle: "Compte inconnu",
        lignes: [
          { compteCode: "99999", libelle: "x", debit: 1, credit: 0 },
          { compteCode: "401", libelle: "y", debit: 0, credit: 1 },
        ],
      });
    expect(r.status).toBe(422);
  });

  it("balance reflète l'écriture validée", async () => {
    const r = await request(app)
      .get(`/api/v1/etats/balance?exerciceId=${exerciceId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    const c = r.body.balance.find((x: any) => x.code === "6064");
    expect(c).toBeTruthy();
    expect(c.debit).toBeGreaterThanOrEqual(100); // d'autres suites peuvent avoir ajouté des écritures sur ce compte
  });

  it("export FEC contient l'écriture validée", async () => {
    const r = await request(app)
      .get(`/api/v1/exports/fec?exerciceId=${exerciceId}`)
      .set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    expect(r.text).toContain("6064");
    expect(r.text).toContain("OD-");
  });

  it("filtre les écritures par préfixe de compte (?compte=62 → lignes en 62xx)", async () => {
    // deux écritures de test : une avec 627, une avec 6226 (préfixe 62 vs 622)
    const mk = (compte: string, libelle: string) => ({
      exerciceId, journalCode: "OD", date: "09/12/2026", libelle,
      lignes: [
        { compteCode: compte, libelle: "x", debit: 5, credit: 0 },
        { compteCode: "512", libelle: "y", debit: 0, credit: 5 },
      ],
    });
    const c1 = await request(app).post("/api/v1/ecritures").set("Authorization", `Bearer ${token}`).send(mk("627", "ZZ filtre 627"));
    const c2 = await request(app).post("/api/v1/ecritures").set("Authorization", `Bearer ${token}`).send(mk("6226", "ZZ filtre 6226"));
    expect(c1.status).toBe(201);
    expect(c2.status).toBe(201);

    const r62 = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}&compte=62`).set("Authorization", `Bearer ${token}`);
    expect(r62.status).toBe(200);
    const libelles62 = r62.body.ecritures.map((e: any) => e.libelle);
    expect(libelles62).toContain("ZZ filtre 627");
    expect(libelles62).toContain("ZZ filtre 6226");

    const r622 = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}&compte=622`).set("Authorization", `Bearer ${token}`);
    const libelles622 = r622.body.ecritures.map((e: any) => e.libelle);
    expect(libelles622).toContain("ZZ filtre 6226");
    expect(libelles622).not.toContain("ZZ filtre 627");

    // nettoyage
    for (const c of [c1, c2]) {
      await prisma.ligneEcriture.deleteMany({ where: { ecritureId: c.body.ecriture.id } });
      await prisma.ecriture.delete({ where: { id: c.body.ecriture.id } });
    }
  });

  it("filtre les écritures par année de la date (?annee=2022)", async () => {
    const c = await request(app).post("/api/v1/ecritures").set("Authorization", `Bearer ${token}`).send({
      exerciceId, journalCode: "OD", date: "15/03/2022", libelle: "ZZ filtre annee 2022",
      lignes: [
        { compteCode: "6226", libelle: "x", debit: 5, credit: 0 },
        { compteCode: "512", libelle: "y", debit: 0, credit: 5 },
      ],
    });
    expect(c.status).toBe(201);
    const r2022 = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}&annee=2022`).set("Authorization", `Bearer ${token}`);
    expect(r2022.body.ecritures.map((e: any) => e.libelle)).toContain("ZZ filtre annee 2022");
    const r2026 = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}&annee=2026`).set("Authorization", `Bearer ${token}`);
    expect(r2026.body.ecritures.map((e: any) => e.libelle)).not.toContain("ZZ filtre annee 2022");
    // nettoyage
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: c.body.ecriture.id } });
    await prisma.ecriture.delete({ where: { id: c.body.ecriture.id } });
  });

  it("configuration : enregistre une clé sans jamais la renvoyer en clair", async () => {
    const put = await request(app)
      .put("/api/v1/configuration/cles/IA")
      .set("Authorization", `Bearer ${token}`)
      .send({ valeur: "cle-secrete-ia" });
    expect(put.status).toBe(200);
    const get = await request(app)
      .get("/api/v1/configuration/cles")
      .set("Authorization", `Bearer ${token}`);
    expect(get.status).toBe(200);
    expect(JSON.stringify(get.body)).not.toContain("cle-secrete-ia");
    expect(JSON.stringify(get.body)).not.toContain("Y2xlLXNlY3JldGUtaWE"); // pas de base64 non plus
  });
});
