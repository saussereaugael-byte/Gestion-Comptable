import { describe, it, expect } from "vitest";
import { readFileSync } from "fs";
import path from "path";

// Conformité de la maquette 15-organisation.html (SFD §6.12 v1.10 ORG-01…06 + RGAA §6.11 / ACC-01…08).
// Fichier statique uniquement : aucune base de données impliquée.

const racine = path.resolve(__dirname, "..", "..", ".."); // app/api/tests → racine du dépôt
const html = readFileSync(path.join(racine, "maquettes", "15-organisation.html"), "utf-8");
const indexHtml = readFileSync(path.join(racine, "maquettes", "index.html"), "utf-8");
const readme = readFileSync(path.join(racine, "maquettes", "README.md"), "utf-8");

/** Extrait la section d'un volet à partir de son titre <h2> jusqu'au <h2> suivant. */
function volet(titre: string): string {
  const i = html.indexOf(titre);
  expect(i, `volet introuvable : ${titre}`).toBeGreaterThan(-1);
  const j = html.indexOf("<h2", i + titre.length);
  return j === -1 ? html.slice(i) : html.slice(i, j);
}

describe("Maquette 15 — Organisation (ORG-01…06)", () => {
  describe("structure et RGAA de base (ORG-06 / ACC-01…08)", () => {
    it("doctype, lang fr, title unique, un seul h1", () => {
      expect(html.toLowerCase().startsWith("<!doctype html>")).toBe(true);
      expect(html).toContain('lang="fr"');
      expect((html.match(/<title>/g) || []).length).toBe(1);
      expect((html.match(/<h1>/g) || []).length).toBe(1);
      expect(html).toMatch(/<h1>\s*Organisation\s*<\/h1>/); // titre de l'écran : Organisation (SFD §6.12 v1.10)
    });

    it("skip link vers #contenu et fil d'Ariane", () => {
      expect(html).toContain('class="skip-link" href="#contenu"');
      expect(html).toContain('id="contenu"');
      expect(html).toContain('aria-label="Fil d\'Ariane"');
    });

    it("chaque champ (input/select) a une étiquette associée (label for)", () => {
      const ids = [...html.matchAll(/<(?:input|select|textarea)\b[^>]*\bid="([^"]+)"/g)].map((m) => m[1]);
      expect(ids.length).toBeGreaterThan(0);
      for (const id of ids) {
        expect(html, `champ sans label for : ${id}`).toContain(`for="${id}"`);
      }
    });

    it("tableaux scopés : th scope=col et caption sur le tableau des rôles", () => {
      expect(html).toContain('th scope="col"');
      expect(volet("Droits &amp; rôles")).toContain("<caption");
    });
  });

  describe("volets métier (ORG-01…05)", () => {
    it("ORG-01 : les 4 volets sont présents dans la page (infos société, guide, normes, droits & rôles)", () => {
      expect(html).toContain("Informations société");
      expect(html).toContain("Guide de comptabilité interne");
      expect(html).toContain("Normes comptables");
      expect(html).toContain("Droits &amp; rôles");
    });

    it("ORG-02 : champ SIREN/SIRET avec récupération automatique + badge utilisateur actif « vous »", () => {
      const s = volet("Informations société");
      expect(s).toMatch(/SIREN|SIRET/);
      expect(s).toMatch(/[Rr]écupération automatique/);
      expect(html).toContain("vous"); // badge « vous » sur l'utilisateur courant
    });

    it("ORG-03 : volet guide en lecture seule (aucun champ d'édition texte) + chargement manuel par fichier (SFD v1.16)", () => {
      const g = volet("Guide de comptabilité interne");
      expect(g).toContain("lecture seule");
      // pas d'édition de texte, mais un sélecteur de fichier autorisé (chargement manuel du guide)
      expect(g).not.toMatch(/<(textarea|select)\b/);
      expect(g).not.toMatch(/<input[^>]*type="text"/);
      expect(g).toMatch(/<input[^>]*type="file"/);
      expect(g).toMatch(/Charger le guide/);
      expect(g).toContain("chaque année");
    });

    it("ORG-04 : volet normes comptables avec les référentiels applicables", () => {
      const n = volet("Normes comptables");
      expect(n).toContain("ANC n° 2014-03");
      expect(n).toContain("NF Z 42-020");
      expect(n).toContain("art. 289 CGI");
      expect(n).toContain("Société numérique");
      expect(n).toContain("SCI");
    });

    it("ORG-05 : tableau des utilisateurs de la société, rôles SAISIE/VALIDATION/CLÔTURE éditables, utilisateur courant non modifiable", () => {
      const s = volet("Droits &amp; rôles");
      const lignes = (s.match(/<tr>/g) || []).length;
      expect(lignes).toBeGreaterThanOrEqual(4); // en-tête + au moins 3 utilisateurs
      for (const role of ["SAISIE", "VALIDATION", "CLÔTURE"]) {
        expect(s, `option de rôle manquante : ${role}`).toMatch(new RegExp(`<option[^>]*>${role}</option>`));
      }
      expect(s).toContain("vous"); // badge « vous » sur l'utilisateur courant
      expect(s).toContain("Enregistrer les rôles");
    });
  });

  describe("référencement galerie", () => {
    it("index.html et README.md référencent la maquette 15", () => {
      expect(indexHtml).toContain("15-organisation.html");
      expect(readme).toContain("15-organisation.html");
    });
  });
});
