import { readFileSync, readdirSync, existsSync } from "fs";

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

/** Résout le fichier de plan PCG pour une année d'exercice (DOC-06, multi-versions). */
export function fichierPlanPour(annee: number): { fichier: string; version: string } {
  const dispo = readdirSync(__dirname)
    .map((f) => /^pcg-(\d{4})\.csv$/.exec(f)?.[1])
    .filter((v): v is string => !!v)
    .map(Number)
    .sort((a, b) => a - b);
  const exact = dispo.find((v) => v === annee);
  const inferieures = dispo.filter((v) => v <= annee);
  const retenu = exact ?? inferieures[inferieures.length - 1] ?? dispo[0];
  return { fichier: `pcg-${retenu}.csv`, version: String(retenu) };
}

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

  // DOC-06 : version du plan PCG selon la date d'ouverture de l'exercice.
  // Si `pcg-<annee>.csv` n'existe pas, on retombe sur la version disponible la plus
  // proche (plus grande année <= annee, sinon la plus petite disponible) — le label
  // planVersion tracé est celui du fichier réellement chargé.
  const plan = fichierPlanPour(annee);
  const exercice = await prisma.exercice.upsert({
    where: { societeId_annee: { societeId, annee } },
    update: {},
    create: {
      societeId,
      annee,
      dateOuverture: `01/01/${annee}`,
      planVersion: plan.version,
    },
  });

  const csv = readFileSync(join(__dirname, plan.fichier), "utf8");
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
