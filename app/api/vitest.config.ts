import { defineConfig } from "vitest/config";

// SQLite mono-fichier : les suites s'exécutent séquentiellement pour éviter
// les conflits d'écriture (SQLITE_BUSY) entre fichiers de tests.
export default defineConfig({
  test: {
    fileParallelism: false,
    env: {
      // En CI la base est créée par `prisma db push` (DATABASE_URL de .env) ;
      // on force ici la même résolution pour les runs locaux.
      DATABASE_URL: process.env.DATABASE_URL ?? "file:./dev.db",
      JWT_SECRET: "secret-de-test",
    },
  },
});
