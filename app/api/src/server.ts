import express from "express";
import helmet from "helmet";
import { prisma } from "./http/prisma";
import {
  exerciceDeLaSociete,
} from "./http/helpers";
import { antiCsrf, middlewareCors, parseurJson } from "./http/middlewares";
import { AuthRequest, authMiddleware, requireRole } from "./auth";
import { creerEcriture, validerEcriture, annulerEcriture, devaliderEcriture, modifierEcriture, balance, grandLivre, lettrerLignes, listerLettrage, audit, EcritureInput } from "./services/compta.service";
import { pieceDeLaSociete } from "./services/pieces.service";
import { compteDeResultat, bilan, sig, comparaison, cloturerExercice, cloturerAnnee, deverrouillerExercice } from "./services/cloture.service";
import { cleDate } from "./services/csv-bancaire.service";
import { creerFacture, listerFactures, emettreFacture, cycleFacture, conformite, relancerRejet, recevoirFactureFournisseur, comptabiliserFacture, factureDeLaSociete } from "./services/fe.service";
import { ocrImage } from "./services/ocr.service";
import {
  recalculerStatutJustification, nonJustifieesExercice,
} from "./services/justification.service";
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

// ---------- Écritures ----------
app.get("/api/v1/ecritures", authMiddleware, async (req: AuthRequest, res) => {
  const { exerciceId, statut, compte, annee, justification } = req.query;
  const ecritures = await prisma.ecriture.findMany({
    where: {
      exercice: { societeId: req.user!.societeId },
      ...(exerciceId ? { exerciceId: Number(exerciceId) } : {}),
      ...(statut ? { statut: String(statut) } : {}),
      // JUS-13 : filtre par état de justification (JUSTIFIEE | NON_JUSTIFIEE | EXONEREE)
      ...(justification ? { statutJustification: String(justification) } : {}),
      // filtre par compte (préfixe, ex. "62" → toutes les écritures avec une ligne en 62xx)
      ...(compte ? { lignes: { some: { compte: { code: { startsWith: String(compte) } } } } } : {}),
      // filtre par année de la date d'écriture (JJ/MM/AAAA)
      ...(annee && Number.isFinite(Number(annee)) ? { date: { endsWith: `/${Number(annee)}` } } : {}),
    },
    include: { lignes: { include: { compte: true } }, journal: true },
  });
  // Tri chronologique réel (date JJ/MM/AAAA parsée), du plus récent au plus ancien par défaut
  ecritures.sort((a, b) => cleDate(b.date).localeCompare(cleDate(a.date)) || b.id - a.id);
  res.json({ ecritures });
});

app.post("/api/v1/ecritures", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const exerciceId = Number(req.body.exerciceId);
    // Revue sécurité point 1 : valider exerciceId en entrée avant toute requête Prisma (400 si non numérique).
    if (!Number.isFinite(exerciceId)) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "exerciceId numérique requis" });
    }
    const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
    // Revue sécurité point 1 : distinguer 404 (exercice inexistant) / 403 (autre société),
    // au lieu de laisser le service métier lever une 422 générique.
    if (!ex) {
      return res.status(404).json({ code: "NOT_FOUND", message: "Exercice introuvable" });
    }
    if (ex.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    }
    const e = await creerEcriture(exerciceId, req.body as EcritureInput, req.user!.id);
    const statut = await recalculerStatutJustification(e.id); // RG9 à la création des lignes (JUS-26)
    res.status(201).json({ ecriture: { ...e, statutJustification: statut ?? e.statutJustification } });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/ecritures/:id/valider", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture d'une autre société" });
    }
    const e = await validerEcriture(Number(req.params.id), req.user!.id);
    // JUS-35 : avertissement si écriture du compte 512 (BQ) validée sans pièce justificative
    let avertissement: string | null = null;
    const eFull = await prisma.ecriture.findUnique({ where: { id: e.id }, include: { journal: true } });
    if (eFull?.journal.code === "BQ" && eFull.statutJustification === "NON_JUSTIFIEE") {
      avertissement = "Écriture du compte 512 validée sans pièce justificative (JUS-35) — OD et versements d'associés (455) exonérés exclus";
      await audit(req.user!.id, "AVERTISSEMENT_VALIDATION_SANS_PIECE", `ecriture:${e.id}`);
    }
    res.json({ ecriture: e, avertissement });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// Validation en masse : plusieurs écritures brouillard validées en un seul clic.
// Les écritures en erreur (déjà validée, déséquilibrée, autre société) sont listées sans bloquer les autres.
app.post("/api/v1/ecritures/valider-masse", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => Number.isFinite(n)) : [];
  if (!ids.length) return res.status(400).json({ code: "BAD_REQUEST", message: "ids (tableau non vide) requis" });
  const valides: { id: number; numero: string }[] = [];
  const erreurs: { id: number; message: string }[] = [];
  for (const id of ids) {
    try {
      const e0 = await prisma.ecriture.findUnique({ where: { id }, include: { exercice: true } });
      if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
        erreurs.push({ id, message: "Écriture introuvable ou d'une autre société" });
        continue;
      }
      const e = await validerEcriture(id, req.user!.id);
      valides.push({ id, numero: e.numero });
    } catch (err) {
      erreurs.push({ id, message: (err as Error).message });
    }
  }
  res.json({ valides, erreurs });
});

