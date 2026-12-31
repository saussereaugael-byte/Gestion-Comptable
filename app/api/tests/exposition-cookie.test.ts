// F4 (STD §9.7, docs/mise-en-production-mvp-local.md §3) : drapeau Secure du cookie
// de session PARAMÉTRABLE (COOKIE_SECURE) — aujourd'hui lié à NODE_ENV === "production",
// ce qui ne permet pas d'exposer via tunnel HTTPS sans casser l'accès local http
// (et inversement). Repli sur NODE_ENV quand COOKIE_SECURE est absent (compatibilité).
// Écrit AVANT le correctif : échoue tant que `cookieSecure` n'existe pas et que le
// cookie réel ne suit pas COOKIE_SECURE.
import { describe, it, expect, beforeAll, afterEach } from "vitest";
import request from "supertest";
import app from "../src/server";
import { TEST_EMAIL, TEST_PASSWORD, assurerSocleTest } from "./helpers";
import { cookieSecure } from "../src/http/exposition";

// Autonome : crée le socle de test (société + utilisateur) même exécuté seul.
beforeAll(async () => {
  await assurerSocleTest();
});

const cookieInitial = process.env.COOKIE_SECURE;
const nodeEnvInitial = process.env.NODE_ENV;

afterEach(() => {
  if (cookieInitial === undefined) delete process.env.COOKIE_SECURE;
  else process.env.COOKIE_SECURE = cookieInitial;
  if (nodeEnvInitial === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = nodeEnvInitial;
});

function texteSetCookie(headers: Record<string, unknown>): string {
  const sc = headers["set-cookie"];
  return Array.isArray(sc) ? sc.join(" ; ") : String(sc ?? "");
}

describe("F4 — cookie Secure paramétrable (COOKIE_SECURE)", () => {
  it("cookieSecure() : repli NODE_ENV si COOKIE_SECURE absent, sinon COOKIE_SECURE prime", () => {
    delete process.env.COOKIE_SECURE;
    delete process.env.NODE_ENV;
    expect(cookieSecure()).toBe(false);
    process.env.NODE_ENV = "production";
    expect(cookieSecure()).toBe(true);
    process.env.COOKIE_SECURE = "false";
    expect(cookieSecure()).toBe(false); // COOKIE_SECURE prime sur NODE_ENV
    process.env.COOKIE_SECURE = "true";
    delete process.env.NODE_ENV;
    expect(cookieSecure()).toBe(true);
    process.env.COOKIE_SECURE = " TRUE ";
    expect(cookieSecure()).toBe(true);
  });

  it("login réel avec COOKIE_SECURE=true → cookie marqué Secure", async () => {
    process.env.COOKIE_SECURE = "true";
    delete process.env.NODE_ENV;
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(200);
    expect(texteSetCookie(r.headers)).toMatch(/Secure/i);
  });

  it("login réel avec COOKIE_SECURE=false → cookie SANS Secure (accès local http préservé)", async () => {
    process.env.COOKIE_SECURE = "false";
    process.env.NODE_ENV = "production"; // même en « production », COOKIE_SECURE=false prime
    const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
    expect(r.status).toBe(200);
    expect(texteSetCookie(r.headers)).not.toMatch(/; Secure/i);
  });
});
