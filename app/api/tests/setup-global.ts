import { PrismaClient } from "@prisma/client";

/**
 * SIREN de l'environnement RÉEL (SCI GAEL & ASEL) : interdit dans tous les jeux
 * de tests. Ne jamais commiter ce numéro (voir .gitignore : reset-gael-asel.ts).
 */
export const SIREN_ENVIRONNEMENT_REEL = "909130999";

/**
 * Garde-fou global (vitest globalSetup) : si la base résolue (DATABASE_URL)
 * contient la société de l'environnement réel, toute la suite de tests est
 * interrompue AVANT exécution — aucune donnée de test ne peut alors la toucher.
 * Requête en SQL brut sur la seule colonne `siren` (présente dans tous les schémas,
 * même une base ancienne) : robuste aux évolutions de schéma.
 */
export default async function setupGlobal(): Promise<void> {
  const prisma = new PrismaClient();
  try {
    const rows = await prisma.$queryRawUnsafe<Array<{ id: number }>>(
      'SELECT "id" FROM "Societe" WHERE "siren" = ?',
      SIREN_ENVIRONNEMENT_REEL,
    );
    if (rows.length > 0) {
      throw new Error(
        `GARDE-FOU : la base de test (${process.env.DATABASE_URL ?? "file:./test.db"}) contient la société ` +
          `de l'environnement réel (SIREN ${SIREN_ENVIRONNEMENT_REEL}, id ${rows[0].id}). ` +
          `Tests interrompus pour protéger l'environnement réel — utilisez une base dédiée (file:./test.db).`,
      );
    }
  } catch (e) {
    if (e instanceof Error && e.message.startsWith("GARDE-FOU")) throw e;
    // Table absente (base vierge) : rien à protéger.
    if (e instanceof Error && /no such table|does not exist/i.test(e.message)) return;
    throw e; // toute autre erreur ne doit pas être masquée
  } finally {
    await prisma.$disconnect();
  }
}
