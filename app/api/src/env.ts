import path from "path";

/**
 * Chargement explicite du .env de la racine API (app/api/.env).
 *
 * Pourquoi ce module : tsx ne charge le .env que depuis le dossier du POINT
 * D'ENTRÉE — `npx tsx src/server.ts` cherchait donc `src/.env` (inexistant) et
 * le .env réel n'était jamais chargé en conditions réelles (lancement portail,
 * npm run dev, npm start) :
 * - JWT_SECRET retombait sur le secret éphémère généré au boot → toutes les
 *   sessions (cookie HttpOnly + tokens) étaient invalidées à CHAQUE redémarrage
 *   de l'API (facteur direct de l'anomalie « perte du contexte société ») ;
 * - SHINE_*, ORIGINES_AUTORISEES, FRONT_URL… étaient ignorés.
 * Prisma chargeait son propre .env, ce qui masquait le problème pour DATABASE_URL.
 *
 * Sémantique : process.loadEnvFile n'écrase JAMAIS une variable déjà définie —
 * les variables d'environnement explicites et la config vitest (DATABASE_URL /
 * JWT_SECRET de test dédiés) gardent donc toujours la priorité.
 *
 * Ce module doit rester importé EN PREMIER dans server.ts, avant tout module
 * qui lit process.env à son chargement (auth.ts, http/middlewares.ts).
 */
try {
  // __dirname = app/api/src (tsx) ou app/api/dist (build tsc) → .. = racine API.
  process.loadEnvFile(path.resolve(__dirname, "..", ".env"));
} catch {
  // .env absent (CI, déploiement sans .env) : on continue avec l'environnement courant.
}
