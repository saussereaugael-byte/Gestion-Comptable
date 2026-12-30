import { describe, it, expect } from "vitest";
import { genererPdf, genererPdfTableau } from "../src/services/pdf.service";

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

describe("genererPdfTableau — repli des libellés longs (chevauchement colonne %)", () => {
  it("un libellé de compte long est rendu sur 2 lignes (deux Tj) et non en une seule ligne qui déborde", () => {
    const long = "Dotations aux amortissements et aux provisions sur immobilisations corporelles et incorporelles d'exploitation";
    const pdf = genererPdfTableau({
      titre: "Compte de résultats",
      periode: "Exercice 2026",
      colonnes: ["%", "Balance 2026 (€)", "Balance N-1 (€)"],
      societe: { nom: "Société Test", siren: "000000001" },
      lignes: [
        { classe: "compte", libelle: long, compte: "6811", pct: "1,0%", valeurs: ["250,00", "300,00"] },
        { classe: "sous", libelle: "Groupe 68 court", n: undefined as never, pct: "", valeurs: ["250,00", "300,00"] } as never,
      ],
    });
    const brut = pdf.toString("latin1");
    // le libellé long n'est PAS tracé en un seul bloc : au moins deux fragments distincts
    expect(brut).not.toContain(`(${long})`);
    const m = brut.match(/stream\n([\s\S]*?)\nendstream/);
    expect(m).not.toBeNull();
    const stream = m![1];
    // les deux lignes du libellé replié sont présentes, chacune dans son propre Tj
    const tjs = stream.match(/\(([^)]*)\) Tj/g) ?? [];
    const part1 = tjs.find((t) => t.includes("Dotations aux amortissements"));
    const part2 = tjs.find((t) => t.includes("corporelles") && !t.includes("Dotations"));
    expect(part1).toBeTruthy();
    expect(part2).toBeTruthy();
    // non-chevauchement : toute ligne de libellé tracée à gauche de la colonne % (x < 400)
    // doit finir avant x=400 (largeur estimée = longueur × taille × 0.5, même règle que le rendu)
    const X_PCT = 400;
    const draws = stream.match(/BT \/F[12] [\d.]+ Tf (\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) Td \(([^)]*)\) Tj ET/g) ?? [];
    for (const d of draws) {
      const m2 = d.match(/Tf (\d+(?:\.\d+)?) (\d+(?:\.\d+)?) (-?\d+(?:\.\d+)?) Td \(([^)]*)\) Tj/);
      if (!m2) continue;
      const size = Number(m2[1]);
      const x = Number(m2[2]);
      const contenu = m2[4];
      if (x >= X_PCT) continue; // colonne % ou colonnes d'années : alignées à droite, hors sujet
      expect(x + contenu.length * size * 0.5).toBeLessThanOrEqual(X_PCT);
    }
  });
});
