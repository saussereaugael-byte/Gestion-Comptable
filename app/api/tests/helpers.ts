import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";
import request from "supertest";
import app from "../src/server";
import { creerSocleSociete } from "../prisma/seed/socle";

export const TEST_EMAIL = "test@compta.local";
export const TEST_PASSWORD = "Test-1234!x";

/**
 * SIREN de l'environnement réel (SCI GAEL & ASEL) : INTERDIT dans tous les jeux
 * de tests et fixtures (voir plan-de-tests §5 et tests/setup-global.ts).
 */
export const SIREN_INTERDIT = "909130999";

/**
 * Socle de test autonome : la base peut être vide (plus de compte de démo seedé).
 * - upsert la société « Societe Test » (siren 000000001)
 * - crée journaux + exercice 2026 + plan comptable PCG 2026 via creerSocleSociete
 * - recrée la règle d'affectation du seed de démo (FOURNISSEUR ALPHA → 6226)
 * - upsert l'utilisateur TEST_EMAIL (hash argon2, rôle CLOTURE)
 * Idempotent : appelable depuis chaque beforeAll (ou via loginTest).
 * Mémoïsé par processus de test : les appels suivants ne relancent pas les upserts.
 */
let socleCache: { societeId: number; userId: number } | null = null;

export async function assurerSocleTest(): Promise<{ societeId: number; userId: number }> {
  if (socleCache) return socleCache;
  const prisma = new PrismaClient();
  try {
    let societe = await prisma.societe.findFirst({ where: { siren: "000000001" } });
    if (!societe) {
      societe = await prisma.societe.create({
        data: {
          denomination: "Societe Test",
          siren: "000000001",
          formeJuridique: "SCI",
          typeSociete: "SCI",
          regimeFiscal: "IS",
          regimeTva: "REEL_NORMAL",
          dateOuvertureExercice: "01/01/2026",
        },
      });
    }
    await creerSocleSociete(prisma, societe.id, 2026);
    // Règle d'affectation équivalente au seed de démo (utilisée par affectation.test.ts)
    const regle = await prisma.regleAffectation.findFirst({
      where: { societeId: societe.id, critere: "libelle_contient", valeur: "FOURNISSEUR ALPHA" },
    });
    if (!regle) {
      await prisma.regleAffectation.create({
        data: {
          societeId: societe.id,
          nom: "Fournisseur ALPHA → honoraires/fournitures",
          critere: "libelle_contient",
          valeur: "FOURNISSEUR ALPHA",
          compteCode: "6226",
        },
      });
    }
    const hash = await argon2.hash(TEST_PASSWORD);
    const user = await prisma.utilisateur.upsert({
      where: { email: TEST_EMAIL },
      update: { passwordHash: hash, role: "CLOTURE", societeId: societe.id, totpSecret: null },
      create: { email: TEST_EMAIL, passwordHash: hash, role: "CLOTURE", societeId: societe.id },
    });
    socleCache = { societeId: societe.id, userId: user.id };
    return socleCache;
  } finally {
    await prisma.$disconnect();
  }
}

/** Assure le socle de test puis renvoie un token JWT frais pour TEST_EMAIL. */
export async function loginTest(): Promise<string> {
  await assurerSocleTest();
  const r = await request(app).post("/api/v1/auth/login").send({ email: TEST_EMAIL, password: TEST_PASSWORD });
  if (r.status !== 200) {
    throw new Error(`loginTest: login refusé (statut ${r.status}) : ${JSON.stringify(r.body)}`);
  }
  return r.body.token;
}
