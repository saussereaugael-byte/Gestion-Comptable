import { describe, expect, it } from "vitest";

import fs from "fs";
import path from "path";

import { SIREN_INTERDIT } from "./helpers";
import { SIREN_ENVIRONNEMENT_REEL } from "./setup-global";

/**
 * Règle d'anonymisation (plan-de-tests §5) : aucun jeu de test commité ne doit
 * contenir le SIREN de l'environnement réel (909130999). Ce test scanne statiquement
 * tous les fichiers de tests/ (fixtures inclus) et les seeds commités.
 */

const DOSSIER_TESTS = __dirname;
const SEEDS_COMMITES = [
  path.join(__dirname, "..", "prisma", "seed", "seed.ts"),
  path.join(__dirname, "..", "prisma", "seed", "socle.ts"),
];

function listerFichiers(dossier: string): string[] {
  const out: string[] = [];
  for (const entree of fs.readdirSync(dossier, { withFileTypes: true })) {
    const p = path.join(dossier, entree.name);
    if (entree.isDirectory()) out.push(...listerFichiers(p));
    else out.push(p);
  }
  return out;
}

describe("Anonymisation des jeux de données (SIREN environnement réel interdit)", () => {
  it("les deux constantes d'interdiction désignent le même SIREN", () => {
    expect(SIREN_INTERDIT).toBe("909130999");
    expect(SIREN_ENVIRONNEMENT_REEL).toBe(SIREN_INTERDIT);
  });

  it("aucun fichier de tests/ (fixtures inclus) ne contient le SIREN interdit", () => {
    // Exclus : fichiers contenant la constante elle-même (garde-fou + export helpers).
    const exclus = new Set(["anonymisation.test.ts", "setup-global.ts", "helpers.ts"]);
    const fichiers = listerFichiers(DOSSIER_TESTS).filter((f) => !exclus.has(path.basename(f)));
    for (const f of fichiers) {
      const contenu = fs.readFileSync(f, "utf8");
      expect(contenu.includes(SIREN_INTERDIT), `${f} contient le SIREN interdit`).toBe(false);
    }
  });

  it("les seeds commités (seed.ts, socle.ts) ne contiennent pas le SIREN interdit", () => {
    for (const f of SEEDS_COMMITES) {
      const contenu = fs.readFileSync(f, "utf8");
      expect(contenu.includes(SIREN_INTERDIT), `${f} contient le SIREN interdit`).toBe(false);
    }
  });
});
