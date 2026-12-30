import { PrismaClient } from "@prisma/client";

/**
 * Client Prisma partagé (singleton) — chantier 4, étape 0 (docs/plan-decoupage-server.md).
 * Centralise l'instance pour server.ts et les futurs modules http/ et routes/,
 * afin d'éviter les multiples `new PrismaClient()` dispersés.
 * L'instanciation a lieu au chargement du module (comme auparavant dans server.ts) :
 * le comportement de résolution de DATABASE_URL est inchangé.
 */
export const prisma = new PrismaClient();
