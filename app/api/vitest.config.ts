import { defineConfig } from "vitest/config";

// SQLite mono-fichier : les suites s'exécutent séquentiellement pour éviter
// les conflits d'écriture (SQLITE_BUSY) entre fichiers de tests.
export default defineConfig({
  test: {
    fileParallelism: false,
    env: {
      // Base de test DÉDIÉE par défaut : jamais dev.db, qui peut contenir
      // l'environnement réel (SIREN 909130999 — voir tests/setup-global.ts).
      // En CI, DATABASE_URL est fixé explicitement dans le workflow et prioritaire.
      DATABASE_URL: process.env.DATABASE_URL ?? "file:./test.db",
      JWT_SECRET: "secret-de-test",
      // F1 : seuil de débit très haut en tests pour ne jamais déclencher de 429
      // intempestif dans la suite (les tests dédiés utilisent la factory à max explicite).
      RATE_LIMIT_MAX: "1000",
      // Durcissement callbacks publics : même filet (le test dédié fixe
      // RETOUR_RATE_LIMIT_MAX=3 AVANT l'import dynamique de server.ts).
      RETOUR_RATE_LIMIT_MAX: "1000",
      // Dossier de pièces DÉDIÉ aux tests : jamais data/pieces (dossier réel),
      // pour ne pas polluer l'environnement réel avec des fichiers de test.
      DOSSIER_PIECES: process.env.DOSSIER_PIECES ?? "data/pieces-test",
    },
    // Garde-fou : interrompt toute la suite si la base résolue contient
    // la société de l'environnement réel (SIREN 909130999).
    globalSetup: "./tests/setup-global.ts",
  },
});
