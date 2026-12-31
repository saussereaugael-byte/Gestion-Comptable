// P1 lot 2 (STD §9.6, SFD §6.5 BAN-19…22, CFG-05) : routes de l'intégrateur bancaire
// universel — GET /connexions-bancaires/integrateur/banques (catalogue),
// POST /connexions-bancaires/integrateur/sessions (ouverture de consentement SCA),
// GET /connexions-bancaires/integrateur/retour (URL de retour publique, activation
// par state token BAN-22) + extension de GET /configuration/cles/statut.
// Écrit AVANT les routes : échoue tant qu'elles ne sont pas montées (404).
// fetch mocké (vi.stubGlobal) — aucun appel réseau réel.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();
let token = "";
let societeId = 0;
const H = () => ({ Authorization: `Bearer ${token}` });

const URL_API = "https://integrateur.test";
const BANQUE_TEST = "BT-TEST-ROUTES";

function jsonRes(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

function mockFetchRoutes() {
  return vi.fn(async (url: string) => {
    const u = String(url);
    if (u === `${URL_API}/aspsps`) return jsonRes({ aspsps: [{ name: "Banque Routes Un", country: "FR" }] });
    if (u === `${URL_API}/auth`) return jsonRes({ url: "https://banque.test/sca-routes" });
    if (u === `${URL_API}/sessions`) return jsonRes({ session_id: "sess-routes-1", accounts: [{ id: "acc-routes-1", iban: "FR76ROUTES001" }] });
    if (u === `${URL_API}/accounts`) return jsonRes({ accounts: [{ id: "acc-routes-1", iban: "FR76ROUTES001" }] });
    return jsonRes({}, 404);
  });
}

/** Pose la configuration intégrateur via la route Configuration existante (CFG-05, sans modification). */
async function poserConfigurationViaRoute() {
  const r = await request(app)
    .put("/api/v1/configuration/cles/BANQUE_INTEGRATEUR")
    .set(H())
    .send({ valeur: JSON.stringify({ urlApi: URL_API, cleApi: "cle-routes" }) });
  expect(r.status).toBe(200);
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  await prisma.connexionBanque.deleteMany({ where: { societeId, banque: BANQUE_TEST } });
  await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await prisma.connexionBanque.deleteMany({ where: { societeId, banque: BANQUE_TEST } });
  await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
  await prisma.$disconnect();
});

