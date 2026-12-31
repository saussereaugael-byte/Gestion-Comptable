import type { ErrorRequestHandler } from "express";

/**
 * Filet de sécurité anti-crash — anomalie du 31/12/2026 (« perte de tout le
 * contexte société » dès qu'on changeait d'écran).
 *
 * Express 4 ne transmet PAS les rejets des handlers async au middleware
 * d'erreur : une erreur non attrapée dans une route (ex. erreur Prisma sur une
 * colonne absente) devenait un `unhandledRejection` qui, sous Node ≥ 15, tuait
 * le processus. L'API mourait, plus aucune requête n'aboutissait et les
 * sessions étaient perdues — d'où la « perte de contexte » globale.
 *
 * Ces handlers journalisent l'erreur et maintiennent l'API en vie : la requête
 * fautive échoue seule (timeout côté client) au lieu d'emporter tout le serveur.
 * L'import de ce module (effet de bord) suffit à armer les filets.
 *
 * Compromis assumé pour ce MVP local : on privilégie la disponibilité. Une
 * `uncaughtException` peut laisser un état inconsistant — à investiguer dans
 * server.log et à corriger à la source plutôt qu'à masquer durablement.
 */
process.on("unhandledRejection", (reason) => {
  console.error("[erreurs] Rejet de promesse non géré — requête en échec, API maintenue en vie :", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[erreurs] Exception non capturée — API maintenue en vie, à investiguer :", err);
});

/** Middleware d'erreur Express (erreurs synchrones et `next(err)`) : 500 JSON propre. */
export const gestionnaireErreurs: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error("[erreurs] Erreur de route :", err);
  if (res.headersSent) return;
  res.status(500).json({ code: "ERREUR_INTERNE", message: "Erreur interne du serveur" });
};
