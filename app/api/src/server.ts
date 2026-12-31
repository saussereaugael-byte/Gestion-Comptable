import express from "express";
import helmet from "helmet";
import { prisma } from "./http/prisma";
import {
  exerciceDeLaSociete,
} from "./http/helpers";
import { antiCsrf, middlewareCors, parseurJson } from "./http/middlewares";
import { AuthRequest, authMiddleware, requireRole } from "./auth";
import { balance, grandLivre, audit } from "./services/compta.service";
import { compteDeResultat, bilan, sig, comparaison, cloturerExercice, cloturerAnnee, deverrouillerExercice } from "./services/cloture.service";
import { creerFacture, listerFactures, emettreFacture, cycleFacture, conformite, relancerRejet, recevoirFactureFournisseur, comptabiliserFacture, factureDeLaSociete } from "./services/fe.service";
import { ocrImage } from "./services/ocr.service";
import { nonJustifieesExercice } from "./services/justification.service";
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

// ---------- États ----------
app.get("/api/v1/etats/balance", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined; // défaut : année de l'exercice
  res.json({ balance: await balance(exerciceId, annee) });
});

app.get("/api/v1/etats/grand-livre", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee && Number.isFinite(Number(req.query.annee)) ? Number(req.query.annee) : undefined;
  res.json({ grandLivre: await grandLivre(exerciceId, req.query.compte ? String(req.query.compte) : undefined, annee) });
});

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

// ---------- États financiers, comparaison et clôture (HIS-01…06) ----------
app.get("/api/v1/etats/compte-de-resultat", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined;
  res.json({ compteDeResultat: await compteDeResultat(exerciceId, annee) });
});

app.get("/api/v1/etats/bilan", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined;
  res.json({ bilan: await bilan(exerciceId, annee) });
});

app.get("/api/v1/etats/sig", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined;
  res.json({ sig: await sig(exerciceId, annee) });
});

// HIS-02 : comparaison d'exercices (N par défaut = exercice en cours, puis N-1, N-2…)
app.get("/api/v1/etats/comparaison", authMiddleware, async (req: AuthRequest, res) => {
  const ids = req.query.exerciceIds ? String(req.query.exerciceIds).split(",").map(Number) : undefined;
  const annees = req.query.annees ? String(req.query.annees).split(",").map(Number).filter((n: number) => Number.isFinite(n)) : undefined;
  res.json(await comparaison(req.user!.societeId, ids, annees));
});

// HIS-05 export compte de résultat (CSV/PDF) : route extraite dans routes/exports.ts (chantier 4)

// ---------- HIS-05 exports bilan / bilan-complet + helpers PDF : extraits dans routes/exports.ts (chantier 4) ----------

