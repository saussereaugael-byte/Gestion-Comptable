import express from "express";
import cors from "cors";
import helmet from "helmet";
import argon2 from "argon2";
import { PrismaClient } from "@prisma/client";
import { AuthRequest, authMiddleware, requireRole, signToken } from "./auth";
import { creerEcriture, validerEcriture, annulerEcriture, devaliderEcriture, modifierEcriture, balance, grandLivre, lettrerLignes, listerLettrage, audit, EcritureInput } from "./services/compta.service";
import { exportFEC } from "./services/fec.service";
import { chiffrer } from "./chiffrement";
import {
  suggestionPourFlux, affecterFlux, validerSelection, enregistrerSuggestion,
  normaliserTiers, fluxMemeTiers, suggestionDepuisDocuments, corrigerAffectation,
} from "./services/affectation.service";
import {
  deposerPiece, listerPieces, pieceDeLaSociete, rattacherPiece, supprimerPiece,
  metaPiece, cheminAbsolu, ErreurDoublon, ErreurTaille, TAILLE_MAX_PIECE,
} from "./services/pieces.service";
import {
  creerModele, listerModeles, supprimerModele, genererDepuisModele, executerModelesDus,
  odRegularisation, suggestionOD, suggestionODia, REGULARISATIONS,
} from "./services/od.service";
import { compteDeResultat, bilan, sig, comparaison, cloturerExercice, deverrouillerExercice, crComparatif } from "./services/cloture.service";
import { genererPdf, genererPdfTableau, LignePdfTableau } from "./services/pdf.service";
import { anneesFlux, cleDate, importerCsvBancaire, listerFlux } from "./services/csv-bancaire.service";
import { importerExportBancaire, decoderContenuExport } from "./services/export-bancaire.service";
import {
  connecterCompte, listerConnexions, supprimerConnexion, synchroniser, renouvelerSCA, rappelsSCA, importerCsv, rapprochement, recupererPiecesBanque,
} from "./services/banque.service";
import {
  listerFournisseurs, enregistrerIdentifiants, supprimerIdentifiants, testerConnexion, synchroniserFournisseur, rapatrierViaConnecteurStudio, anneesDisponiblesStudio, fournisseurValide, FOURNISSEURS,
} from "./services/banque-connecteurs.service";
import { parametreTva, setParametreTva, calculerDeclaration, validerDeclaration, listerDeclarations } from "./services/tva.service";
import { creerFacture, listerFactures, emettreFacture, cycleFacture, conformite, relancerRejet, recevoirFactureFournisseur, comptabiliserFacture, factureDeLaSociete } from "./services/fe.service";
import { genererLiasse, validerLiasse, envoyerLiasse, suivreLiasse, listerLiasses, exportEdiTexte, exportEdiPdf, calendrierFiscal } from "./services/edi.service";
import { initTotp, activerTotp, desactiverTotp, verifierTotp } from "./services/totp.service";
import { ocrImage } from "./services/ocr.service";
import { aCleIA } from "./services/ia.service";
import banqueOauthRouter from "./routes/banque-oauth";

const prisma = new PrismaClient();
const app = express();
app.use(helmet());
app.use(cors());
// Routes d'upload binaire (pièces, exports bancaires) : gérées par express.raw,
// jamais par express.json (limite 100 Ko par défaut qui bloquerait les gros dépôts).
const EST_UPLOAD_BINAIRE = (req: express.Request) =>
  req.path === "/api/v1/pieces" || req.path === "/api/v1/banque/import-export";
app.use(
  express.json({
    limit: "100kb",
    type: (req) => !EST_UPLOAD_BINAIRE(req) && (req.headers["content-type"] ?? "").includes("json"),
  })
);

// ---------- Auth ----------
app.post("/api/v1/auth/login", async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) return res.status(400).json({ code: "BAD_REQUEST", message: "email et password requis" });
  const user = await prisma.utilisateur.findUnique({ where: { email } });
  if (!user) return res.status(401).json({ code: "UNAUTHORIZED", message: "Identifiants invalides" });
  const ok = await argon2.verify(user.passwordHash, password);
  if (!ok) return res.status(401).json({ code: "UNAUTHORIZED", message: "Identifiants invalides" });
  // 2FA TOTP : si activée, un code valide est exigé (fenêtre ±30 s)
  if (user.totpSecret) {
    const code = String(req.body?.totp ?? "");
    if (!code) return res.status(401).json({ code: "TOTP_REQUIRED", message: "Code TOTP requis (2FA activée)" });
    if (!verifierTotp(user.totpSecret, code)) return res.status(401).json({ code: "TOTP_INVALID", message: "Code TOTP invalide" });
  }
  const token = signToken({ id: user.id, email: user.email, role: user.role, societeId: user.societeId });
  res.json({ token, user: { id: user.id, email: user.email, role: user.role, societeId: user.societeId } });
});

