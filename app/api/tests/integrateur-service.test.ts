// P1 lot 2 (STD §9.6, SFD §6.5 BAN-19…22) : client intégrateur bancaire universel
// provider-agnostic — configuration CleApi BANQUE_INTEGRATEUR (JSON {urlApi, cleApi}
// chiffré), catalogue des banques, initiation du consentement SCA (session tracée
// BAN-22) et finalisation au retour (activation, referenceExterne BAN-19/20, RG10).
// Écrit AVANT le service src/services/integrateur.service.ts : échoue tant que le
// module n'existe pas. Appels réseau mockés (vi.stubGlobal fetch) — aucun appel réel.
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { PrismaClient } from "@prisma/client";
import { chiffrer } from "../src/chiffrement";
import { assurerSocleTest } from "./helpers";
import {
  configurationIntegrateur,
  catalogueBanques,
  initierConsentement,
  finaliserConsentement,
} from "../src/services/integrateur.service";

const prisma = new PrismaClient();
let societeId = 0;
let userId = 0;

const URL_API = "https://integrateur.test";
const CLE_API = "cle-test-integrateur";
const BANQUE_TEST = "BT-TEST";

function jsonRes(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

/** fetch mocké forme EnableBanking : GET /aspsps, POST /auth, POST /sessions, GET /accounts. */
function mockFetchIntegrateur(opts: { sessionsSansComptes?: boolean; statutAmont?: number } = {}) {
  const appels: { url: string; init?: any }[] = [];
  const fn = vi.fn(async (url: string, init?: any) => {
    appels.push({ url: String(url), init });
    const u = String(url);
    if (opts.statutAmont) return jsonRes({ erreur: "amont" }, opts.statutAmont);
    if (u === `${URL_API}/aspsps`) {
      return jsonRes({ aspsps: [{ name: "Banque Test Un", country: "FR" }, { name: "Banque Test Deux", country: "FR" }] });
    }
    if (u === `${URL_API}/auth`) return jsonRes({ url: "https://banque.test/sca" });
    if (u === `${URL_API}/sessions`) {
      return jsonRes(opts.sessionsSansComptes
        ? { session_id: "sess-int-1" }
        : { session_id: "sess-int-1", accounts: [{ id: "acc-test-1", iban: "FR76TEST0001" }, { id: "acc-test-2", iban: "FR76TEST0002" }] });
    }
    if (u === `${URL_API}/accounts`) {
      return jsonRes({ accounts: [{ id: "acc-test-1", iban: "FR76TEST0001" }] });
    }
    return jsonRes({}, 404);
  });
  return { fn, appels };
}

async function poserConfiguration() {
  await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
  await prisma.cleApi.create({
    data: { societeId, service: "BANQUE_INTEGRATEUR", valeurChiffree: chiffrer(JSON.stringify({ urlApi: URL_API, cleApi: CLE_API })) },
  });
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  userId = socle.userId;
  await prisma.connexionBanque.deleteMany({ where: { societeId, banque: BANQUE_TEST } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await prisma.connexionBanque.deleteMany({ where: { societeId, banque: BANQUE_TEST } });
  await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
  await prisma.$disconnect();
});

describe("P1 lot 2 — client intégrateur universel (BAN-19…22)", () => {
  it("configurationIntegrateur refuse sans CleApi BANQUE_INTEGRATEUR (422)", async () => {
    await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
    await expect(configurationIntegrateur(societeId)).rejects.toMatchObject({ status: 422 });
  });

  it("configurationIntegrateur lit le JSON {urlApi, cleApi} chiffré et retire le slash final", async () => {
    await poserConfiguration();
    const cfg = await configurationIntegrateur(societeId);
    expect(cfg.urlApi).toBe(URL_API);
    expect(cfg.cleApi).toBe(CLE_API);
  });

  it("catalogueBanques normalise la liste des établissements et passe la clé en Bearer", async () => {
    await poserConfiguration();
    const { fn, appels } = mockFetchIntegrateur();
    vi.stubGlobal("fetch", fn);
    const r = await catalogueBanques(societeId);
    expect(r.banques).toHaveLength(2);
    expect(r.banques[0]).toMatchObject({ nom: "Banque Test Un", pays: "FR" });
    expect(r.banques[0].id).toBeTruthy();
    expect(appels[0].url).toBe(`${URL_API}/aspsps`);
    expect(appels[0].init?.headers?.Authorization).toBe(`Bearer ${CLE_API}`);
  });

  it("catalogueBanques propage une erreur amont en 502", async () => {
    await poserConfiguration();
    vi.stubGlobal("fetch", mockFetchIntegrateur({ statutAmont: 500 }).fn);
    await expect(catalogueBanques(societeId)).rejects.toMatchObject({ status: 502 });
  });

  it("initierConsentement crée une connexion EN_ATTENTE_CONSENTEMENT avec session tracée et renvoie l'URL SCA", async () => {
    await poserConfiguration();
    const { fn, appels } = mockFetchIntegrateur();
    vi.stubGlobal("fetch", fn);
    const r = await initierConsentement(societeId, BANQUE_TEST, userId);
    expect(r.urlRedirection).toBe("https://banque.test/sca");
    expect(r.session).toMatch(/^[0-9a-f-]{36}$/); // UUID local (state)
    const row = await prisma.connexionBanque.findUnique({ where: { id: r.connexionId } });
    expect(row).not.toBeNull();
    expect(row!.statut).toBe("EN_ATTENTE_CONSENTEMENT");
    expect(row!.sessionIntegrateur).toBe(r.session);
    expect(row!.banque).toBe(BANQUE_TEST);
    // l'appel POST /auth porte la banque choisie et l'URL de retour avec le state
    const appelAuth = appels.find((a) => a.url === `${URL_API}/auth`)!;
    const body = JSON.parse(String(appelAuth.init?.body ?? "{}"));
    expect(body.aspsp).toBe(BANQUE_TEST);
    expect(String(body.redirect_url)).toContain(`session=${r.session}`);
  });

  it("finaliserConsentement active la connexion (referenceExterne, SCA 90 j, session effacée) et crée les comptes supplémentaires", async () => {
    await poserConfiguration();
    const init = await initierConsentement(societeId, BANQUE_TEST, userId);
    vi.stubGlobal("fetch", mockFetchIntegrateur().fn);
    const r = await finaliserConsentement("code-sca", init.session, userId);
    expect(r.ok).toBe(true);
    expect(r.connexions).toHaveLength(2);
    const row = await prisma.connexionBanque.findUnique({ where: { id: init.connexionId } });
    expect(row!.statut).toBe("ACTIF");
    expect(row!.referenceExterne).toBe("acc-test-1");
    expect(row!.compteIban).toBe("FR76TEST0001");
    expect(row!.sessionIntegrateur).toBeNull(); // BAN-22 : effacée au retour
    expect(row!.consentementDu).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    expect(row!.consentementExpireLe).toMatch(/^\d{2}\/\d{2}\/\d{4}$/);
    // consentement SCA 90 jours (BAN-02) : écart du à +90 j à 1 jour près
    const [j, m, a] = row!.consentementExpireLe.split("/").map(Number);
    const expire = new Date(a, m - 1, j);
    const attendu = Date.now() + 90 * 86400000;
    expect(Math.abs(expire.getTime() - attendu)).toBeLessThan(2 * 86400000);
    // rejeu impossible : la session n'est plus en attente
    await expect(finaliserConsentement("code-sca", init.session, userId)).rejects.toMatchObject({ status: 404 });
  });

  it("finaliserConsentement replie sur GET /accounts si POST /sessions ne retourne pas les comptes, et refuse une session inconnue (404)", async () => {
    await poserConfiguration();
    const init = await initierConsentement(societeId, BANQUE_TEST, userId);
    const { fn, appels } = mockFetchIntegrateur({ sessionsSansComptes: true });
    vi.stubGlobal("fetch", fn);
    const r = await finaliserConsentement("code-sca", init.session, userId);
    expect(r.connexions).toHaveLength(1);
    expect(appels.some((a) => a.url === `${URL_API}/accounts`)).toBe(true);
    await expect(finaliserConsentement("code-x", "00000000-0000-0000-0000-000000000000", userId)).rejects.toMatchObject({ status: 404 });
  });
});
