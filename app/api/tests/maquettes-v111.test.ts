import { describe, it, expect } from "vitest";
import * as fs from "fs";
import * as path from "path";

// Conformité des maquettes statiques aux évolutions documentaires v1.11/1.12
// (lecture de fichiers, aucune BDD).

const MAQUETTES = path.join(__dirname, "..", "..", "..", "maquettes");
const lire = (f: string) => fs.readFileSync(path.join(MAQUETTES, f), "utf8");

describe("Maquette 11 — Configuration dédoublonnée (SFD v1.11 §6.8)", () => {
  const html = lire("11-configuration.html");

  it("ne contient plus les paramètres société / normes / droits & rôles", () => {
    expect(html).not.toMatch(/Paramètres société/i);
    expect(html).not.toMatch(/Normes comptables françaises applicables/i);
    expect(html).not.toMatch(/<h2>Droits &amp; rôles/i);
  });

  it("conserve les clés API et renvoie vers la page Organisation", () => {
    expect(html).toMatch(/Clés API/i);
    expect(html).toMatch(/15-organisation\.html/);
    expect(html).toMatch(/Dédoublonnage/);
  });

  it("contient les paramètres de contrôle transverses (JUS-33, CFG-02)", () => {
    expect(html).toMatch(/JUS-33/);
    expect(html).toMatch(/cle-ia-bloquante|bloquant/i);
  });
});

describe("Maquette 02 — Affectation : exonération versement associé 455 (JUS-26/27/28)", () => {
  const html = lire("02-affectation-bancaire.html");

  it("contient la ligne « versement associé » au compte 455 avec badge dédié", () => {
    expect(html).toMatch(/VERSEMENT ASSOCI/i);
    expect(html).toMatch(/455/);
    expect(html).toMatch(/Exonérée \(versement associé → 455\)/);
  });

  it("contient la case de dérogation manuelle JUS-27", () => {
    expect(html).toMatch(/Exonérer manuellement cette écriture \(JUS-27\)/);
    expect(html).toMatch(/exonerationJustificatif/);
  });
});

describe("Maquette 15 — Organisation : seule page infos société / normes / droits & rôles", () => {
  const html = lire("15-organisation.html");

  it("porte les 4 volets et mentionne la source unique (v1.11)", () => {
    expect(html).toMatch(/Informations société/);
    expect(html).toMatch(/Guide de comptabilité interne/);
    expect(html).toMatch(/Normes comptables/);
    expect(html).toMatch(/Droits &amp; rôles/);
    expect(html).toMatch(/seule page/i);
  });
});

describe("Maquette 17 — États : bilan détaillé + exports Bilan / Bilan + Résultat (SFD v1.15)", () => {
  const html = lire("17-etats-bilan-complet.html");

  it("remplace le bilan simplifié par un volet détaillé par compte", () => {
    expect(html).toMatch(/Bilan \(détail par compte/);
    expect(html).toMatch(/Total actif/);
    expect(html).toMatch(/Total passif/);
    expect(html).not.toMatch(/Bilan simplifié/);
  });

  it("propose l'export « Bilan + Résultat » une seule fois (haut de page) et une ligne d'exports par bloc", () => {
    expect((html.match(/Bilan \+ Résultat \(PDF\)/g) ?? []).length).toBe(1);
    expect(html).toMatch(/Bilan \(PDF\)/);
    expect(html).toMatch(/Bilan \(CSV\)/);
    expect(html).toMatch(/Compte de résultat \(PDF\)/);
    expect(html).toMatch(/Compte de résultat \(CSV\)/);
  });

  it("mentionne le visuel saisonnier actif reproduit sur les PDF et le multi-années par défaut (année + N-1)", () => {
    expect(html).toMatch(/visuel saisonnier actif/i);
    expect(html).toMatch(/année de la page \+ N-1/i);
    expect(html).toMatch(/plusieurs bilans/);
  });

  it("est référencée dans la galerie (index.html)", () => {
    expect(lire("index.html")).toMatch(/17-etats-bilan-complet\.html/);
  });
});
