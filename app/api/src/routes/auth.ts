import argon2 from "argon2";
import crypto from "crypto";
import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole, signToken, COOKIE_SESSION } from "../auth";
import { prisma } from "../http/prisma";
import { audit } from "../services/compta.service";
import { initTotp, activerTotp, desactiverTotp, verifierTotp } from "../services/totp.service";
import { limiteurDebit } from "../http/rate-limit"; // F1 : anti force brute (STD §9.7)
import { totpObligatoire, cookieSecure, cookieSameSite } from "../http/exposition"; // F3/F4/F13 : mode exposé (DEP-03)

/**
 * Routes Auth (login, logout, moi, register AUT-01, admin/demandes AUT-02/03,
 * mot-de-passe-oublie AUT-04, reinitialiser AUT-05, changer-mot-de-passe, 2FA TOTP) —
 * chantier 4, étape 2 (docs/plan-decoupage-server.md). Déplacées à l'identique depuis
 * server.ts (2 régions) : comportement strictement inchangé, corps des handlers préservés
 * octet par octet. Domaine sensible (revue sécurité point 2 : cookie HttpOnly
 * `compta_token` SameSite paramétrable (F13, défaut Strict) posé au login et effacé au logout, contrôle TOTP au
 * login) — ne pas modifier la logique en déplaçant.
 * Montage dans server.ts : app.use("/api/v1", authRouter), à la position d'origine de la
 * section Auth (premières routes du fichier) ; les chemins ci-dessous sont relatifs à
 * /api/v1. Ordre relatif des routes préservé.
 * Filet de sécurité : tests/caracterisation-auth.test.ts (écrits AVANT le déplacement)
 * + tests/securite-roles-config.test.ts + tests/revue-securite.test.ts + tests/totp.test.ts
 * + tests/compte-et-ia.test.ts + tests/organisation.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- Auth ----------
router.post("/auth/login", limiteurDebit(), async (req, res) => { // F1
  const { email, password } = req.body ?? {};
  if (!email || !password) return res.status(400).json({ code: "BAD_REQUEST", message: "email et password requis" });
  const user = await prisma.utilisateur.findUnique({ where: { email } });
  if (!user) return res.status(401).json({ code: "UNAUTHORIZED", message: "Identifiants invalides" });
  const ok = await argon2.verify(user.passwordHash, password);
  if (!ok) return res.status(401).json({ code: "UNAUTHORIZED", message: "Identifiants invalides" });
  // AUT-01 : un compte EN_ATTENTE (ou REFUSE) ne peut pas se connecter
  // (statut absent sur une base non migrée = compte historique, autorisé)
  if ((user.statut && user.statut !== "ACTIF") || (user.statut !== undefined && user.statut !== null && !user.societeId)) {
    return res.status(401).json({ code: "UNAUTHORIZED", message: "Identifiants invalides" });
  }
  // F3 : 2FA obligatoire (TOTP_OBLIGATOIRE=true, mode exposé DEP-03) — un compte SANS
  // TOTP ne peut pas se connecter ; l'enrôlement se fait en local avant exposition.
  if (totpObligatoire() && !user.totpSecret) {
    return res.status(403).json({ code: "TOTP_OBLIGATOIRE", message: "2FA TOTP obligatoire en mode exposé — activez la 2FA en local (mode non exposé) avant exposition" });
  }
  // 2FA TOTP : si activée, un code valide est exigé (fenêtre ±30 s)
  if (user.totpSecret) {
    const code = String(req.body?.totp ?? "");
    if (!code) return res.status(401).json({ code: "TOTP_REQUIRED", message: "Code TOTP requis (2FA activée)" });
    if (!verifierTotp(user.totpSecret, code)) return res.status(401).json({ code: "TOTP_INVALID", message: "Code TOTP invalide" });
  }
  const token = signToken({ id: user.id, email: user.email, role: user.role, societeId: user.societeId! });
  // Revue sécurité point 2 : poser le JWT dans un cookie HttpOnly, SameSite paramétrable
  // (F13 : défaut Strict ; Lax laisse le cookie au retour SCA cross-site) — invisible
  // pour le JS, contrairement à localStorage.
  // Le token reste renvoyé dans le corps (rétrocompatibilité transitoire des appels directs).
  res.cookie(COOKIE_SESSION, token, {
    httpOnly: true,
    secure: cookieSecure(), // F4 : COOKIE_SECURE prime, repli NODE_ENV (compatibilité)
    sameSite: cookieSameSite(), // F13 : COOKIE_SAMESITE prime, défaut strict (compatibilité)
    maxAge: 8 * 60 * 60 * 1000, // 8 h, aligné sur la durée de vie du JWT (signToken)
  });
  res.json({ token, user: { id: user.id, email: user.email, role: user.role, societeId: user.societeId } });
});

// Revue sécurité point 2 : déconnexion — efface le cookie de session HttpOnly.
router.post("/auth/logout", (_req, res) => {
  res.clearCookie(COOKIE_SESSION, { httpOnly: true, sameSite: cookieSameSite(), secure: cookieSecure() }); // F4/F13
  res.json({ ok: true });
});

router.get("/moi", authMiddleware, async (req: AuthRequest, res) => {
  res.json({ user: req.user });
});

// AUT-01 : auto-enregistrement — compte créé EN_ATTENTE (société attribuée à la validation admin)
router.post("/auth/register", async (req, res) => {
  const { email, password } = req.body ?? {};
  if (!email || !password) return res.status(400).json({ code: "BAD_REQUEST", message: "email et password requis" });
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(email))) return res.status(422).json({ code: "UNPROCESSABLE", message: "Email invalide" });
  if (String(password).length < 12) return res.status(422).json({ code: "UNPROCESSABLE", message: "Mot de passe : 12 caractères minimum" });
  const existe = await prisma.utilisateur.findUnique({ where: { email: String(email) } });
  if (existe) return res.status(409).json({ code: "DEJA_EXISTE", message: "Un compte existe déjà pour cet email" });
  const user = await prisma.utilisateur.create({
    data: { email: String(email), passwordHash: await argon2.hash(String(password)), role: "SAISIE", statut: "EN_ATTENTE", societeId: null },
  });
  res.status(201).json({ ok: true, statut: user.statut, message: "Votre compte est en attente de validation par l'administrateur" });
});

// AUT-02/03 : cloche administrateur — demandes d'habilitation en attente + décision (valider/refuser)
router.get("/admin/demandes", authMiddleware, requireRole("ADMINISTRATEUR"), async (req: AuthRequest, res) => {
  const demandes = await prisma.utilisateur.findMany({
    where: { statut: "EN_ATTENTE" },
    select: { id: true, email: true, statut: true, role: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  res.json({ demandes, enAttente: demandes.length });
});

router.put("/admin/demandes/:id", authMiddleware, requireRole("ADMINISTRATEUR"), async (req: AuthRequest, res) => {
  const decision = String(req.body?.decision ?? "");
  if (!["VALIDER", "REFUSER"].includes(decision)) return res.status(422).json({ code: "UNPROCESSABLE", message: "decision : VALIDER | REFUSER" });
  const user = await prisma.utilisateur.findUnique({ where: { id: Number(req.params.id) } });
  if (!user || user.statut !== "EN_ATTENTE") return res.status(404).json({ code: "NOT_FOUND", message: "Demande introuvable" });
  const maj = await prisma.utilisateur.update({
    where: { id: user.id },
    data: { statut: decision === "VALIDER" ? "ACTIF" : "REFUSE", societeId: decision === "VALIDER" ? req.user!.societeId : null },
  });
  await audit(req.user!.id, decision === "VALIDER" ? "VALIDATION_COMPTE" : "REFUS_COMPTE", `utilisateur:${user.id} email:${user.email}`);
  res.json({ utilisateur: { id: maj.id, email: maj.email, statut: maj.statut, role: maj.role, societeId: maj.societeId } });
});

// AUT-04 : mot de passe oublié — réponse générique identique (ne divulgue pas la liste des utilisateurs)
router.post("/auth/mot-de-passe-oublie", limiteurDebit(), async (req, res) => { // F1
  const email = String(req.body?.email ?? "");
  const user = email ? await prisma.utilisateur.findUnique({ where: { email } }) : null;
  if (user && user.statut === "ACTIF") {
    // Jeton à usage unique, durée limitée (1 h) ; seul le hash est stocké (jamais le jeton en clair).
    // En production, le jeton en clair est transmis par email dans le lien de réinitialisation.
    const clair = crypto.randomBytes(24).toString("hex");
    await prisma.jetonReinitialisation.create({
      data: { utilisateurId: user.id, tokenHash: crypto.createHash("sha256").update(clair).digest("hex"), expireLe: new Date(Date.now() + 3600_000) },
    });
    (res as any).locals = {}; // le jeton n'est jamais renvoyé par l'API en clair (email en prod)
  }
  res.json({ ok: true, message: "Si cette adresse correspond à un compte, un email de réinitialisation a été envoyé" });
});

// AUT-05 : réinitialisation via jeton (usage unique, expiration) — le jeton en clair vient du lien email
router.post("/auth/reinitialiser", limiteurDebit(), async (req, res) => { // F1
  const { token, nouveau } = req.body ?? {};
  if (!token || !nouveau) return res.status(400).json({ code: "BAD_REQUEST", message: "token et nouveau requis" });
  if (String(nouveau).length < 12) return res.status(422).json({ code: "UNPROCESSABLE", message: "Nouveau mot de passe : 12 caractères minimum" });
  const hash = crypto.createHash("sha256").update(String(token)).digest("hex");
  const jeton = await prisma.jetonReinitialisation.findFirst({
    where: { tokenHash: hash, usedAt: null, expireLe: { gt: new Date() } },
    orderBy: { id: "desc" },
  });
  if (!jeton) return res.status(400).json({ code: "JETON_INVALIDE", message: "Jeton invalide, expiré ou déjà utilisé" });
  await prisma.jetonReinitialisation.update({ where: { id: jeton.id }, data: { usedAt: new Date() } }); // usage unique
  await prisma.utilisateur.update({ where: { id: jeton.utilisateurId }, data: { passwordHash: await argon2.hash(String(nouveau)) } });
  res.json({ ok: true });
});

// Changement de mot de passe (ex. compte créé avec un mot de passe temporaire à remplacer)
router.post("/auth/changer-mot-de-passe", authMiddleware, async (req: AuthRequest, res) => {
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

// ---------- 2FA TOTP ----------
router.post("/auth/totp/init", authMiddleware, async (req: AuthRequest, res) => {
  res.json(await initTotp(req.user!.id));
});

router.post("/auth/totp/activer", authMiddleware, limiteurDebit(), async (req: AuthRequest, res) => { // F1
  try {
    res.json(await activerTotp(req.user!.id, String(req.body?.secret), String(req.body?.code), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

router.post("/auth/totp/desactiver", authMiddleware, limiteurDebit(), async (req: AuthRequest, res) => { // F1
  // F3 : désactivation de la 2FA interdite quand elle est obligatoire (mode exposé).
  if (totpObligatoire()) {
    return res.status(403).json({ code: "TOTP_OBLIGATOIRE", message: "Désactivation de la 2FA interdite en mode exposé (TOTP_OBLIGATOIRE=true)" });
  }
  try {
    res.json(await desactiverTotp(req.user!.id, String(req.body?.code), req.user!.id));
  } catch (err) {
    const st = (err as any).status ?? 422;
    res.status(st).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

export default router;
