// F2 (STD §9.7, docs/mise-en-production-mvp-local.md §3) : en mode exposé
// (MODE_EXPOSE=true), ORIGINES_AUTORISEES est OBLIGATOIRE — sans elle, l'anti-CSRF
// est inactif et le CORS reflète toute origine (comportement dev). Fail-fast au
// démarrage de l'API. Écrit AVANT le correctif : échoue tant que le module
// src/http/exposition n'existe pas.
import { describe, it, expect, afterEach } from "vitest";
import { modeExpose, origininesAutorisees, verifierConfigurationExposition } from "../src/http/exposition";

describe("F2 — mode exposé : ORIGINES_AUTORISEES obligatoire", () => {
  const modeInitial = process.env.MODE_EXPOSE;
  const originesInitiales = process.env.ORIGINES_AUTORISEES;

  afterEach(() => {
    if (modeInitial === undefined) delete process.env.MODE_EXPOSE;
    else process.env.MODE_EXPOSE = modeInitial;
    if (originesInitiales === undefined) delete process.env.ORIGINES_AUTORISEES;
    else process.env.ORIGINES_AUTORISEES = originesInitiales;
  });

  it("modeExpose() est faux par défaut et vrai pour « true » (casse/espaces tolérés)", () => {
    delete process.env.MODE_EXPOSE;
    expect(modeExpose()).toBe(false);
    process.env.MODE_EXPOSE = "true";
    expect(modeExpose()).toBe(true);
    process.env.MODE_EXPOSE = " TRUE ";
    expect(modeExpose()).toBe(true);
    process.env.MODE_EXPOSE = "false";
    expect(modeExpose()).toBe(false);
    process.env.MODE_EXPOSE = "1";
    expect(modeExpose()).toBe(false);
  });

  it("origininesAutorisees() parse la liste (virgules, espaces) et vide → []", () => {
    process.env.ORIGINES_AUTORISEES = "https://a.exemple.fr, https://b.exemple.fr ,";
    expect(origininesAutorisees()).toEqual(["https://a.exemple.fr", "https://b.exemple.fr"]);
    process.env.ORIGINES_AUTORISEES = "  ";
    expect(origininesAutorisees()).toEqual([]);
    delete process.env.ORIGINES_AUTORISEES;
    expect(origininesAutorisees()).toEqual([]);
  });

  it("mode exposé SANS ORIGINES_AUTORISEES → refuse de démarrer (fail-fast)", () => {
    process.env.MODE_EXPOSE = "true";
    delete process.env.ORIGINES_AUTORISEES;
    expect(() => verifierConfigurationExposition()).toThrow(/ORIGINES_AUTORISEES/);
    process.env.ORIGINES_AUTORISEES = "   ";
    expect(() => verifierConfigurationExposition()).toThrow(/ORIGINES_AUTORISEES/);
  });

  it("mode exposé AVEC ORIGINES_AUTORISEES → démarrage autorisé", () => {
    process.env.MODE_EXPOSE = "true";
    process.env.ORIGINES_AUTORISEES = "https://compta.exemple-tunnel.fr";
    expect(() => verifierConfigurationExposition()).not.toThrow();
  });

  it("mode non exposé (dev local) sans ORIGINES_AUTORISEES → démarrage autorisé", () => {
    delete process.env.MODE_EXPOSE;
    delete process.env.ORIGINES_AUTORISEES;
    expect(() => verifierConfigurationExposition()).not.toThrow();
  });
});
