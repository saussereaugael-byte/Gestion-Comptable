import { describe, it, expect } from "vitest";
import { genererPdf } from "../src/services/pdf.service";

describe("genererPdf (exports PDF états / EDI)", () => {
  it("chaque page référence son propre stream de contenu (pas elle-même) et le texte est présent", () => {
    const pdf = genererPdf("Compte de résultat — exercice 2", ["60 Fournitures : 600,00 EUR", "RÉSULTAT : 500,00 EUR"]);
    const brut = pdf.toString("latin1");
    expect(brut.startsWith("%PDF-")).toBe(true);
    // la page (obj 4) doit pointer /Contents 5 0 R (le stream), pas 4 0 R (elle-même) — sinon page vierge
    expect(brut).toContain("/Contents 5 0 R");
    expect(brut).not.toContain("/Contents 4 0 R");
    // le texte est bien dans le stream, avec /Length en octets latin1 (pas UTF-8)
    const m = brut.match(/5 0 obj\n<< \/Length (\d+) >>\nstream\n([\s\S]*?)\nendstream/);
    expect(m).not.toBeNull();
    expect(Number(m![1])).toBe(Buffer.byteLength(m![2], "latin1"));
    expect(m![2]).toContain("RÉSULTAT");
    // caractères hors latin1 ramenés à « - »
    expect(m![2]).toContain("Compte de résultat - exercice 2");
  });

  it("multi-pages : chaque page i référence le contenu 5+2i", () => {
    const lignes = Array.from({ length: 100 }, (_, i) => `ligne ${i}`);
    const brut = genererPdf("titre", lignes).toString("latin1");
    expect(brut).toContain("/Contents 5 0 R");
    expect(brut).toContain("/Contents 7 0 R"); // 2e page (45 lignes/page)
    expect(brut).toContain("/Count 3");
  });
});
