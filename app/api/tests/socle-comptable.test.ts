import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// Axe SOC (SFD §6.1) : socle comptable — création, équilibrage, validation,
// annulation, non-modification, rôles, piste d'audit.

let token = "";
let tokenSaisie = "";
let tokenValidateur = "";
let exerciceId = 0;
let saisieUserId = 0;

function ecritureOd(overrides: Record<string, unknown> = {}) {
  return {
    exerciceId,
    journalCode: "OD",
    date: "05/12/2026",
    libelle: "Écriture de test",
    lignes: [
      { compteCode: "6811", libelle: "Fournitures", debit: 100, credit: 0 },
      { compteCode: "401", auxiliaire: "401FOURN", libelle: "Fournisseur", debit: 0, credit: 100 },
    ],
    ...overrides,
  };
}

async function creer(corps: unknown): Promise<request.Response> {
  return request(app).post("/api/v1/ecritures").set("Authorization", `Bearer ${token}`).send(corps);
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  const ex = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  exerciceId = ex.id;
  // Utilisateur rôle SAISIE pour tester SOC-06
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-test@compta.local" },
    update: { role: "SAISIE" },
    create: { email: "saisie-test@compta.local", passwordHash: hash, role: "SAISIE", societeId: ex.societeId },
  });
  saisieUserId = u.id;
  const loginSaisie = await request(app).post("/api/v1/auth/login").send({ email: "saisie-test@compta.local", password: "saisie1234" });
  tokenSaisie = loginSaisie.body.token;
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

afterAll(async () => {
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.auditLog.deleteMany({ where: { utilisateur: { email: "validateur@compta.local" } } }).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { email: "validateur@compta.local" } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("SOC-02 — Création d'écritures (journal OD, multi-lignes)", () => {
  it("crée une écriture équilibrée en statut BROUILLARD avec origine MANUELLE par défaut", async () => {
    const r = await creer(ecritureOd());
    expect(r.status).toBe(201);
    expect(r.body.ecriture.statut).toBe("BROUILLARD");
    expect(r.body.ecriture.origine).toBe("MANUELLE");
    expect(r.body.ecriture.numero).toMatch(/^OD-\d{5}$/);
    expect(r.body.ecriture.lignes).toHaveLength(2);
  });

  it("liste les écritures triées par date décroissante (tri chronologique réel sur JJ/MM/AAAA)", async () => {
    await creer(ecritureOd({ libelle: "TRI janv 2025", date: "05/01/2025" }));
    await creer(ecritureOd({ libelle: "TRI 31 dec 2026", date: "31/12/2026" }));
    await creer(ecritureOd({ libelle: "TRI mars 2025", date: "15/03/2025" }));
    const r = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(r.status).toBe(200);
    const libelles = r.body.ecritures.map((e: any) => e.libelle);
    const iJanv = libelles.indexOf("TRI janv 2025");
    const i31dec = libelles.indexOf("TRI 31 dec 2026");
    const iMars = libelles.indexOf("TRI mars 2025");
    expect(i31dec).toBeGreaterThanOrEqual(0);
    expect(i31dec).toBeLessThan(iMars); // 31/12/2026 avant 15/03/2025
    expect(iMars).toBeLessThan(iJanv);  // 15/03/2025 avant 05/01/2025
  });

  it("accepte une origine explicite (ex. BANQUE pour un flux bancaire)", async () => {
    const r = await creer(ecritureOd({ origine: "BANQUE" }));
    expect(r.status).toBe(201);
    expect(r.body.ecriture.origine).toBe("BANQUE");
  });

  it("refuse une écriture déséquilibrée (422)", async () => {
    const r = await creer(ecritureOd({ libelle: "Déséquilibrée", lignes: [
      { compteCode: "6811", libelle: "x", debit: 100, credit: 0 },
      { compteCode: "401", libelle: "y", debit: 0, credit: 90 },
    ] }));
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/déséquilibrée/i);
  });

  it("refuse un compte inconnu du plan de l'exercice (SOC-01)", async () => {
    const r = await creer(ecritureOd({ lignes: [
      { compteCode: "99999", libelle: "x", debit: 1, credit: 0 },
      { compteCode: "401", libelle: "y", debit: 0, credit: 1 },
    ] }));
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/99999.*inconnu/i);
  });

  it("refuse un journal inconnu", async () => {
    const r = await creer(ecritureOd({ journalCode: "XX" }));
    expect(r.status).toBe(422);
    expect(r.body.message).toMatch(/Journal introuvable/i);
  });

  it("refuse un exercice inexistant → 404 (revue sécurité point 1 : 404 propre, pas 422 générique)", async () => {
    const r = await creer(ecritureOd({ exerciceId: 999999 }));
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
    expect(r.body.message).toMatch(/Exercice introuvable/i);
  });

  it("refuse toute saisie sur un exercice verrouillé (HIS-04)", async () => {
    await prisma.exercice.update({ where: { id: exerciceId }, data: { verrouille: true } });
    try {
      const r = await creer(ecritureOd());
      expect(r.status).toBe(422);
      expect(r.body.message).toMatch(/verrouillé/i);
    } finally {
      await prisma.exercice.update({ where: { id: exerciceId }, data: { verrouille: false } });
    }
  });
});

