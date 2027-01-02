// DOIT rester le 1er import : charge app/api/.env avant tout module lisant
// process.env à son chargement (auth.ts, http/middlewares.ts) — tsx ne charge
// le .env que depuis le dossier du point d'entrée (src/), donc sans ce module
// le .env réel n'était jamais chargé en conditions réelles (voir src/env.ts).
import "./env";
import express from "express";
import helmet from "helmet";
import { antiCsrf, middlewareCors, parseurJson } from "./http/middlewares";
import { gestionnaireErreurs } from "./http/erreurs";
import { verifierConfigurationExposition } from "./http/exposition"; // F2 : fail-fast mode exposé
import banqueOauthRouter from "./routes/banque-oauth";
import tvaRouter from "./routes/tva";
import ediRouter from "./routes/edi";
import configurationRouter from "./routes/configuration";
import clotureRouter from "./routes/cloture";
import exportsRouter from "./routes/exports";
import authRouter from "./routes/auth";
import referentielsRouter from "./routes/referentiels";
import organisationRouter from "./routes/organisation";
import odRouter from "./routes/od";
import tableauxDeBordRouter from "./routes/tableaux-de-bord";
import fluxRouter from "./routes/flux";
import banqueRouter from "./routes/banque";
import connexionsBancairesRouter from "./routes/connexions-bancaires";
import piecesRouter from "./routes/pieces";
import ecrituresRouter from "./routes/ecritures";
import etatsRouter from "./routes/etats";
import facturesRouter from "./routes/factures";

const app = express();

// Durcissement callbacks publics (STD §9.7, guide MEP §7.2 — tunnel cantonné) : derrière
// un tunnel/proxy (cloudflared), TRUST_PROXY=1 fait de req.ip l'IP client réelle pour le
// rate-limit par IP — sans lui, tous les clients partagent l'IP du proxy. Entier N ≥ 1 =
// nombre de sauts de confiance ; absent/« false »/« 0 »/invalide → ne rien régler
// (défaut Express, req.ip = adresse du pair).
export function trustProxyHops(): number | null {
  const v = (process.env.TRUST_PROXY || "").trim().toLowerCase();
  if (!v || v === "false" || v === "0") return null;
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 ? n : null;
}
const sautsConfiance = trustProxyHops();
if (sautsConfiance !== null) app.set("trust proxy", sautsConfiance);
// Ordre de montage contractuel des middlewares globaux (helmet → cors → anti-CSRF →
// express.json → routeurs) : ne pas modifier (docs/plan-decoupage-server.md §4).
app.use(helmet());
app.use(middlewareCors);
app.use(antiCsrf);
app.use(parseurJson);

// Routeurs métier — l'ordre relatif des app.use est contractuel (matching Express) :
// ne pas réordonner (docs/plan-decoupage-server.md §2 et §4).
app.use("/api/v1", authRouter);

app.use("/api/v1", referentielsRouter);

app.use("/api/v1", organisationRouter);

app.use("/api/v1", ecrituresRouter);

app.use("/api/v1", etatsRouter);

app.use("/api/v1/exports", exportsRouter);

app.use("/api/v1/configuration", configurationRouter);

app.use("/api/v1", fluxRouter);

app.use("/api/v1", piecesRouter);

app.use("/api/v1", tableauxDeBordRouter);

app.use("/api/v1", clotureRouter);

app.use("/api/v1", odRouter);

app.use("/api/v1", banqueRouter);

// Identifiants chiffrés au repos (cleApi BANQUE_<FOURNISSEUR>, AES-256-GCM), jamais renvoyés.
// OAuth2 Shine par redirection (authorization_code) : /SHINE/oauth/autoriser + /SHINE/oauth/callback.
app.use("/api/v1/connexions-bancaires", banqueOauthRouter);
app.use("/api/v1", connexionsBancairesRouter);

app.use("/api/v1/tva", tvaRouter);

app.use("/api/v1", facturesRouter);

app.use("/api/v1/edi", ediRouter);

app.get("/api/v1/health", (_req, res) => res.json({ status: "ok" }));

// Filet anti-crash : middleware d'erreur Express monté EN DERNIER (après tous
// les routeurs) + handlers process armés par l'import de ./http/erreurs — une
// erreur de route ne doit plus jamais tuer l'API (anomalie du 31/12/2026).
app.use(gestionnaireErreurs);

const PORT = Number(process.env.PORT || 5060);
// F7 (STD §9.7, docs/mise-en-production-mvp-local.md §3) : par défaut l'API n'écoute
// QUE sur le loopback — jamais sur toutes les interfaces (0.0.0.0), qui la rendrait
// joignable depuis le LAN sans passer par le tunnel ni le portail « accueil ».
// HOST permet de cibler explicitement une autre interface (déploiement SaaS).
export const HOTE_PAR_DEFAUT = "127.0.0.1";
export function hoteEcoute(): string {
  const hote = (process.env.HOST || "").trim();
  return hote || HOTE_PAR_DEFAUT;
}
if (require.main === module) {
  // F2 : fail-fast déterministe — le filet uncaughtException de http/erreurs.ts
  // maintiendrait sinon le processus en vie SANS écouter (processus zombie).
  try {
    verifierConfigurationExposition();
  } catch (err) {
    console.error(`[exposition] ${(err as Error).message}`);
    process.exit(1);
  }
  const hote = hoteEcoute();
  app.listen(PORT, hote, () => console.log(`compta-api démarrée sur http://${hote}:${PORT}`));
}

export default app;