describe("P1 lot 2 — routes intégrateur universel (BAN-19…22)", () => {
  it("GET .../integrateur/banques exige une authentification (401 sans token)", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires/integrateur/banques");
    expect(r.status).toBe(401);
  });

  it("GET .../integrateur/banques refuse sans configuration intégrateur (422)", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires/integrateur/banques").set(H());
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("INTEGRATEUR_NON_CONFIGURE");
  });

  it("GET .../integrateur/banques renvoie le catalogue normalisé avec configuration + fetch mocké", async () => {
    await poserConfigurationViaRoute();
    vi.stubGlobal("fetch", mockFetchRoutes());
    const r = await request(app).get("/api/v1/connexions-bancaires/integrateur/banques").set(H());
    expect(r.status).toBe(200);
    expect(r.body.banques).toHaveLength(1);
    expect(r.body.banques[0].nom).toBe("Banque Routes Un");
  });

  it("POST .../integrateur/sessions exige banqueId (400)", async () => {
    const r = await request(app).post("/api/v1/connexions-bancaires/integrateur/sessions").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST .../integrateur/sessions ouvre le consentement : URL SCA + session tracée EN_ATTENTE_CONSENTEMENT", async () => {
    await poserConfigurationViaRoute();
    vi.stubGlobal("fetch", mockFetchRoutes());
    const r = await request(app).post("/api/v1/connexions-bancaires/integrateur/sessions").set(H()).send({ banqueId: BANQUE_TEST });
    expect(r.status).toBe(200);
    expect(r.body.urlRedirection).toBe("https://banque.test/sca-routes");
    expect(r.body.session).toMatch(/^[0-9a-f-]{36}$/);
    const row = await prisma.connexionBanque.findUnique({ where: { id: r.body.connexionId } });
    expect(row!.statut).toBe("EN_ATTENTE_CONSENTEMENT");
    expect(row!.sessionIntegrateur).toBe(r.body.session);
  });

  it("GET .../integrateur/retour exige code et session (400)", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires/integrateur/retour");
    expect(r.status).toBe(400);
  });

  it("GET .../integrateur/retour active la connexion par state token public, puis refuser le rejeu (404)", async () => {
    await poserConfigurationViaRoute();
    vi.stubGlobal("fetch", mockFetchRoutes());
    const init = await request(app).post("/api/v1/connexions-bancaires/integrateur/sessions").set(H()).send({ banqueId: BANQUE_TEST });
    expect(init.status).toBe(200);
    // retour PUBLIC (redirection de la banque) : sans en-tête Authorization
    const retour = await request(app)
      .get(`/api/v1/connexions-bancaires/integrateur/retour?code=code-sca&session=${init.body.session}`);
    expect(retour.status).toBe(200);
    expect(retour.body.ok).toBe(true);
    const row = await prisma.connexionBanque.findUnique({ where: { id: init.body.connexionId } });
    expect(row!.statut).toBe("ACTIF");
    expect(row!.referenceExterne).toBe("acc-routes-1");
    expect(row!.sessionIntegrateur).toBeNull();
    // rejeu de la même URL de retour : session déjà consommée
    const rejeu = await request(app)
      .get(`/api/v1/connexions-bancaires/integrateur/retour?code=code-sca&session=${init.body.session}`);
    expect(rejeu.status).toBe(404);
  });

  it("GET /configuration/cles/statut expose le service BANQUE_INTEGRATEUR (CFG-05)", async () => {
    await poserConfigurationViaRoute();
    const r = await request(app).get("/api/v1/configuration/cles/statut").set(H());
    expect(r.status).toBe(200);
    expect(r.body.services).toHaveProperty("BANQUE_INTEGRATEUR");
    expect(r.body.services.BANQUE_INTEGRATEUR).toBe(true);
  });

  it("retour navigateur (Accept: text/html) : 302 vers FRONT_URL/banque/integrateur?integrateur=OK après activation (pattern callback OAuth Shine)", async () => {
    const frontUrlOrig = process.env.FRONT_URL;
    process.env.FRONT_URL = "https://front.test/"; // slash final : vérifie le strip
    try {
      await poserConfigurationViaRoute();
      vi.stubGlobal("fetch", mockFetchRoutes());
      const init = await request(app).post("/api/v1/connexions-bancaires/integrateur/sessions").set(H()).send({ banqueId: BANQUE_TEST });
      expect(init.status).toBe(200);
      const retour = await request(app)
        .get(`/api/v1/connexions-bancaires/integrateur/retour?code=code-sca&session=${init.body.session}`)
        .set("Accept", "text/html,application/xhtml+xml");
      expect(retour.status).toBe(302);
      expect(retour.headers.location).toBe("https://front.test/banque/integrateur?integrateur=OK");
      const row = await prisma.connexionBanque.findUnique({ where: { id: init.body.connexionId } });
      expect(row!.statut).toBe("ACTIF");
      expect(row!.referenceExterne).toBe("acc-routes-1");
    } finally {
      if (frontUrlOrig === undefined) delete process.env.FRONT_URL;
      else process.env.FRONT_URL = frontUrlOrig;
    }
  });

  it("retour navigateur avec session inconnue : 302 vers ?integrateur=ERREUR (jamais de JSON brut pour un navigateur)", async () => {
    const frontUrlOrig = process.env.FRONT_URL;
    process.env.FRONT_URL = "https://front.test";
    try {
      const r = await request(app)
        .get("/api/v1/connexions-bancaires/integrateur/retour?code=x&session=00000000-0000-0000-0000-000000000000")
        .set("Accept", "text/html");
      expect(r.status).toBe(302);
      expect(r.headers.location).toBe("https://front.test/banque/integrateur?integrateur=ERREUR");
    } finally {
      if (frontUrlOrig === undefined) delete process.env.FRONT_URL;
      else process.env.FRONT_URL = frontUrlOrig;
    }
  });
});