app.get("/api/v1/moi", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

// Changement de mot de passe (ex. compte créé avec un mot de passe temporaire à remplacer)
app.post("/api/v1/auth/changer-mot-de-passe", authMiddleware, async (req: AuthRequest, res) => {
  const { ancien, nouveau } = req.body ?? {};
  if (!ancien || !nouveau) return res.status(400).json({ code: "BAD_REQUEST", message: "ancien et nouveau requis" });
  if (String(nouveau).length < 12) return res.status(422).json({ code: "UNPROCESSABLE", message: "Nouveau mot de passe : 12 caractères minimum" });
  const user = await prisma.utilisateur.findUnique({ where: { id: req.user!.id } });
  if (!user) return res.status(401).json({ code: "UNAUTHORIZED", message: "Utilisateur introuvable" });
  const ok = await argon2.verify(user.passwordHash, String(ancien));
  if (!ok) return res.status(401).json({ code: "UNAUTHORIZED", message: "Ancien mot de passe incorrect" });
  const hash = await argon2.hash(String(nouveau));
  await prisma.utilisateur.update({ where: { id: user.id }, data: { passwordHash: hash } });
  await audit(req.user!.id, "CHANGEMENT_MOT_DE_PASSE", "compte");
  res.json({ ok: true });
});

// ---------- Référentiels ----------
app.get("/api/v1/societe", authMiddleware, async (req: AuthRequest, res) => {
  const societe = await prisma.societe.findUnique({ where: { id: req.user!.societeId } });
  res.json({ societe });
});

// CFG-07/08 : mise à jour des paramètres société (dénomination, SIREN, forme juridique, régimes,
// type de société NUMERIQUE/SCI, date d'ouverture d'exercice, guide interne, seuil d'immobilisation,
// durée de conservation). Rôle CLOTURE exigé, modification tracée dans la piste d'audit.
const TYPES_SOCIETE = ["NUMERIQUE", "SCI"];
const REGIMES_FISCAUX = ["IS", "IR"];
const REGIMES_TVA = ["REEL_NORMAL", "REEL_SIMPLIFIE", "FRANCHISE", "NON_ASSUJETTI"];

app.put("/api/v1/societe", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const b = req.body ?? {};
    const data: Record<string, unknown> = {};
    if (b.denomination !== undefined) {
      const v = String(b.denomination).trim();
      if (!v) return res.status(422).json({ code: "UNPROCESSABLE", message: "Dénomination vide" });
      data.denomination = v;
    }
    if (b.siren !== undefined) {
      const v = String(b.siren).trim();
      if (!/^\d{9}$/.test(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: "SIREN invalide : 9 chiffres requis" });
      data.siren = v;
    }
    if (b.adresse !== undefined) data.adresse = b.adresse === null ? null : String(b.adresse).trim();
    if (b.formeJuridique !== undefined) data.formeJuridique = String(b.formeJuridique).trim();
    if (b.regimeFiscal !== undefined) {
      const v = String(b.regimeFiscal);
      if (!REGIMES_FISCAUX.includes(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: `regimeFiscal invalide (${REGIMES_FISCAUX.join(" | ")})` });
      data.regimeFiscal = v;
    }
    if (b.regimeTva !== undefined) {
      const v = String(b.regimeTva);
      if (!REGIMES_TVA.includes(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: `regimeTva invalide (${REGIMES_TVA.join(" | ")})` });
      data.regimeTva = v;
    }
    if (b.typeSociete !== undefined) {
      const v = String(b.typeSociete);
      if (!TYPES_SOCIETE.includes(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: `typeSociete invalide (${TYPES_SOCIETE.join(" | ")})` });
      data.typeSociete = v;
    }
    if (b.dateOuvertureExercice !== undefined) {
      const v = String(b.dateOuvertureExercice).trim();
      if (!/^\d{2}\/\d{2}\/\d{4}$/.test(v)) return res.status(422).json({ code: "UNPROCESSABLE", message: "dateOuvertureExercice au format JJ/MM/AAAA requis" });
      data.dateOuvertureExercice = v;
    }
    if (b.seuilImmobilisation !== undefined) {
      const v = Number(b.seuilImmobilisation);
      if (!Number.isFinite(v) || v < 0) return res.status(422).json({ code: "UNPROCESSABLE", message: "seuilImmobilisation : nombre positif requis" });
      data.seuilImmobilisation = v;
    }
    if (b.dureeConservationAn !== undefined) {
      const v = Number(b.dureeConservationAn);
      if (!Number.isInteger(v) || v < 1) return res.status(422).json({ code: "UNPROCESSABLE", message: "dureeConservationAn : entier ≥ 1 requis" });
      data.dureeConservationAn = v;
    }
    if (b.guideInterne !== undefined) data.guideInterne = b.guideInterne === null ? null : String(b.guideInterne);
    const societe = await prisma.societe.update({ where: { id: req.user!.societeId }, data });
    await audit(req.user!.id, "MODIFICATION_SOCIETE", `societe:${societe.id} champs:${Object.keys(data).join(",")}`);
    res.json({ societe });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.get("/api/v1/exercices", authMiddleware, async (req: AuthRequest, res) => {
  const exercices = await prisma.exercice.findMany({
    where: { societeId: req.user!.societeId },
    orderBy: { annee: "desc" },
  });
  // Années réellement constatées dans les écritures (dates JJ/MM/AAAA) — permet de consulter
  // une année passée (ex. 2022) même si aucun exercice formel n'y est dédié.
  const dates = await prisma.ecriture.findMany({
    where: { exercice: { societeId: req.user!.societeId } },
    select: { date: true },
    distinct: ["date"],
  });
  const anneesEcritures = [...new Set(dates.map((e) => (e.date ?? "").split("/")[2]).filter(Boolean))]
    .map(Number)
    .filter((a) => Number.isFinite(a))
    .sort((a, b) => b - a);
  res.json({ exercices, anneesEcritures });
});

async function exerciceDeLaSociete(exerciceId: number, societeId: number) {
  const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  return ex && ex.societeId === societeId ? ex : null;
}

app.get("/api/v1/comptes", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const comptes = await prisma.compte.findMany({ where: { exerciceId }, orderBy: { code: "asc" } });
  res.json({ comptes });
});

app.get("/api/v1/journaux", authMiddleware, async (req: AuthRequest, res) => {
  const journaux = await prisma.journal.findMany({ where: { societeId: req.user!.societeId } });
  res.json({ journaux });
});

// ---------- Écritures ----------
app.get("/api/v1/ecritures", authMiddleware, async (req: AuthRequest, res) => {
  const { exerciceId, statut, compte, annee } = req.query;
  const ecritures = await prisma.ecriture.findMany({
    where: {
      exercice: { societeId: req.user!.societeId },
      ...(exerciceId ? { exerciceId: Number(exerciceId) } : {}),
      ...(statut ? { statut: String(statut) } : {}),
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
    const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
    if (ex && ex.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    }
    const e = await creerEcriture(exerciceId, req.body as EcritureInput, req.user!.id);
    res.status(201).json({ ecriture: e });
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
    res.json({ ecriture: e });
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
    res.json({ ecriture: e });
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

app.get("/api/v1/exports/fec", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const anneeFec = req.query.annee ? Number(req.query.annee) : undefined; // filtre « Année » de la page États
  const fec = await exportFEC(exerciceId, anneeFec);
  res.setHeader("Content-Type", "text/plain; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="FEC_${req.query.exerciceId}${anneeFec ? `_${anneeFec}` : ""}.txt"`);
  res.send(fec);
});

// ---------- Configuration (clés API chiffrées au repos AES-256-GCM — CFG-06) ----------
app.get("/api/v1/configuration/cles", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  const cles = await prisma.cleApi.findMany({ where: { societeId: req.user!.societeId } });
  // jamais de valeur en clair
  res.json({ cles: cles.map((c) => ({ id: c.id, service: c.service, dateExpiration: c.dateExpiration, createdAt: c.createdAt })) });
});

app.put("/api/v1/configuration/cles/:service", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  const { service } = req.params;
  const { valeur, dateExpiration } = req.body ?? {};
  if (!valeur) return res.status(400).json({ code: "BAD_REQUEST", message: "valeur requise" });
  const chiffre = chiffrer(valeur); // AES-256-GCM (ECART-CFG corrigé)
  const existing = await prisma.cleApi.findFirst({ where: { societeId: req.user!.societeId, service } });
  const cle = existing
    ? await prisma.cleApi.update({ where: { id: existing.id }, data: { valeurChiffree: chiffre, dateExpiration: dateExpiration ?? null } })
    : await prisma.cleApi.create({ data: { societeId: req.user!.societeId, service, valeurChiffree: chiffre, dateExpiration: dateExpiration ?? null } });
  res.json({ cle: { id: cle.id, service: cle.service, dateExpiration: cle.dateExpiration } });
});

// ---------- Affectation bancaire (AFF) ----------
app.get("/api/v1/flux", authMiddleware, async (req: AuthRequest, res) => {
  const annee = req.query.annee ? Number(req.query.annee) : undefined; // BAN-18 : filtre par année sélectionnée
  const flux = await listerFlux(
    req.user!.societeId,
    req.query.statut ? String(req.query.statut) : undefined,
    annee && Number.isFinite(annee) ? annee : undefined
  );
  // Années des flux eux-mêmes (pas des seules écritures comptables) : un flux non affecté
  // n'a pas encore d'écriture, son année doit pourtant rester sélectionnable dans le filtre.
  const annees = await anneesFlux(req.user!.societeId);
  res.json({ flux, annee: annee ?? null, anneesFlux: annees });
});

app.post("/api/v1/flux/import", authMiddleware, async (req: AuthRequest, res) => {
  // MVP : import manuel (simule le flux PSD2)
  const lignes = Array.isArray(req.body) ? req.body : req.body?.flux ?? [];
  const crees = [];
  for (const f of lignes) {
    const c = await prisma.fluxBancaire.create({
      data: {
        societeId: req.user!.societeId,
        date: f.date,
        libelle: f.libelle,
        montant: Number(f.montant),
        reference: f.reference ?? null,
        pieceNom: f.pieceNom ?? null,
        tiers: f.tiers ?? normaliserTiers(String(f.libelle)),
      },
    });
    crees.push(c);
  }
  res.status(201).json({ importes: crees.length });
});

// Mode dégradé (CDC §2.5 / SFD BAN) : import d'un export bancaire annuel CSV
app.post(
  "/api/v1/flux/import-csv",
  authMiddleware,
  express.text({ type: ["text/csv", "text/plain", "application/octet-stream"], limit: "10mb" }),
  async (req: AuthRequest, res) => {
    const contenu = typeof req.body === "string" ? req.body : req.body?.contenu;
    if (!contenu || typeof contenu !== "string") {
      return res.status(400).json({ code: "BAD_REQUEST", message: "contenu CSV requis (texte brut ou JSON { contenu })" });
    }
    try {
      const resultat = await importerCsvBancaire(req.user!.societeId, contenu);
      res.status(resultat.importes > 0 ? 201 : 200).json(resultat);
    } catch (err) {
      res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
    }
  }
);

app.post("/api/v1/flux/:id/suggestion", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const sug = await enregistrerSuggestion(Number(req.params.id), req.user!.societeId);
    res.json({ suggestion: sug, ia: (await aCleIA(req.user!.societeId)) ? "api" : "mock" });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/flux/:id/affecter", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { exerciceId, lignes } = req.body ?? {};
    const r = await affecterFlux(Number(req.params.id), req.user!.societeId, Number(exerciceId), lignes, req.user!.id);
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// Correction d'une affectation : brouillard → supprimé sans OD ; validée → OD inverse d'annulation ; flux remis en A_AFFECTER
app.post("/api/v1/flux/:id/corriger", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const r = await corrigerAffectation(Number(req.params.id), req.user!.societeId, req.user!.id);
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/flux/valider-selection", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { exerciceId, ids, lignesParFlux } = req.body ?? {};
    const r = await validerSelection(req.user!.societeId, Number(exerciceId), ids ?? [], req.user!.id, lignesParFlux);
    res.json({ ...r, ia: (await aCleIA(req.user!.societeId)) ? "api" : "mock" });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// AFF-09 : toutes les lignes du même fournisseur / créancier / client
app.get("/api/v1/flux/memes-tiers", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const fluxId = Number(req.query.fluxId);
    const flux = await fluxMemeTiers(req.user!.societeId, fluxId);
    res.json({ flux });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// AFF-10/12 + UC-RAP-01/02 : « Suggérer l'affectation » depuis un ou N documents déposés
app.post("/api/v1/flux/suggestion-document", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { fluxIds, pieceIds, comptePrincipal, compteInterets, compteCharge } = req.body ?? {};
    if (!Array.isArray(fluxIds) || fluxIds.length === 0) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "fluxIds (tableau non vide) requis" });
    }
    const r = await suggestionDepuisDocuments(req.user!.societeId, fluxIds.map(Number), pieceIds?.map(Number), {
      comptePrincipal, compteInterets, compteCharge,
    });
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// Règles d'affectation
app.get("/api/v1/regles", authMiddleware, async (req: AuthRequest, res) => {
  const regles = await prisma.regleAffectation.findMany({ where: { societeId: req.user!.societeId } });
  res.json({ regles });
});

app.post("/api/v1/regles", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  const { nom, critere, valeur, compteCode } = req.body ?? {};
  if (!nom || !critere || !valeur || !compteCode) return res.status(400).json({ code: "BAD_REQUEST", message: "nom, critere, valeur, compteCode requis" });
  const r = await prisma.regleAffectation.create({
    data: { societeId: req.user!.societeId, nom, critere, valeur, compteCode },
  });
  res.status(201).json({ regle: r });
});

app.delete("/api/v1/regles/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  const r = await prisma.regleAffectation.deleteMany({ where: { id: Number(req.params.id), societeId: req.user!.societeId } });
  if (r.count === 0) return res.status(404).json({ code: "NOT_FOUND", message: "Règle introuvable" });
  res.json({ ok: true });
});

// ---------- Pièces justificatives (AFF-06/08/11, BAN-08/12) ----------
app.post("/api/v1/pieces", authMiddleware, express.raw({ type: "*/*", limit: `${Math.ceil(TAILLE_MAX_PIECE / 1024 / 1024) + 1}mb` }), async (req: AuthRequest, res) => {
  try {
    const nom = String(req.query.nom ?? "document");
    const type = String(req.headers["content-type"] ?? "application/octet-stream");
    const fluxId = req.query.fluxId ? Number(req.query.fluxId) : undefined;
    const ecritureId = req.query.ecritureId ? Number(req.query.ecritureId) : undefined;
    const categorie = req.query.categorie ? String(req.query.categorie) : undefined; // BAN-13/14 : FACTURE | RELEVE
    if (!fluxId && !ecritureId && !categorie) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "fluxId, ecritureId ou categorie requis" });
    }
    const contenu = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
    if (contenu.length === 0) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "contenu vide" });
    }
    const piece = await deposerPiece({
      societeId: req.user!.societeId,
      utilisateurId: req.user!.id,
      nom,
      type,
      contenu,
      fluxId,
      ecritureId,
      categorie,
    });
    res.status(201).json({ piece: metaPiece(piece) });
  } catch (err) {
    if (err instanceof ErreurDoublon) {
      return res.status(409).json({
        code: "DOUBLON",
        message: err.message,
        piece: { id: err.piece.id, nom: err.piece.nom, empreinte: err.piece.empreinte },
      });
    }
    if (err instanceof ErreurTaille) {
      return res.status(413).json({ code: "TROP_GROS", message: err.message, maxOctets: TAILLE_MAX_PIECE });
    }
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.get("/api/v1/pieces", authMiddleware, async (req: AuthRequest, res) => {
  const pieces = await listerPieces(req.user!.societeId, {
    fluxId: req.query.fluxId ? Number(req.query.fluxId) : undefined,
    ecritureId: req.query.ecritureId ? Number(req.query.ecritureId) : undefined,
    categorie: req.query.categorie ? String(req.query.categorie) : undefined,
  });
  res.json({ pieces: pieces.map(metaPiece) });
});

app.get("/api/v1/pieces/:id", authMiddleware, async (req: AuthRequest, res) => {
  const p = await pieceDeLaSociete(Number(req.params.id), req.user!.societeId);
  if (!p) return res.status(404).json({ code: "NOT_FOUND", message: "Pièce introuvable" });
  res.json({ piece: { ...metaPiece(p), texteExtrait: p.texteExtrait } });
});

app.get("/api/v1/pieces/:id/fichier", authMiddleware, async (req: AuthRequest, res) => {
  const p = await pieceDeLaSociete(Number(req.params.id), req.user!.societeId);
  const abs = p && cheminAbsolu(p);
  if (!p || !abs) return res.status(404).json({ code: "NOT_FOUND", message: "Pièce introuvable" });
  res.download(abs, p.nom);
});

app.post("/api/v1/pieces/:id/rattacher", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { fluxId, ecritureId } = req.body ?? {};
    const p = await rattacherPiece(Number(req.params.id), req.user!.societeId, { fluxId, ecritureId }, req.user!.id);
    res.json({ piece: metaPiece(p) });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.delete("/api/v1/pieces/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    await supprimerPiece(Number(req.params.id), req.user!.societeId, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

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

// HIS-05 : exports par exercice — FEC (déjà), compte de résultat en CSV (tableur) ou PDF
app.get("/api/v1/exports/compte-de-resultat", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const format = String(req.query.format ?? "csv");
  const annee = req.query.annee ? Number(req.query.annee) : undefined; // filtre « Année » de la page États
  const cr = await compteDeResultat(exerciceId, annee);
  const s = await sig(exerciceId, annee);
  if (format === "pdf") {
    // Rendu comparatif N / N-1 selon la maquette 16 (bloc / grand poste / sous-poste / compte, n° de compte uniquement au niveau détaillé)
    const societe = await prisma.societe.findUniqueOrThrow({ where: { id: req.user!.societeId } });
    const comp = await crComparatif(exerciceId, annee);
    const siren = societe.siren ?? "";
    const cleTva = siren ? String((12 + (3 * (Number(siren) % 97))) % 97).padStart(2, "0") : "";
    const fmtEur = (v: number) =>
      v.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ | /g, " ");
    const fmtPct = (n: number, n1: number) =>
      n1 === 0 ? (n !== 0 ? "n/a" : "0,0%") : `${((n - n1) / Math.abs(n1) * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;
    const classeOf = (l: (typeof comp.lignes)[number]): LignePdfTableau["classe"] =>
      l.niveau === 0 ? "bloc" : l.niveau === 1 ? "poste" : l.niveau === 2 ? "sous" : l.niveau === 3 ? "compte"
      : l.resultat ? "resultat" : "total";
    const lignesPdf: LignePdfTableau[] = comp.lignes.map((l) => ({
      classe: classeOf(l),
      libelle: l.libelle,
      compte: l.compte,
      pct: fmtPct(l.n, l.n1),
      n: fmtEur(l.n),
      n1: fmtEur(l.n1),
    }));
    const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } });
    const pdf = genererPdfTableau({
      titre: "Compte de résultats",
      societe: { nom: societe.denomination, siren, adresse: societe.adresse ?? undefined, tva: cleTva ? `FR${cleTva}${siren}` : undefined },
      periode: annee
        ? `Écritures de ${comp.anneeN}` + (comp.anneeN1 ? ` — comparatif avec ${comp.anneeN1}` : "")
        : `Exercice du ${ex.dateOuverture} au 31/12/${comp.anneeN}` + (comp.anneeN1 ? ` — comparatif avec ${comp.anneeN1}` : ""),
      // Dernière colonne toujours « Balance N-1 (€) » (l'année N-1 effective figure dans la période « comparatif avec … »)
      colonnes: ["%", `Balance ${comp.anneeN} (€)`, "Balance N-1 (€)"],
      lignes: lignesPdf,
    });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="compte_de_resultat_${exerciceId}${annee ? `_${annee}` : ""}.pdf"`);
    return res.send(pdf);
  }
  const rows = [
    "code;libelle;montant_EUR",
    ...cr.lignes.map((l) => `${l.code};"${l.libelle.replace(/"/g, '""')}";${l.montant.toFixed(2).replace(".", ",")}`),
    `TOTAL_PRODUITS;;${cr.totalProduits.toFixed(2).replace(".", ",")}`,
    `TOTAL_CHARGES;;${cr.totalCharges.toFixed(2).replace(".", ",")}`,
    `RESULTAT;;${cr.resultat.toFixed(2).replace(".", ",")}`,
    "",
    "SIG;libelle;montant_EUR",
    ...s.map((x) => `${x.code};"${x.libelle}";${x.montant.toFixed(2).replace(".", ",")}`),
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="compte_de_resultat_${exerciceId}${annee ? `_${annee}` : ""}.csv"`);
  res.send(rows.join("\r\n") + "\r\n");
});

// HIS-06 + HIS-03 + HIS-04 : clôture guidée, report à nouveau, dérogation tracée
app.post("/api/v1/exercices/:id/cloturer", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const ex = await prisma.exercice.findUnique({ where: { id: Number(req.params.id) } });
    if (!ex || ex.societeId !== req.user!.societeId) {
      return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    }
    const dateCloture = String(req.body?.dateCloture ?? `31/12/${ex.annee}`);
    const r = await cloturerExercice(Number(req.params.id), req.user!.societeId, req.user!.id, dateCloture);
    res.json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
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

// ---------- OD récurrentes et régularisation (OD-02/03/05) ----------
app.get("/api/v1/od-modeles", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ modeles: await listerModeles(req.user!.societeId) });
});

app.post("/api/v1/od-modeles", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const m = await creerModele(req.user!.societeId, req.body ?? {});
    res.status(201).json({ modele: m });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.delete("/api/v1/od-modeles/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    await supprimerModele(Number(req.params.id), req.user!.societeId, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

async function exigeExerciceDeLaSociete(exerciceId: number, societeId: number, res: any): Promise<boolean> {
  if (!(await exerciceDeLaSociete(exerciceId, societeId))) {
    res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
    return false;
  }
  return true;
}

app.post("/api/v1/od-modeles/:id/generer", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { exerciceId, date } = req.body ?? {};
    if (!(await exigeExerciceDeLaSociete(Number(exerciceId), req.user!.societeId, res))) return;
    const r = await genererDepuisModele(Number(req.params.id), req.user!.societeId, Number(exerciceId), req.user!.id, date);
    res.status(201).json(r);
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/od-modeles/executer", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { exerciceId } = req.body ?? {};
    if (!(await exigeExerciceDeLaSociete(Number(exerciceId), req.user!.societeId, res))) return;
    res.json(await executerModelesDus(req.user!.societeId, Number(exerciceId), req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.get("/api/v1/od/regularisations", authMiddleware, (_req: AuthRequest, res) => {
  res.json({ regularisations: REGULARISATIONS });
});

app.post("/api/v1/od/regularisation", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { exerciceId, type, lignes, date } = req.body ?? {};
    if (!(await exigeExerciceDeLaSociete(Number(exerciceId), req.user!.societeId, res))) return;
    const e = await odRegularisation(req.user!.societeId, Number(exerciceId), String(type), lignes, req.user!.id, date);
    res.status(201).json({ ecriture: e });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// OD-05 : puce IA à la demande sur le formulaire OD (jamais automatique)
app.post("/api/v1/od/suggestion", authMiddleware, async (req: AuthRequest, res) => {
  const { libelle, montant } = req.body ?? {};
  if (!libelle) return res.status(400).json({ code: "BAD_REQUEST", message: "libelle requis" });
  const m = montant ? Number(montant) : undefined;
  if (await aCleIA(req.user!.societeId)) {
    try {
      const sug = await suggestionODia(req.user!.societeId, String(libelle), m);
      if (sug) return res.json({ suggestion: sug, ia: "api" });
    } catch {
      // appel IA indisponible → repli sur le mock déterministe
    }
  }
  res.json({ suggestion: suggestionOD(String(libelle), m), ia: "mock" });
});

// ---------- Profils de régularisation prédéfinis (structures d'OD réutilisables) ----------
app.get("/api/v1/profils-regularisation", authMiddleware, async (req: AuthRequest, res) => {
  const profils = await prisma.profilRegularisation.findMany({
    where: { societeId: req.user!.societeId, actif: true },
    orderBy: { nom: "asc" },
  });
  res.json({
    profils: profils.map((p) => ({
      id: p.id,
      nom: p.nom,
      description: p.description,
      lignes: JSON.parse(p.lignes),
    })),
  });
});

app.post("/api/v1/profils-regularisation", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { nom, description, lignes } = req.body ?? {};
    if (!nom || !Array.isArray(lignes) || lignes.length === 0) {
      return res.status(400).json({ code: "BAD_REQUEST", message: "nom et lignes (tableau non vide) requis" });
    }
    const p = await prisma.profilRegularisation.create({
      data: {
        societeId: req.user!.societeId,
        nom: String(nom),
        description: String(description ?? ""),
        lignes: JSON.stringify(lignes),
      },
    });
    await audit(req.user!.id, "CREATION_PROFIL_REGULARISATION", `profil:${p.id} nom:${p.nom}`);
    res.status(201).json({
      profil: { id: p.id, nom: p.nom, description: p.description, lignes: JSON.parse(p.lignes) },
    });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.delete("/api/v1/profils-regularisation/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const p = await prisma.profilRegularisation.findFirst({
      where: { id: Number(req.params.id), societeId: req.user!.societeId },
    });
    if (!p) return res.status(404).json({ code: "NOT_FOUND", message: "Profil introuvable" });
    await prisma.profilRegularisation.update({ where: { id: p.id }, data: { actif: false } });
    await audit(req.user!.id, "SUPPRESSION_PROFIL_REGULARISATION", `profil:${p.id}`);
    res.json({ ok: true });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// ---------- Banque : connexions PSD2, SCA, synchro, CSV, rapprochement (BAN-01…12) ----------
app.get("/api/v1/banque/connexions", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ connexions: await listerConnexions(req.user!.societeId) });
});

app.post("/api/v1/banque/connexions", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { banque, compteIban } = req.body ?? {};
    const c = await connecterCompte(req.user!.societeId, String(banque), String(compteIban), req.user!.id);
    res.status(201).json({ connexion: c });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.delete("/api/v1/banque/connexions/:id", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    await supprimerConnexion(Number(req.params.id), req.user!.societeId, req.user!.id);
    res.json({ ok: true });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// BAN-10 : synchro manuelle du compte sélectionné
app.post("/api/v1/banque/connexions/:id/synchroniser", authMiddleware, async (req: AuthRequest, res) => {
  const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
  try {
    res.json(await synchroniser(req.user!.societeId, Number(req.params.id), req.user!.id, annee));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// BAN-02 : renouvellement SCA (+90 jours) et rappels avant expiration
app.post("/api/v1/banque/connexions/:id/renouveler-sca", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json({ connexion: await renouvelerSCA(Number(req.params.id), req.user!.societeId, req.user!.id) });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.get("/api/v1/banque/rappels-sca", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ rappels: await rappelsSCA(req.user!.societeId) });
});

// BAN-11 : import CSV annualisé (mode dégradé) avec contrôle de doublons
app.post("/api/v1/banque/import-csv", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const { csv, compteIban } = req.body ?? {};
    if (!csv || typeof csv !== "string") return res.status(400).json({ code: "BAD_REQUEST", message: "csv requis" });
    res.status(201).json(await importerCsv(req.user!.societeId, csv, compteIban, req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// BAN-11 : import manuel d'un export comptable bancaire annualisé déposé en fichier (CSV, OFX ou QIF)
app.post("/api/v1/banque/import-export", authMiddleware, express.raw({ type: "*/*", limit: "25mb" }), async (req: AuthRequest, res) => {
  try {
    const nom = String(req.query.nom ?? "export");
    const contenu = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
    if (contenu.length === 0) return res.status(400).json({ code: "BAD_REQUEST", message: "fichier vide" });
    res.status(201).json(await importerExportBancaire(req.user!.societeId, nom, decoderContenuExport(contenu), req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// BAN-06 : rapprochement à trois temps (flux + pièce + écriture) avec alertes
app.get("/api/v1/flux/rapprochement", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await rapprochement(req.user!.societeId));
});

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

// ---------- DOC-07 : statut des clés API (clé IA requise par la SFD CFG-02) ----------
app.get("/api/v1/configuration/cles/statut", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  const cles = await prisma.cleApi.findMany({ where: { societeId: req.user!.societeId }, select: { service: true } });
  const services = ["IA", "BANQUE", "FACTURATION", "EDI"];
  const presentes: Record<string, boolean> = {};
  for (const sv of services) presentes[sv] = cles.some((c) => c.service === sv);
  res.json({ iaRequise: true, services: presentes, avertissement: presentes.IA ? null : "Clé API IA non configurée (SFD CFG-02) : les suggestions IA restent en mode mock" });
});

// ---------- Connexions bancaires réelles Qonto / Shine (BAN-01/02/03/10) ----------
// Identifiants chiffrés au repos (cleApi BANQUE_<FOURNISSEUR>, AES-256-GCM), jamais renvoyés.
// OAuth2 Shine par redirection (authorization_code) : /SHINE/oauth/autoriser + /SHINE/oauth/callback.
app.use("/api/v1/connexions-bancaires", banqueOauthRouter);
app.get("/api/v1/connexions-bancaires", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await listerFournisseurs(req.user!.societeId));
});

app.put("/api/v1/connexions-bancaires/:fournisseur", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const r = await enregistrerIdentifiants(req.user!.societeId, req.params.fournisseur, req.body?.identifiants ?? {}, req.user!.id);
    res.status(200).json(r);
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : st === 400 ? "BAD_REQUEST" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.delete("/api/v1/connexions-bancaires/:fournisseur", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json(await supprimerIdentifiants(req.user!.societeId, req.params.fournisseur, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/connexions-bancaires/:fournisseur/tester", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json(await testerConnexion(req.user!.societeId, req.params.fournisseur, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_CONNEXION", message: (err as Error).message });
  }
});

app.post("/api/v1/connexions-bancaires/:fournisseur/synchroniser", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
    res.json(await synchroniserFournisseur(req.user!.societeId, req.params.fournisseur, req.user!.id, annee));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_SYNCHRO", message: (err as Error).message });
  }
});

// BAN-18 : années réellement disponibles chez le connecteur Studio Shine (peuple le filtre « Année à charger »)
app.get("/api/v1/connexions-bancaires/:fournisseur/annees-disponibles", authMiddleware, async (req: AuthRequest, res) => {
  try {
    if (!fournisseurValide(req.params.fournisseur)) {
      return res.status(404).json({ code: "INCONNU", message: "Fournisseur inconnu" });
    }
    if (req.params.fournisseur.toUpperCase() !== "SHINE") {
      return res.status(422).json({ code: "UNPROCESSABLE", message: "Les années disponibles via connecteur Studio ne sont prévues que pour SHINE" });
    }
    res.json(await anneesDisponiblesStudio(req.user!.societeId));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "ECHEC_ANNEE_DISPONIBLES", message: (err as Error).message });
  }
});

// BAN-17 : chargement IA direct via le connecteur Studio Shine (sans tenter la connexion directe Shine)
app.post("/api/v1/connexions-bancaires/:fournisseur/charger-ia", authMiddleware, async (req: AuthRequest, res) => {
  try {
    if (!fournisseurValide(req.params.fournisseur)) {
      return res.status(404).json({ code: "INCONNU", message: "Fournisseur inconnu" });
    }
    if (req.params.fournisseur.toUpperCase() !== "SHINE") {
      return res.status(422).json({ code: "UNPROCESSABLE", message: "Le chargement IA par connecteur Studio n'est prévu que pour SHINE" });
    }
    const annee = Number.isFinite(Number(req.body?.annee)) && req.body?.annee ? Number(req.body.annee) : undefined; // BAN-18
    res.json(await rapatrierViaConnecteurStudio(req.user!.societeId, annee, req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "INCONNU" : "ECHEC_CHARGEMENT_IA", message: (err as Error).message });
  }
});

// ---------- TVA activable/désactivable + déclarations CA3/CA12 (TVA-01…06) ----------
app.get("/api/v1/tva/parametre", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await parametreTva(req.user!.societeId));
});

app.put("/api/v1/tva/parametre", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { regime, dateEffet } = req.body ?? {};
    res.json(await setParametreTva(req.user!.societeId, String(regime), String(dateEffet), req.user!.id));
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/tva/declarations/calculer", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { exerciceId, periode } = req.body ?? {};
    res.json({ declaration: await calculerDeclaration(req.user!.societeId, Number(exerciceId), String(periode)) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.get("/api/v1/tva/declarations", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ declarations: await listerDeclarations(req.user!.societeId, req.query.exerciceId ? Number(req.query.exerciceId) : undefined) });
});

app.post("/api/v1/tva/declarations/:id/valider", authMiddleware, requireRole("VALIDATION", "CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ declaration: await validerDeclaration(req.user!.societeId, Number(req.params.id), req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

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

// ---------- EDI fiscal annuel (EDI-01…09) ----------
app.post("/api/v1/edi/liasses/generer", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    const { exerciceId, type } = req.body ?? {};
    res.status(201).json(await genererLiasse(req.user!.societeId, Number(exerciceId), String(type), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.get("/api/v1/edi/liasses", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ liasses: await listerLiasses(req.user!.societeId, req.query.exerciceId ? Number(req.query.exerciceId) : undefined) });
});

app.post("/api/v1/edi/liasses/:id/valider", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ liasse: await validerLiasse(req.user!.societeId, Number(req.params.id), req.user!.id) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/edi/liasses/:id/envoyer", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json(await envoyerLiasse(req.user!.societeId, Number(req.params.id), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/edi/liasses/:id/statut", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  try {
    res.json({ liasse: await suivreLiasse(req.user!.societeId, Number(req.params.id), String(req.body?.statut)) });
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

// EDI-06 : mode dégradé — export EDI texte ou PDF téléversable
app.get("/api/v1/edi/liasses/:id/export", authMiddleware, async (req: AuthRequest, res) => {
  try {
    const id = Number(req.params.id);
    if (String(req.query.format) === "pdf") {
      const pdf = await exportEdiPdf(id, req.user!.societeId);
      res.setHeader("Content-Type", "application/pdf");
      res.setHeader("Content-Disposition", "attachment; filename=liasse-edi.pdf");
      return res.send(pdf);
    }
    const texte = await exportEdiTexte(id, req.user!.societeId);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Content-Disposition", "attachment; filename=liasse-edi.txt");
    res.send(texte);
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: st === 404 ? "NOT_FOUND" : "UNPROCESSABLE", message: (err as Error).message });
  }
});

// EDI-07 : calendrier fiscal + rappels
app.get("/api/v1/edi/calendrier", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await calendrierFiscal(req.user!.societeId));
});

// ---------- 2FA TOTP ----------
app.post("/api/v1/auth/totp/init", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await initTotp(req.user!.id));
});

app.post("/api/v1/auth/totp/activer", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json(await activerTotp(req.user!.id, String(req.body?.secret), String(req.body?.code), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.post("/api/v1/auth/totp/desactiver", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json(await desactiverTotp(req.user!.id, String(req.body?.code), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// ---------- BAN-04 : récupération auto des pièces bancaires + BAN-09 conservation ----------
app.post("/api/v1/banque/connexions/:id/pieces", authMiddleware, async (req: AuthRequest, res) => {
  try {
    res.json(await recupererPiecesBanque(req.user!.societeId, Number(req.params.id), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

app.get("/api/v1/configuration/conservation", authMiddleware, async (req: AuthRequest, res) => {
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: req.user!.societeId } });
  res.json({ dureeConservationAnnees: s.dureeConservationAn, conforme: s.dureeConservationAn >= 10 });
});

// ---------- Santé ----------
app.get("/api/v1/health", (_req, res) => res.json({ status: "ok" }));

const PORT = Number(process.env.PORT || 5060);
if (require.main === module) {
  app.listen(PORT, () => console.log(`compta-api démarrée sur le port ${PORT}`));
}

export default app;