// HIS-06 + HIS-03 + HIS-04 : clôture guidée, report à nouveau, dérogation tracée
app.post("/api/v1/exercices/:id/cloturer", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const ex = await prisma.exercice.findUnique({ where: { id: Number(req.params.id) }, include: { societe: true } });
    if (!ex || ex.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    }
    const dateCloture = String(req.body?.dateCloture ?? `31/12/${ex.annee}`);
    // Garde-fou : la date de clôture doit être une date de l'année de l'exercice clôturé
    // (évite de clôturer l'exercice 2026 avec une date 2022 à cause d'un filtre d'année actif côté front)
    const mDate = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(dateCloture);
    if (!mDate || Number(mDate[3]) !== ex.annee) {
      return res.status(422).json({ code: "DATE_CLOTURE_HORS_EXERCICE", message: `dateCloture invalide : une date de l'année de l'exercice (${ex.annee}) est attendue, ex. 31/12/${ex.annee}` });
    }
    // JUS-33 : contrôle à la clôture — écritures 512 non justifiées de l'exercice (exonérées exclues)
    const nbNonJustifiees = await nonJustifieesExercice(ex.id);
    const mode = ex.societe.controleClotureJustificatifs ?? "ALERTE"; // paramètre transverse de Configuration
    if (nbNonJustifiees > 0 && mode === "BLOQUANT") {
      await audit(req.user!.id, "CLOTURE_BLOQUEE_NON_JUSTIFIEES", `exercice:${ex.id} nb:${nbNonJustifiees}`);
      return res.status(422).json({
        code: "NON_JUSTIFIEES",
        message: `${nbNonJustifiees} écriture(s) du compte 512 non justifiée(s) dans l'exercice — contrôle bloquant (JUS-33)`,
        nonJustifiees: nbNonJustifiees,
      });
    }
    const r = await cloturerExercice(Number(req.params.id), req.user!.societeId, req.user!.id, dateCloture);
    const avertissementJustificatifs = nbNonJustifiees > 0 ? { nonJustifiees: nbNonJustifiees, mode } : null;
    if (avertissementJustificatifs) {
      await audit(req.user!.id, "AVERTISSEMENT_CLOTURE_NON_JUSTIFIEES", `exercice:${ex.id} nb:${nbNonJustifiees}`);
    }
    res.json({ ...r, avertissementJustificatifs });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// ---------- Barème IS (HIS-11) : routes extraites dans routes/cloture.ts (chantier 4, étape 1) ----------
app.use("/api/v1", clotureRouter);

// ---------- Clôture manuelle d'année, déverrouillage (HIS-10/03/04) ----------

// HIS-10 : clôture manuelle (rattrapage) d'une ANNÉE passée non clôturée — avec le filtre année de la page États.
// Aucun nouvel exercice ouvert, aucun verrouillage : IS + soldation 6/7 contre 120 (31/12/annee)
// + report à nouveau des classes 1-5 contre 119 (01/01/annee+1), le tout dans l'exercice support.
app.post("/api/v1/exercices/:id/cloturer-annee", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const ex = await prisma.exercice.findUnique({ where: { id: Number(req.params.id) } });
    if (!ex || ex.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    }
    const annee = Number(req.body?.annee);
    if (!Number.isInteger(annee)) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "annee (entier) requis" });
    }
    const r = await cloturerAnnee(Number(req.params.id), req.user!.societeId, req.user!.id, annee, req.body?.dateCloture ? String(req.body.dateCloture) : undefined);
    res.json({ ...r, exerciceVerrouille: false, nouvelExercice: null });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 409 ? "DEJA_CLOTUREE" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/exercices/:id/deverrouiller", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { motif } = req.body ?? {};
    const r = await deverrouillerExercice(Number(req.params.id), req.user!.societeId, req.user!.id, String(motif ?? ""));
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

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

// ---------- Facturation clients (TRV-01) + facturation électronique (FE-01…06) ----------
app.get("/api/v1/factures", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ factures: await listerFactures(req.user!.societeId) });
});

app.post("/api/v1/factures", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.status(201).json({ facture: await creerFacture(req.user!.societeId, req.body ?? {}, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 400 ? "BAD_REQUEST" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/factures/:id/emettre", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ facture: await emettreFacture(Number(req.params.id), req.user!.societeId, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/factures/:id/cycle", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json({ facture: await cycleFacture(Number(req.params.id), req.user!.societeId, String(req.body?.statut), req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 400 ? "BAD_REQUEST" : st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/factures/:id/relancer", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ facture: await relancerRejet(Number(req.params.id), req.user!.societeId, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/factures/:id/comptabiliser", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.status(201).json({ ecriture: await comptabiliserFacture(Number(req.params.id), req.user!.societeId, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

// FE-03 : réception facture fournisseur électronique → flux d'affectation
app.post("/api/v1/fe/reception", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.status(201).json({ flux: await recevoirFactureFournisseur(req.user!.societeId, req.body ?? {}, req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 400 ? "BAD_REQUEST" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

// FE-04 : tableau de conformité
app.get("/api/v1/fe/conformite", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await conformite(req.user!.societeId));
});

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