describe("SOC-02/SOC-05 — Validation et annulation", () => {
  it("valide une écriture brouillard : statut VALIDEE + empreinte SHA-256 chaînée (SOC-04)", async () => {
    const c = await creer(ecritureOd());
    const id = c.body.ecriture.id;
    const v = await request(app).post(`/api/v1/ecritures/${id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
    expect(v.status).toBe(200);
    expect(v.body.ecriture.statut).toBe("VALIDEE");
    expect(v.body.ecriture.empreinte).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuse de valider deux fois la même écriture", async () => {
    const c = await creer(ecritureOd());
    const id = c.body.ecriture.id;
    await request(app).post(`/api/v1/ecritures/${id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
    const v2 = await request(app).post(`/api/v1/ecritures/${id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
    expect(v2.status).toBe(422);
    expect(v2.body.message).toMatch(/déjà validée/i);
  });

  it("refuse d'annuler une écriture non validée (OD-04 : annulation d'une validée uniquement)", async () => {
    const c = await creer(ecritureOd());
    const id = c.body.ecriture.id;
    const a = await request(app).post(`/api/v1/ecritures/${id}/annuler`).set("Authorization", `Bearer ${token}`);
    expect(a.status).toBe(422);
    expect(a.body.message).toMatch(/Seule une écriture validée/i);
  });

  it("annule une écriture validée (statut ANNULEE)", async () => {
    const c = await creer(ecritureOd());
    const id = c.body.ecriture.id;
    await request(app).post(`/api/v1/ecritures/${id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
    const a = await request(app).post(`/api/v1/ecritures/${id}/annuler`).set("Authorization", `Bearer ${token}`);
    expect(a.status).toBe(200);
    expect(a.body.ecriture.statut).toBe("ANNULEE");
    // une écriture annulée ne peut plus être validée ni annulée
    const v = await request(app).post(`/api/v1/ecritures/${id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
    expect(v.status).toBe(422);
  });

  it("rend une écriture validée non modifiable directement : PUT → 422 (SOC-05), correction par dévalidation ou OD inverse", async () => {
    const c = await creer(ecritureOd());
    const id = c.body.ecriture.id;
    await request(app).post(`/api/v1/ecritures/${id}/valider`).set("Authorization", `Bearer ${tokenValidateur}`);
    const put = await request(app).put(`/api/v1/ecritures/${id}`).set("Authorization", `Bearer ${token}`).send({ libelle: "modifié" });
    const patch = await request(app).patch(`/api/v1/ecritures/${id}`).set("Authorization", `Bearer ${token}`).send({ libelle: "modifié" });
    expect(put.status).toBe(422); // route PUT existe mais refuse une écriture validée
    expect(patch.status).toBe(404); // pas de route PATCH
    const get = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    const e = get.body.ecritures.find((x: any) => x.id === id);
    expect(e.libelle).toBe("Écriture de test");
  });
});

describe("SOC-06 — Droits et rôles", () => {
  it("un utilisateur SAISIE ne peut ni valider ni annuler (403)", async () => {
    const c = await creer(ecritureOd());
    const id = c.body.ecriture.id;
    const v = await request(app).post(`/api/v1/ecritures/${id}/valider`).set("Authorization", `Bearer ${tokenSaisie}`);
    const a = await request(app).post(`/api/v1/ecritures/${id}/annuler`).set("Authorization", `Bearer ${tokenSaisie}`);
    expect(v.status).toBe(403);
    expect(a.status).toBe(403);
    expect(v.body.code).toBe("FORBIDDEN");
  });

  it("un utilisateur SAISIE peut saisir (créer en brouillard)", async () => {
    const r = await request(app).post("/api/v1/ecritures").set("Authorization", `Bearer ${tokenSaisie}`).send(ecritureOd());
    expect(r.status).toBe(201);
    expect(r.body.ecriture.statut).toBe("BROUILLARD");
  });
});

describe("SOC-04 — Piste d'audit", () => {
  it("trace les créations/validations/annulations avec empreintes chaînées", async () => {
    // on ne filtre que les actions d'écritures : la piste d'audit trace aussi les pièces, etc.
    const logs = (await prisma.auditLog.findMany({ orderBy: { id: "asc" } })).filter((l) => l.action.endsWith("_ECRITURE"));
    expect(logs.length).toBeGreaterThan(0);
    for (const l of logs) {
      expect(l.action).toMatch(/^(CREATION|VALIDATION|ANNULATION|MODIFICATION|DEVALIDATION)_ECRITURE$/);
      expect(l.empreintePrecedente).toMatch(/^[0-9a-f]{64}$/);
    }
    const actions = logs.map((l) => l.action);
    expect(actions).toContain("CREATION_ECRITURE");
    expect(actions).toContain("VALIDATION_ECRITURE");
    // chaîne : deux empreintes successives doivent différer
    const distinct = new Set(logs.map((l) => l.empreintePrecedente));
    expect(distinct.size).toBe(logs.length);
  });
});

describe("SOC-02 — Consultation des écritures", () => {
  it("filtre par exercice et par statut", async () => {
    await creer(ecritureOd({ libelle: "Filtre brouillard" }));
    const tous = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${token}`);
    expect(tous.status).toBe(200);
    const brouillard = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}&statut=BROUILLARD`).set("Authorization", `Bearer ${token}`);
    expect(brouillard.status).toBe(200);
    expect(brouillard.body.ecritures.length).toBeGreaterThan(0);
    for (const e of brouillard.body.ecritures) expect(e.statut).toBe("BROUILLARD");
    expect(brouillard.body.ecritures.some((e: any) => e.libelle === "Filtre brouillard")).toBe(true);
  });
});
