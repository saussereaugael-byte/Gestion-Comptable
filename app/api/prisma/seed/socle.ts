import { readFileSync } from "fs";

import { join } from "path";

import type { PrismaClient } from "@prisma/client";

/**
 * Socle commun à toute société : journaux standards, exercice et plan comptable
 * (PCG) de l'année, depuis le CSV `pcg-<annee>.csv`.
 * Utilisé par le reset de production (reset-gael-asel.ts) et par les tests.
 */

export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (inQuotes) {
      if (c === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; } else inQuotes = false;
      } else cur += c;
    } else if (c === '"') inQuotes = true;
    else if (c === ",") { out.push(cur); cur = ""; }
    else cur += c;
  }
  out.push(cur);
  return out;
}

export const JOURNAUX_STANDARDS = [
  ["BQ", "Banque"],
  ["CA", "Caisse"],
  ["AC", "Achats"],
  ["VE", "Ventes"],
  ["OD", "Opérations diverses"],
] as const;

export async function creerSocleSociete(
  prisma: PrismaClient,
  societeId: number,
  annee = 2026
): Promise<{ exerciceId: number; comptes: number }> {
  for (const [code, libelle] of JOURNAUX_STANDARDS) {
    await prisma.journal.upsert({
      where: { societeId_code: { societeId, code } },
      update: {},
      create: { societeId, code, libelle },
    });
  }

  const exercice = await prisma.exercice.upsert({
    where: { societeId_annee: { societeId, annee } },
    update: {},
    create: {
      societeId,
      annee,
      dateOuverture: `01/01/${annee}`,
      planVersion: String(annee),
    },
  });

  const csv = readFileSync(join(__dirname, `pcg-${annee}.csv`), "utf8");
  const lines = csv.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const header = parseCsvLine(lines[0]);
  const idx = Object.fromEntries(header.map((h, i) => [h, i]));
  let n = 0;
  for (const line of lines.slice(1)) {
    const cols = parseCsvLine(line);
    const code = cols[idx["code"]];
    if (!code || !/^\d+$/.test(code)) continue;
    await prisma.compte.upsert({
      where: { exerciceId_code: { exerciceId: exercice.id, code } },
      update: {},
      create: {
        exerciceId: exercice.id,
        code,
        libelle: cols[idx["libelle"]] ?? code,
        classe: Number(cols[idx["classe"]] ?? code[0]),
        sensUsuel: cols[idx["sens_usuel"]] ?? "mixte",
      },
    });
    n++;
  }
  return { exerciceId: exercice.id, comptes: n };
}
