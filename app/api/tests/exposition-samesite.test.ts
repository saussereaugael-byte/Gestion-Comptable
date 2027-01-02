// F13 (STD §9.7, docs/mise-en-production-mvp-local.md §3) : SameSite du cookie de
// session PARAMÉTRABLE (COOKIE_SAMESITE=strict|lax, défaut strict) — le retour SCA
// cross-site (redirection de la banque dans le navigateur) ne joint pas un cookie
// SameSite=Strict : constaté en sandbox le 02/01/2027, le navigateur retombait sur
// /login après la redirection 302 vers le front alors que le consentement était bien
// activé côté serveur. « lax » laisse le cookie sur les navigations GET de premier
// niveau (pattern callback OAuth) tout en bloquant les mutations cross-site
// (POST/PUT/PATCH/DELETE — couverts par l'anti-CSRF) ; « strict » reste le défaut.
// Écrit AVANT le correctif : échoue tant que `cookieSameSite` n'existe pas et que le
// cookie réel ne suit pas COOKIE_SAMESITE.
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import request from "supertest";
import app from "../src/server";
import { TEST_EMAIL, TEST_PASSWORD, assurerSocleTest } from "./helpers";
import { cookieSameSite } from "../src/http/exposition";

// Autonome : crée le socle de test (société + utilisateur) même exécuté seul.
beforeAll(async () => {
  await assurerSocleTest();
});

const samesiteInitial = process.env.COOKIE_SAMESITE;

afterEach(() => {
  if (samesiteInitial === undefined) delete process.env.COOKIE_SAMESITE;
  else process.env.COOKIE_SAMESITE = samesiteInitial;
});

function texteSetCookie(headers: Record<string, unknown>): string {
  const sc = headers["set-cookie"];
  return Array.isArray(sc) ? sc.join(" ; ") : String(sc ?? "");
}

describe("F13 — SameSite du cookie paramétrable (COOKIE_SAMESITE)", () => {
  it("cookieSameSite() : défaut strict, lax explicite (casse/espaces tolérés), toute autre valeur → strict", () => {
    delete process.env.COOKIE_SAMESITE;
    expect(cookieSameSite()).toBe("strict");
    process.env.COOKIE_SAMESITE = "lax";
    expect(cookieSameSite()).toBe("lax");
    process.env.COOKIE_SAMESITE = " LAX ";
    expect(cookieSameSite()).toBe("lax");
    process.env.COOKIE_SAMESITE = "none"; // refusé : exige Secure + cross-site XHR, hors besoin
    expect(cookieSameSite()).toBe("strict");
    process.env.COOKIE_SAMESITE = "strict";
    expect(cookieSameSite()).toBe("strict");
  });

  it("login réel par défaut → cookie SameSite=Strict (comportement inchangé)", async () => {
    delete process.env.COOKIE_SAMESITE;
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(200);
    expect(texteSetCookie(r.headers)).toMatch(/SameSite=Strict/i);
  });

  it("login réel avec COOKIE_SAMESITE=lax → cookie SameSite=Lax (retour SCA cross-site joint)", async () => {
    process.env.COOKIE_SAMESITE = "lax";
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(200);
    expect(texteSetCookie(r.headers)).toMatch(/SameSite=Lax/i);
  });

  it("logout réel efface le cookie avec le même SameSite configuré", async () => {
    process.env.COOKIE_SAMESITE = "lax";
    const r = await request(app).post("/api/v1/auth/logout").send({});
    expect(r.status).toBe(200);
    expect(texteSetCookie(r.headers)).toMatch(/SameSite=Lax/i);
  });
});