app.get("/api/v1/ecritures/:id", authMiddleware, async (req: AuthRequest, res) => {
  const e = await prisma.ecriture.findUnique({
    where: { id: Number(req.params.id) },
    include: { exercice: true, lignes: { include: { compte: true } }, journal: true },
  });
  if (!e || e.exercice.societeId !== req.user!.societeId) {
    return res.status(404).json({ code: "NOT_FOUND", message: "Écriture introuvable" });
  }
  res.json({ ecriture: e });
});

// Corrige une écriture EN BROUILLARD (lignes, date, libellé) — une écriture validée passe par dévalidation ou OD inverse
app.put("/api/v1/ecritures/:id", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture d'une autre société" });
    }
    const e = await modifierEcriture(Number(req.params.id), req.body as EcritureInput, req.user!.id);
    const statut = await recalculerStatutJustification(e.id); // RG9 à la modification des lignes (JUS-26)
    res.json({ ecriture: { ...e, statutJustification: statut ?? e.statutJustification } });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// Dévalide une écriture VALIDEE (retour en brouillard) pour correction — tracé dans l'audit
app.post("/api/v1/ecritures/:id/devalider", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture d'une autre société" });
    }
    const e = await devaliderEcriture(Number(req.params.id), req.user!.id);
    res.json({ ecriture: e });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/ecritures/:id/annuler", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture d'une autre société" });
    }
    const e = await annulerEcriture(Number(req.params.id), req.user!.id);
    res.json({ ecriture: e });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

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

// JUS-27 (v1.11) : dérogation manuelle de l'obligation de justificatif (versement d'associé)
app.put("/api/v1/ecritures/:id/exoneration", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const exoneration = !!req.body?.exoneration;
    const e0 = await prisma.ecriture.findUnique({ where: { id: Number(req.params.id) }, include: { exercice: true } });
    if (!e0 || e0.exercice.societeId !== req.user!.societeId) {
      return res.status(404).json({ code: "NOT_FOUND", message: "Écriture introuvable" });
    }
    await prisma.ecriture.update({ where: { id: e0.id }, data: { exonerationJustificatif: exoneration } });
    const statut = await recalculerStatutJustification(e0.id); // RG9
    await audit(req.user!.id, "EXONERATION_JUSTIFICATIF", `ecriture:${e0.id} exoneration:${exoneration} motif:${String(req.body?.motif ?? "")}`);
    res.json({ ecriture: { ...e0, exonerationJustificatif: exoneration, statutJustification: statut }, statutJustification: statut });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// JUS-36 : justification EN MASSE — une même pièce justificative rattachée à toutes les
// écritures sélectionnées (bouton « Justifier la sélection » de l'écran Écritures).
app.post("/api/v1/ecritures/justifier-selection", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const ids: number[] = Array.isArray(req.body?.ids) ? req.body.ids.map(Number).filter((n: number) => Number.isFinite(n)) : [];
    const pieceId = Number(req.body?.pieceId);
    if (!ids.length) return res.status(400).json({ code: "BAD_REQUEST", message: "ids (tableau non vide) requis" });
    if (!Number.isFinite(pieceId)) return res.status(400).json({ code: "BAD_REQUEST", message: "pieceId requis" });
    const p = await pieceDeLaSociete(pieceId, req.user!.societeId);
    if (!p) return res.status(404).json({ code: "NOT_FOUND", message: "Pièce introuvable" });
    const ecritures = await prisma.ecriture.findMany({
      where: { id: { in: ids }, exercice: { societeId: req.user!.societeId } },
    });
    if (ecritures.length !== new Set(ids).size) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Écriture introuvable ou d'une autre société" });
    }
    for (const e of ecritures) {
      await prisma.piece.update({ where: { id: p.id }, data: { ecritures: { connect: { id: e.id } } } });
      await recalculerStatutJustification(e.id); // → JUSTIFIEE (JUS-21)
    }
    await audit(req.user!.id, "JUSTIFICATION_SELECTION", `piece:${p.id} ecritures:${ids.join(",")}`);
    res.json({ justifiees: ecritures.map((e) => e.id), pieceId: p.id, statutJustification: "JUSTIFIEE" });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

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

// ---------- Lettrage bancaire (AFF-04) ----------
app.post("/api/v1/ecritures/lettrer", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { ecritureA, ligneA, ecritureB, ligneB } = req.body ?? {};
    if (!ecritureA || !ecritureB) return res.status(400).json({ code: "BAD_REQUEST", message: "ecritureA et ecritureB requis" });
    res.json(await lettrerLignes(req.user!.societeId, Number(ecritureA), ligneA ? Number(ligneA) : undefined, Number(ecritureB), ligneB ? Number(ligneB) : undefined, req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.get("/api/v1/lettrage", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ lettrages: await listerLettrage(req.user!.societeId, req.query.code ? String(req.query.code) : undefined) });
});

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
