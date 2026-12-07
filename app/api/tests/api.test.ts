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
