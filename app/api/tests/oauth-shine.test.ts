import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { dechiffrer } from "../src/chiffrement";

const prisma = new PrismaClient();

// Flux OAuth2 Shine par redirection (authorization_code) : GET .../SHINE/oauth/autoriser
// renvoie l'URL d'autorisation Shine (state chiffré, 10 min), GET .../SHINE/oauth/callback
// échange le code contre un access_token stocké chiffré (CleApi BANQUE_SHINE).
// fetch mocké : aucune donnée réelle.

let token = "";
let societeId = 0;
const H = () => ({ Authorization: `Bearer ${token}` });

function mockFetchShineOauth(opts: { tokenStatus?: number } = {}) {
  return vi.fn(async (url: string, init?: any) => {
    const u = String(url);
    const json = async (body: any, status = 200) => ({ ok: status >= 200 && status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (u.includes("api.shine.fr/v2/authentication/oauth2/token")) {
      const body = String(init?.body ?? "");
      if (body.includes("grant_type=authorization_code")) return json({ access_token: "tok-oauth", refresh_token: "ref-1", expires_in: 3600 }, opts.tokenStatus ?? 200);
      if (body.includes("grant_type=refresh_token")) return json({ access_token: "tok-refresh", expires_in: 3600 });
      return json({ access_token: "tok-cc" });
    }
    if (u.includes("public.api.shine.fr/me")) return json({ id: "me" });
    return json({}, 404);
  });
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  await request(app).put("/api/v1/connexions-bancaires/SHINE").set(H()).send({ identifiants: { clientId: "cid-test", clientSecret: "cs-test" } });
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await prisma.cleApi.deleteMany({ where: { service: { startsWith: "BANQUE_SHINE" } } });
  await prisma.$disconnect();
});

describe("OAuth2 Shine par redirection (authorization_code)", () => {
  it("GET .../SHINE/oauth/autoriser renvoie une URL api.shine.fr/v2/authentication/oauth2/authorize avec state", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires/SHINE/oauth/autoriser").set(H());
    expect(r.status).toBe(200);
    const u = new URL(r.body.url);
    expect(u.origin + u.pathname).toBe("https://api.shine.fr/v2/authentication/oauth2/authorize");
    expect(u.searchParams.get("response_type")).toBe("code");
    expect(u.searchParams.get("client_id")).toBe("cid-test");
    expect(u.searchParams.get("state")).toMatch(/^[0-9a-f]{48}$/);
    expect(u.searchParams.get("redirect_uri")).toContain("/api/v1/connexions-bancaires/SHINE/oauth/callback");
  });

  it("GET .../SHINE/oauth/autoriser sans token = 401", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires/SHINE/oauth/autoriser");
    expect(r.status).toBe(401);
  });

  it("callback : échange du code contre un token, stocké chiffré dans BANQUE_SHINE", async () => {
    vi.stubGlobal("fetch", mockFetchShineOauth());
    const a = await request(app).get("/api/v1/connexions-bancaires/SHINE/oauth/autoriser").set(H());
    const state = new URL(a.body.url).searchParams.get("state")!;
    const r = await request(app).get(`/api/v1/connexions-bancaires/SHINE/oauth/callback?code=code-1&state=${state}`).set("Accept", "application/json");
    expect(r.status).toBe(200);
    expect(r.body).toEqual({ ok: true, fournisseur: "SHINE" });
    const cle = await prisma.cleApi.findFirst({ where: { societeId, service: "BANQUE_SHINE" } });
    const v = JSON.parse(dechiffrer(cle!.valeurChiffree));
    expect(v.accessToken).toBe("tok-oauth");
    expect(v.refreshToken).toBe("ref-1");
    expect(cle!.valeurChiffree).not.toContain("tok-oauth");
    // le state est consommé
    const reste = await prisma.cleApi.findMany({ where: { service: "BANQUE_SHINE_OAUTH" } });
    expect(reste.length).toBe(0);
  });

  it("callback avec un state inconnu = 400", async () => {
    const r = await request(app).get("/api/v1/connexions-bancaires/SHINE/oauth/callback?code=x&state=inconnu").set("Accept", "application/json");
    expect(r.status).toBe(400);
  });

  it("synchroniser après OAuth utilise l'access_token stocké (pas d'appel client_credentials)", async () => {
    vi.stubGlobal("fetch", mockFetchShineOauth());
    const a = await request(app).get("/api/v1/connexions-bancaires/SHINE/oauth/autoriser").set(H());
    const state = new URL(a.body.url).searchParams.get("state")!;
    await request(app).get(`/api/v1/connexions-bancaires/SHINE/oauth/callback?code=code-2&state=${state}`).set("Accept", "application/json");
    const r = await request(app).post("/api/v1/connexions-bancaires/SHINE/tester").set(H());
    expect(r.status).toBe(200);
    const fetchMock = vi.mocked(fetch);
    // Après le callback, aucun repli oauth/token (client_credentials ou refresh) :
    // l'access_token de la redirection est réutilisé tel quel.
    const repliToken = fetchMock.mock.calls.filter(
      ([u, init]) => String(u).includes("oauth/token") && !String(init?.body ?? "").includes("grant_type=authorization_code")
    );
    expect(repliToken.length).toBe(0);
    // L'appel à l'API Shine part bien avec l'access_token reçu par la redirection OAuth.
    const appelMe = fetchMock.mock.calls.find(([u]) => String(u).includes("public.api.shine.fr/me"));
    expect((appelMe?.[1]?.headers as any)?.Authorization).toBe("Bearer tok-oauth");
  });
});
