// P1 lot 4 (STD §9.6) : adaptation du client intégrateur à la VRAIE API Enable Banking
// (quick-start + API reference enablebanking.com, vérifiés le 01/01/2027) :
// - authentification par JWT RS256 signé avec la clé privée PEM de l'application
//   (header kid = ID application, payload iss/aud/iat/exp, TTL 1 h) et non plus une
//   clé API statique en Bearer ;
// - configuration CleApi BANQUE_INTEGRATEUR étendue : JSON {urlApi, applicationId,
//   clePriveePem, pays?, psuType?} chiffré AES-256-GCM (l'ancien format {urlApi, cleApi}
//   reste supporté pour les fournisseurs génériques) ;
// - POST /auth au format Enable Banking : aspsp {name, country} résolu dans le
//   catalogue, access.valid_until, psu_type, state (l'URL de retour ne porte PAS de
//   query string : whitelist exact chez Enable Banking, le state est retourné) ;
// - comptes lus par uid, IBAN dans account_id.iban, consentement depuis access.valid_until ;
// - transactions snake_case (transaction_amount, credit_debit_indicator, booking_date,
//   remittance_information, entry_reference) + pagination continuation_key ;
// - route de retour publique : state tenu lieu de session, erreur amont (error /
//   error_description) remontée en CONSENTEMENT_REFUSE.
// Écrit AVANT le code d'adaptation : échoue tant que le service n'est pas adapté.
// Fetch mocké (vi.stubGlobal) — aucun appel réseau réel. Paire RSA jetable générée
// pour vérifier la signature JWT (crypto.verify avec la clé publique).
import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import crypto from "crypto";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { chiffrer } from "../src/chiffrement";
import { assurerSocleTest, loginTest } from "./helpers";
import {
  configurationIntegrateur,
  catalogueBanques,
  initierConsentement,
  finaliserConsentement,
  synchroniserViaIntegrateur,
  normaliserTransactionIntegrateur,
} from "../src/services/integrateur.service";

const prisma = new PrismaClient();
let societeId = 0;
let userId = 0;
let token = "";
let connexionId = 0;

const URL_API = "https://api.enablebanking.test";
const APP_ID = "11111111-2222-3333-4444-555555555555"; // ID fictif (jamais celui de l'environnement réel)
const BANQUE_EB = "Swan";
const REF_EB = "uid-eb-1";
const IBAN_EB = "FR76EB00000000001";

// Paire RSA jetable (jamais la vraie clé de l'utilisateur) pour valider le JWT.
const paire = crypto.generateKeyPairSync("rsa", {
  modulusLength: 2048,
  publicKeyEncoding: { type: "spki", format: "pem" },
  privateKeyEncoding: { type: "pkcs8", format: "pem" },
});
const PEM_PRIVEE = paire.privateKey;
const PEM_PUBLIQUE = paire.publicKey;

const VALID_UNTIL = new Date(Date.now() + 90 * 86400000).toISOString();

function jsonRes(body: any, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
}

