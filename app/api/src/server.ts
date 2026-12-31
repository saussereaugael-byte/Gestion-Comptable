import express from "express";
import helmet from "helmet";
import { antiCsrf, middlewareCors, parseurJson } from "./http/middlewares";
import { ocrImage } from "./services/ocr.service";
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
// Ordre de montage contractuel des middlewares globaux (helmet → cors → anti-CSRF →
// express.json → routeurs) : ne pas modifier (docs/plan-decoupage-server.md §4).
// Définitions déplacées dans http/middlewares.ts (chantier 4, étape 0, incrément 3).
app.use(helmet());
app.use(middlewareCors);
app.use(antiCsrf);
app.use(parseurJson);

// ---------- Auth : routes extraites dans routes/auth.ts (chantier 4, étape 2) ----------
app.use("/api/v1", authRouter);

// ---------- Référentiels : routes extraites dans routes/referentiels.ts (chantier 4, étape 2) ----------
app.use("/api/v1", referentielsRouter);

// ---------- Organisation : routes extraites dans routes/organisation.ts (chantier 4, étape 2) ----------
app.use("/api/v1", organisationRouter);

// exercices / comptes / journaux : routes extraites dans routes/referentiels.ts (chantier 4, étape 2)

// ---------- Écritures : routes extraites dans routes/ecritures.ts (chantier 4, étape 6) ----------
app.use("/api/v1", ecrituresRouter);

// ---------- États (balance, grand-livre) : routes extraites dans routes/etats.ts (chantier 4, étape 7) ----------
app.use("/api/v1", etatsRouter);

// ---------- Exports (HIS-05) : routes extraites dans routes/exports.ts (chantier 4) ----------
app.use("/api/v1/exports", exportsRouter);

// ---------- Configuration (CFG-06/DOC-07/BAN-09) : routes extraites dans routes/configuration.ts (chantier 4, étape 1) ----------
app.use("/api/v1/configuration", configurationRouter);

// ---------- Affectation bancaire (AFF) : routes extraites dans routes/flux.ts (chantier 4, étape 4) ----------
app.use("/api/v1", fluxRouter);

// Règles d'affectation : routes extraites dans routes/referentiels.ts (chantier 4, étape 2)

// ---------- Pièces justificatives (AFF-06/08/11, BAN-08/12) : routes extraites dans routes/pieces.ts (chantier 4, étape 5) ----------
app.use("/api/v1", piecesRouter);

// ---------- Exoneration (JUS-27) et justification en masse (JUS-36) : routes extraites dans routes/ecritures.ts (chantier 4, étape 6) ----------

// ---------- Justification des écritures : compteurs et lots de transmission (SFD §6.14) : routes extraites dans routes/pieces.ts (chantier 4, étape 5) ----------

// ---------- Tableaux de bord : route extraite dans routes/tableaux-de-bord.ts (chantier 4, étape 3) ----------
app.use("/api/v1", tableauxDeBordRouter);

// ---------- États financiers, comparaison (HIS-01/02) : routes extraites dans routes/etats.ts (chantier 4, étape 7) ----------

// HIS-05 export compte de résultat (CSV/PDF) : route extraite dans routes/exports.ts (chantier 4)

// ---------- HIS-05 exports bilan / bilan-complet + helpers PDF : extraits dans routes/exports.ts (chantier 4) ----------

// ---------- Clôture guidée (HIS-06/03/04) : route extraite dans routes/cloture.ts (chantier 4, étape 7) ----------

// ---------- Barème IS (HIS-11) : routes extraites dans routes/cloture.ts (chantier 4, étape 1) ----------
app.use("/api/v1", clotureRouter);

// ---------- Clôture manuelle d'année, déverrouillage (HIS-10/03/04) : routes extraites dans routes/cloture.ts (chantier 4, étape 7) ----------

// ---------- OD : routes extraites dans routes/od.ts (chantier 4, étape 3) ----------
app.use("/api/v1", odRouter);

// ---------- Banque : routes extraites dans routes/banque.ts (chantier 4, étape 4) ----------
app.use("/api/v1", banqueRouter);

// BAN-06 rapprochement : route extraite dans routes/flux.ts (chantier 4, étape 4)

// ---------- Lettrage bancaire (AFF-04) : routes extraites dans routes/ecritures.ts (chantier 4, étape 6) ----------

// ---------- DOC-07 cles/statut : route extraite dans routes/configuration.ts (chantier 4, étape 1) ----------

// ---------- Connexions bancaires réelles Qonto / Shine (BAN-01/02/03/10) ----------
// Identifiants chiffrés au repos (cleApi BANQUE_<FOURNISSEUR>, AES-256-GCM), jamais renvoyés.
// OAuth2 Shine par redirection (authorization_code) : /SHINE/oauth/autoriser + /SHINE/oauth/callback.
app.use("/api/v1/connexions-bancaires", banqueOauthRouter);
// ---------- Connexions bancaires réelles : routes extraites dans routes/connexions-bancaires.ts (chantier 4, étape 4) ----------
app.use("/api/v1", connexionsBancairesRouter);

// ---------- TVA (TVA-01…06) : routes extraites dans routes/tva.ts (chantier 4, étape 1) ----------
app.use("/api/v1/tva", tvaRouter);

// ---------- Facturation clients (TRV-01) + facturation électronique (FE-01…06) : routes extraites dans routes/factures.ts (chantier 4, étape 7) ----------
app.use("/api/v1", facturesRouter);

// ---------- EDI (EDI-01…09) : routes extraites dans routes/edi.ts (chantier 4, étape 1) ----------
app.use("/api/v1/edi", ediRouter);

// ---------- 2FA TOTP : routes extraites dans routes/auth.ts (chantier 4, étape 2) ----------

// BAN-04 pièces bancaires : route extraite dans routes/banque.ts (chantier 4, étape 4)

// conservation (BAN-09) : route extraite dans routes/configuration.ts (chantier 4, étape 1)

// ---------- Santé ----------
app.get("/api/v1/health", (_req, res) => res.json({ status: "ok" }));

const PORT = Number(process.env.PORT || 5060);
if (require.main === module) {
  app.listen(PORT, () => console.log(`compta-api démarrée sur le port ${PORT}`));
}

export default app;
