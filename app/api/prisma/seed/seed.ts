import { readFileSync } from "fs";
import { join } from "path";
import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

function parseCsvLine(line: string): string[] {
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

async function main() {
  // 1. Société de démo (valeurs génériques)
  const societe = await prisma.societe.upsert({
    where: { id: 1 },
    update: {},
    create: {
      denomination: "Société Démo",
      siren: "000000000",
      formeJuridique: "SCI",
      regimeFiscal: "IS",
      regimeTva: "REEL_NORMAL",
      typeSociete: "SCI",
      dateOuvertureExercice: "01/01/2026",
      guideInterne: "# Guide de comptabilité interne (modèle)\n\nÉcritures types de la société…",
    },
  });

  // 2. Utilisateur démo (mot de passe : demo1234)
  const hash = await argon2.hash("demo1234");
  await prisma.utilisateur.upsert({
    where: { email: "demo@compta.local" },
    update: {},
    create: { email: "demo@compta.local", passwordHash: hash, role: "CLOTURE", societeId: societe.id },
  });

  // 3. Journaux
  const journaux = [
    ["BQ", "Banque"],
    ["CA", "Caisse"],
    ["AC", "Achats"],
    ["VE", "Ventes"],
    ["OD", "Opérations diverses"],
  ] as const;
  for (const [code, libelle] of journaux) {
    await prisma.journal.upsert({
      where: { societeId_code: { societeId: societe.id, code } },
      update: {},
      create: { societeId: societe.id, code, libelle },
    });
  }

  // 4. Exercice 2026
  const exercice = await prisma.exercice.upsert({
    where: { societeId_annee: { societeId: societe.id, annee: 2026 } },
    update: {},
    create: {
      societeId: societe.id,
      annee: 2026,
      dateOuverture: "01/01/2026",
      planVersion: "2026",
    },
  });

  // 5. Plan comptable 2026 depuis le CSV
  const csv = readFileSync(join(__dirname, "pcg-2026.csv"), "utf8");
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

  // 6. Flux bancaires de démo + une règle d'affectation
  const fluxDemo = [
    { date: "05/12/2026", libelle: "PRLV SEPA FOURNISSEUR ALPHA", montant: -1240.0, reference: "8841", pieceNom: "avis-prelevement.pdf" },
    { date: "05/12/2026", libelle: "ABONNEMENT LOGICIEL COMPTABILITE", montant: -14.4, reference: "9912" },
    { date: "04/12/2026", libelle: "VIR INST RECU CLIENT BETA", montant: 3600.0, reference: "V118", pieceNom: "avis-virement.pdf" },
    { date: "03/12/2026", libelle: "FRAIS BANCAIRES MENSUELS", montant: -18.5, reference: "9001" },
    { date: "02/12/2026", libelle: "PRIME ASSURANCE MULTIRISQUE", montant: -320.0, reference: "A55" },
  ];
  for (const f of fluxDemo) {
    await prisma.fluxBancaire.create({ data: { societeId: societe.id, ...f } });
  }
  await prisma.regleAffectation.upsert({
    where: { id: 1 },
    update: {},
    create: {
      societeId: societe.id,
      nom: "Fournisseur ALPHA → honoraires/fournitures",
      critere: "libelle_contient",
      valeur: "FOURNISSEUR ALPHA",
      compteCode: "6226",
    },
  });

  console.log(`Seed OK : société #${societe.id}, exercice ${exercice.annee}, ${n} comptes PCG 2026, journaux ${journaux.length}, ${fluxDemo.length} flux bancaires, user demo@compta.local / demo1234`);
}

main().finally(() => prisma.$disconnect());