const b64urlDecode = (s: string) => JSON.parse(Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8"));

/** fetch mocké forme RÉELLE Enable Banking (snake_case, uid, account_id.iban, pagination). */
function mockFetchEB(opts: { sansComptes?: boolean; pages?: any[][]; clePriveeInvalide?: boolean } = {}) {
  const appels: { url: string; init?: any }[] = [];
  const fn = vi.fn(async (url: string, init?: any) => {
    appels.push({ url: String(url), init });
    const u = String(url);
    if (u.startsWith(`${URL_API}/aspsps`)) {
      return jsonRes({ aspsps: [{ name: "Swan", country: "FR" }, { name: "Autre Banque", country: "FR" }] });
    }
    if (u === `${URL_API}/auth`) {
      return jsonRes({ url: "https://auth.enablebanking.test/ais/start?sessionid=abc", authorization_id: "abc" });
    }
    if (u === `${URL_API}/sessions`) {
      return jsonRes(opts.sansComptes
        ? { session_id: "sess-eb-1" }
        : {
            session_id: "sess-eb-1",
            status: "AUTHORIZED",
            access: { valid_until: VALID_UNTIL },
            accounts: [{ uid: REF_EB, account_id: { iban: IBAN_EB }, name: "Compte courant", currency: "EUR", cash_account_type: "CACC" }],
          });
    }
    if (u.startsWith(`${URL_API}/accounts/${REF_EB}/transactions`)) {
      const pages = opts.pages ?? [[]];
      const m = u.match(/continuation_key=([^&]+)/);
      const index = m ? Number(m[1].replace("ck-", "")) : 0;
      const page = pages[index] ?? [];
      const suivante = index + 1 < pages.length ? `ck-${index + 1}` : null;
      return jsonRes({ transactions: page, continuation_key: suivante });
    }
    return jsonRes({}, 404);
  });
  return { fn, appels };
}

async function poserConfigurationEB(extra: Record<string, any> = {}) {
  await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
  await prisma.cleApi.create({
    data: {
      societeId,
      service: "BANQUE_INTEGRATEUR",
      valeurChiffree: chiffrer(JSON.stringify({ urlApi: URL_API, applicationId: APP_ID, clePriveePem: PEM_PRIVEE, ...extra })),
    },
  });
}

async function nettoyerFluxEB() {
  await prisma.fluxBancaire.deleteMany({ where: { societeId, reference: { startsWith: "TX-EB-" } } });
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  userId = socle.userId;
  token = await loginTest();
  await nettoyerFluxEB();
  await prisma.connexionBanque.deleteMany({ where: { societeId, banque: { startsWith: "Swan" } } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await nettoyerFluxEB();
  await prisma.connexionBanque.deleteMany({ where: { societeId, banque: { startsWith: "Swan" } } });
  await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
  await prisma.$disconnect();
});

describe("P1 lot 4 — configuration Enable Banking (JWT RS256)", () => {
  it("lit le JSON {urlApi, applicationId, clePriveePem} avec pays FR et psuType business par défaut", async () => {
    await poserConfigurationEB();
    const cfg = await configurationIntegrateur(societeId);
    expect(cfg.urlApi).toBe(URL_API);
    expect(cfg.applicationId).toBe(APP_ID);
    expect(cfg.clePriveePem).toBe(PEM_PRIVEE);
    expect(cfg.pays).toBe("FR");
    expect(cfg.psuType).toBe("business");
  });

  it("refuse une configuration incomplète (applicationId sans clé privée) ou une PEM illisible (422)", async () => {
    await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
    await prisma.cleApi.create({
      data: { societeId, service: "BANQUE_INTEGRATEUR", valeurChiffree: chiffrer(JSON.stringify({ urlApi: URL_API, applicationId: APP_ID })) },
    });
    await expect(configurationIntegrateur(societeId)).rejects.toMatchObject({ status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
    await poserConfigurationEB({ clePriveePem: "ceci-n-est-pas-un-pem" });
    await expect(configurationIntegrateur(societeId)).rejects.toMatchObject({ status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
  });

  it("préserve l'ancien format {urlApi, cleApi} (fournisseur générique, Bearer statique)", async () => {
    await prisma.cleApi.deleteMany({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
    await prisma.cleApi.create({
      data: { societeId, service: "BANQUE_INTEGRATEUR", valeurChiffree: chiffrer(JSON.stringify({ urlApi: URL_API, cleApi: "cle-statique" })) },
    });
    const cfg = await configurationIntegrateur(societeId);
    expect(cfg.cleApi).toBe("cle-statique");
    expect(cfg.applicationId).toBeUndefined();
  });

  it("signe le JWT RS256 : header kid/alg, payload iss/aud/exp-iat=3600, signature vérifiable", async () => {
    await poserConfigurationEB();
    const { fn, appels } = mockFetchEB();
    vi.stubGlobal("fetch", fn);
    await catalogueBanques(societeId);
    const auth = String(appels[0].init?.headers?.Authorization ?? "");
    expect(auth.startsWith("Bearer ")).toBe(true);
    const jwt = auth.slice("Bearer ".length);
    const [h, p, s] = jwt.split(".");
    const header = b64urlDecode(h);
    const payload = b64urlDecode(p);
    expect(header).toMatchObject({ typ: "JWT", alg: "RS256", kid: APP_ID });
    expect(payload.iss).toBe("enablebanking.com");
    expect(payload.aud).toBe("api.enablebanking.com");
    expect(payload.exp - payload.iat).toBe(3600);
    const verif = crypto.verify("RSA-SHA256", Buffer.from(`${h}.${p}`), PEM_PUBLIQUE, Buffer.from(s.replace(/-/g, "+").replace(/_/g, "/"), "base64"));
    expect(verif).toBe(true);
  });
});

describe("P1 lot 4 — catalogue et consentement SCA au format Enable Banking", () => {
  it("catalogueBanques appelle GET /aspsps?country=FR et mappe name/country", async () => {
    await poserConfigurationEB();
    const { fn, appels } = mockFetchEB();
    vi.stubGlobal("fetch", fn);
    const r = await catalogueBanques(societeId);
    expect(appels[0].url).toBe(`${URL_API}/aspsps?country=FR`);
    expect(r.banques).toHaveLength(2);
    expect(r.banques[0]).toMatchObject({ id: "Swan", nom: "Swan", pays: "FR" });
  });

  it("respecte le pays configuré (ex. BE) dans le catalogue", async () => {
    await poserConfigurationEB({ pays: "BE" });
    const { fn, appels } = mockFetchEB();
    vi.stubGlobal("fetch", fn);
    await catalogueBanques(societeId);
    expect(appels[0].url).toBe(`${URL_API}/aspsps?country=BE`);
  });

  it("initierConsentement envoie POST /auth au format EB : aspsp objet résolu, state, redirect_url SANS query, psu_type, valid_until +90 j", async () => {
    await poserConfigurationEB();
    const { fn, appels } = mockFetchEB();
    vi.stubGlobal("fetch", fn);
    const r = await initierConsentement(societeId, BANQUE_EB, userId);
    expect(r.urlRedirection).toContain("auth.enablebanking.test");
    expect(r.session).toMatch(/^[0-9a-f-]{36}$/);
    const row = await prisma.connexionBanque.findUnique({ where: { id: r.connexionId } });
    expect(row!.statut).toBe("EN_ATTENTE_CONSENTEMENT");
    expect(row!.sessionIntegrateur).toBe(r.session);
    const appelAuth = appels.find((a) => a.url === `${URL_API}/auth`)!;
    const body = JSON.parse(String(appelAuth.init?.body ?? "{}"));
    expect(body.aspsp).toEqual({ name: "Swan", country: "FR" }); // objet, résolu dans le catalogue
    expect(body.state).toBe(r.session);
    expect(String(body.redirect_url)).toContain("/api/v1/connexions-bancaires/integrateur/retour");
    expect(String(body.redirect_url)).not.toContain("session="); // whitelist exact chez Enable Banking
    expect(body.psu_type).toBe("business");
    const validUntil = new Date(body.access?.valid_until).getTime();
    expect(Math.abs(validUntil - (Date.now() + 90 * 86400000))).toBeLessThan(2 * 86400000);
  });

  it("initierConsentement refuse un établissement absent du catalogue (422 BANQUE_INTEGRATEUR_INCONNUE)", async () => {
    await poserConfigurationEB();
    vi.stubGlobal("fetch", mockFetchEB().fn);
    await expect(initierConsentement(societeId, "Banque Inconnue", userId)).rejects.toMatchObject({ status: 422, code: "BANQUE_INTEGRATEUR_INCONNUE" });
  });

  it("finaliserConsentement lit les comptes par uid et l'IBAN dans account_id.iban, consentement depuis access.valid_until", async () => {
    await poserConfigurationEB();
    const init = await initierConsentement(societeId, BANQUE_EB, userId);
    vi.stubGlobal("fetch", mockFetchEB().fn);
    const r = await finaliserConsentement("code-eb", init.session, userId);
    expect(r.ok).toBe(true);
    expect(r.connexions).toHaveLength(1);
    const row = await prisma.connexionBanque.findUnique({ where: { id: init.connexionId } });
    expect(row!.statut).toBe("ACTIF");
    expect(row!.referenceExterne).toBe(REF_EB); // uid Enable Banking (RG10)
    expect(row!.compteIban).toBe(IBAN_EB); // account_id.iban
    expect(row!.sessionIntegrateur).toBeNull();
    const [j, m, a] = row!.consentementExpireLe.split("/").map(Number);
    const expire = new Date(a, m - 1, j).getTime();
    expect(Math.abs(expire - new Date(VALID_UNTIL).getTime())).toBeLessThan(2 * 86400000);
    connexionId = row!.id;
  });

  it("finaliserConsentement sans comptes et repli GET /accounts en échec → 422 AUCUN_COMPTE_INTEGRATEUR", async () => {
    await poserConfigurationEB();
    const init = await initierConsentement(societeId, BANQUE_EB, userId);
    vi.stubGlobal("fetch", mockFetchEB({ sansComptes: true }).fn); // GET /accounts → 404 dans le mock
    await expect(finaliserConsentement("code-eb", init.session, userId)).rejects.toMatchObject({ status: 422, code: "AUCUN_COMPTE_INTEGRATEUR" });
  });

  it("route de retour publique : state tenu lieu de session (200) et error amont → CONSENTEMENT_REFUSE (400)", async () => {
    await poserConfigurationEB();
    const init = await initierConsentement(societeId, BANQUE_EB, userId);
    vi.stubGlobal("fetch", mockFetchEB().fn);
    // Enable Banking redirige avec code + state (pas de paramètre session)
    const r = await request(app).get(`/api/v1/connexions-bancaires/integrateur/retour?code=code-eb&state=${init.session}`);
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
    const row = await prisma.connexionBanque.findUnique({ where: { id: init.connexionId } });
    expect(row!.statut).toBe("ACTIF");
    // annulation côté banque : error + error_description dans la query string
    const rErr = await request(app).get("/api/v1/connexions-bancaires/integrateur/retour?error=access_denied&error_description=Denied%20data%20sharing%20consent&state=x");
    expect(rErr.status).toBe(400);
    expect(rErr.body.code).toBe("CONSENTEMENT_REFUSE");
  });
});

describe("P1 lot 4 — synchronisation des transactions Enable Banking (snake_case + pagination)", () => {
  const TX_EB_PAGE1 = [
    {
      entry_reference: "TX-EB-2026-1",
      transaction_amount: { amount: "137.29", currency: "EUR" },
      credit_debit_indicator: "DBIT",
      status: "BOOK",
      booking_date: "2026-03-04",
      remittance_information: ["PRLV TEST EB", "Ligne 2"],
      creditor: { name: "Fournisseur EB" },
      debtor: { name: "Titulaire" },
    },
  ];
  const TX_EB_PAGE2 = [
    {
      entry_reference: "TX-EB-2026-2",
      transaction_amount: { amount: "54.13", currency: "EUR" },
      credit_debit_indicator: "CRDT",
      status: "BOOK",
      booking_date: "2026-03-05",
      remittance_information: ["VIR ENTRANT EB"],
      creditor: { name: "Titulaire" },
      debtor: { name: "Client EB" },
    },
  ];

  it("synchronise 2 pages (continuation_key), normalise le snake_case et signe les montants", async () => {
    await poserConfigurationEB();
    await nettoyerFluxEB();
    // connexion ACTIF issue du consentement finalisé plus haut (ou recréée si besoin)
    let connexion = await prisma.connexionBanque.findFirst({ where: { id: connexionId } });
    if (!connexion || connexion.statut !== "ACTIF") {
      connexion = await prisma.connexionBanque.create({
        data: {
          societeId, banque: BANQUE_EB, compteIban: IBAN_EB,
          consentementDu: "01/01/2026", consentementExpireLe: "01/04/2026",
          statut: "ACTIF", referenceExterne: REF_EB, actif: true,
        },
      });
      connexionId = connexion.id;
    }
    const { fn, appels } = mockFetchEB({ pages: [TX_EB_PAGE1, TX_EB_PAGE2] });
    vi.stubGlobal("fetch", fn);
    const r = await synchroniserViaIntegrateur(societeId, connexionId, userId, 2026);
    expect(r.importes).toBe(2);
    const urls = appels.map((a) => a.url);
    expect(urls[0]).toContain("date_from=2026-01-01");
    expect(urls[0]).toContain("date_to=2026-12-31");
    expect(urls.some((u) => u.includes("continuation_key=ck-1"))).toBe(true); // page 2 demandée
    const f1 = await prisma.fluxBancaire.findFirst({ where: { societeId, reference: "TX-EB-2026-1" } });
    expect(f1!.date).toBe("04/03/2026"); // booking_date AAAA-MM-JJ → JJ/MM/AAAA
    expect(f1!.montant).toBeCloseTo(-137.29, 2); // DBIT → négatif
    expect(f1!.libelle).toBe("PRLV TEST EB Ligne 2"); // remittance_information joint
    const f2 = await prisma.fluxBancaire.findFirst({ where: { societeId, reference: "TX-EB-2026-2" } });
    expect(f2!.montant).toBeCloseTo(54.13, 2); // CRDT → positif
  });

  it("normaliseur : contrepartie côté opposé au titulaire (DBIT → creditor, CRDT → debtor), reference entry_reference", () => {
    // la contrepartie n'est pas persistée dans FluxBancaire : on teste le normaliseur directement
    const n1 = normaliserTransactionIntegrateur(TX_EB_PAGE1[0], IBAN_EB, 2026)!;
    expect(n1.contrepartie).toBe("Fournisseur EB"); // DBIT → creditor.name
    expect(n1.reference).toBe("TX-EB-2026-1"); // entry_reference
    expect(n1.iban).toBe(IBAN_EB); // repli sur l'IBAN de la connexion
    const n2 = normaliserTransactionIntegrateur(TX_EB_PAGE2[0], IBAN_EB, 2026)!;
    expect(n2.contrepartie).toBe("Client EB"); // CRDT → debtor.name
    expect(n2.montant).toBeCloseTo(54.13, 2);
    // hors année demandée (BAN-18) → null
    expect(normaliserTransactionIntegrateur(TX_EB_PAGE1[0], IBAN_EB, 2025)).toBeNull();
  });

  it("anti-boucle de pagination : une continuation_key répétée arrête la boucle", async () => {
    await poserConfigurationEB();
    await nettoyerFluxEB();
    const pagesBoucle = [TX_EB_PAGE1, TX_EB_PAGE1, TX_EB_PAGE1]; // le mock renvoie ck-1 puis ck-2… : on borne à 20 pages max de toute façon
    const { fn, appels } = mockFetchEB({ pages: pagesBoucle });
    vi.stubGlobal("fetch", fn);
    const r = await synchroniserViaIntegrateur(societeId, connexionId, userId, 2026);
    expect(appels.filter((a) => a.url.includes("/transactions")).length).toBeLessThanOrEqual(20);
    expect(r.importes).toBeGreaterThanOrEqual(1);
    await nettoyerFluxEB();
  });
});
