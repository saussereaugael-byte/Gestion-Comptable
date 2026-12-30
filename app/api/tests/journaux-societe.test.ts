import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest } from "./helpers";
import { creerSocleSociete } from "../prisma/seed/socle";
import { creerEcriture } from "../src/services/compta.service";

const prisma = new PrismaClient();

// Chantier 2 (docs/revue-chantiers.md) — filtrage societeId des journaux.
// creerEcriture doit résoudre le journal DANS la société de l'exercice (clé composite
// societeId_code), jamais le journal d'une autre société à code identique.
// Tests au niveau SERVICE (le filtrage est garanti dans le métier, pas seulement en route).

let societeAId = 0;
let societeBId = 0;
let exerciceAId = 0;
let exerciceBId = 0;

const LIGNES = [
  { compteCode: "6226", libelle: "Honoraires", debit: 100, credit: 0 },
  { compteCode: "512", libelle: "Banque", debit: 0, credit: 100 },
];

beforeAll(async () => {
  const socle = await assurerSocleTest(); // société A « Societe Test » + journaux BQ/CA/AC/VE/OD
  societeAId = socle.societeId;
  exerciceAId = (await prisma.exercice.findFirstOrThrow({ where: { societeId: societeAId, annee: 2026 } })).id;

  // Société B avec les MÊMES codes de journaux (BQ/CA/AC/VE/OD) — siren fictif, idempotent.
  let s = await prisma.societe.findFirst({ where: { siren: "888888888" } });
  if (!s) {
    s = await prisma.societe.create({
      data: { denomination: "Société B Journaux", siren: "888888888", dateOuvertureExercice: "01/01/2026" },
    });
  }
  societeBId = s.id;
  const exB = await prisma.exercice.findFirst({ where: { societeId: societeBId, annee: 2026 } });
  if (!exB) await creerSocleSociete(prisma, societeBId, 2026);
  exerciceBId = (await prisma.exercice.findFirstOrThrow({ where: { societeId: societeBId, annee: 2026 } })).id;

  // Journal propre à la société B uniquement (code « ZX ») pour le cas inter-sociétés.
  await prisma.journal.upsert({
    where: { societeId_code: { societeId: societeBId, code: "ZX" } },
    update: {},
    create: { societeId: societeBId, code: "ZX", libelle: "Journal propre B" },
  });
}, 30000);

afterAll(async () => {
  // Nettoyage des écritures de test puis de la société B.
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: { libelle: { startsWith: "TEST-JOURNAL-" } } } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: { libelle: { startsWith: "TEST-JOURNAL-" } } }).catch(() => undefined);
  await prisma.journal.deleteMany({ where: { societeId: societeBId } }).catch(() => undefined);
  await prisma.exercice.deleteMany({ where: { societeId: societeBId } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: societeBId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Chantier 2 — filtrage societeId des journaux dans creerEcriture", () => {
  it("deux sociétés avec le même code « OD » : l'écriture de A utilise le journal OD de A", async () => {
    const odA = await prisma.journal.findUniqueOrThrow({ where: { societeId_code: { societeId: societeAId, code: "OD" } } });
    const e = await creerEcriture(exerciceAId, { journalCode: "OD", date: "10/12/2026", libelle: "TEST-JOURNAL-A-OD", origine: "MANUELLE", lignes: LIGNES });
    expect(e.journalId).toBe(odA.id);
    expect(e.journal.societeId).toBe(societeAId);
  });

  it("deux sociétés avec le même code « OD » : l'écriture de B utilise le journal OD de B (pas celui de A)", async () => {
    const odA = await prisma.journal.findUniqueOrThrow({ where: { societeId_code: { societeId: societeAId, code: "OD" } } });
    const odB = await prisma.journal.findUniqueOrThrow({ where: { societeId_code: { societeId: societeBId, code: "OD" } } });
    // Les deux journaux portent le même code mais sont distinctes.
    expect(odA.id).not.toBe(odB.id);
    const e = await creerEcriture(exerciceBId, { journalCode: "OD", date: "10/12/2026", libelle: "TEST-JOURNAL-B-OD", origine: "MANUELLE", lignes: LIGNES });
    expect(e.journalId).toBe(odB.id);
    expect(e.journalId).not.toBe(odA.id);
    expect(e.journal.societeId).toBe(societeBId);
  });

  it("tentative inter-sociétés : un code de journal propre à B (« ZX ») est introuvable depuis A", async () => {
    // « ZX » n'existe que dans la société B. Depuis l'exercice de A, il doit être introuvable
    // (erreur explicite neutre, sans révéler le journal de B).
    await expect(
      creerEcriture(exerciceAId, { journalCode: "ZX", date: "10/12/2026", libelle: "TEST-JOURNAL-A-ZX", origine: "MANUELLE", lignes: LIGNES }),
    ).rejects.toThrow(/Journal introuvable/i);
    // Et aucune écriture ne doit avoir été créée.
    const nb = await prisma.ecriture.count({ where: { libelle: "TEST-JOURNAL-A-ZX" } });
    expect(nb).toBe(0);
  });

  it("un code de journal inexistant dans les deux sociétés reste introuvable", async () => {
    await expect(
      creerEcriture(exerciceAId, { journalCode: "ZZZ", date: "10/12/2026", libelle: "TEST-JOURNAL-A-ZZZ", origine: "MANUELLE", lignes: LIGNES }),
    ).rejects.toThrow(/Journal introuvable/i);
  });
});
