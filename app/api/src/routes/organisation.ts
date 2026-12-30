import express, { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import { prisma } from "../http/prisma";
import { audit } from "../services/compta.service";
import { extraireTexte } from "../services/pieces.service";

/**
 * Routes Organisation (GET /organisation ORG-01/02/04, POST /organisation/guide ORG-03,
 * GET /utilisateurs ORG-05, PUT /utilisateurs/:id/role ORG-05) — chantier 4, étape 2
 * (docs/plan-decoupage-server.md). Déplacées à l'identique depuis la section Organisation
 * de server.ts : comportement strictement inchangé, corps des handlers préservés octet par
 * octet. Montage dans server.ts : app.use("/api/v1", organisationRouter), à la position de
 * la section Organisation ; les chemins ci-dessous sont relatifs à /api/v1. Ordre relatif
 * des routes préservé.
 * Contrat d'upload binaire : POST /organisation/guide utilise express.raw (corps brut) ;
 * le parseur JSON global (http/middlewares.ts, monté AVANT les routeurs) exonère ce chemin
 * via EST_UPLOAD_BINAIRE — inchangé par le présent déplacement.
 * Filet de sécurité : tests/caracterisation-organisation.test.ts (écrits AVANT le
 * déplacement) + tests/organisation.test.ts + tests/maquettes-organisation.test.ts,
 * passés sans modification après.
 */

const router = Router();

// ---------- Organisation (SFD §6.12, ORG-01…06 — page unique depuis le dédoublonnage v1.11) ----------
// ORG-01/02/03/04 : infos société + guide interne + normes selon typeSociete + utilisateur actif
router.get("/organisation", authMiddleware, async (req: AuthRequest, res) => {
  const societe = await prisma.societe.findUnique({ where: { id: req.user!.societeId } });
  if (!societe) return res.status(404).json({ code: "NOT_FOUND", message: "Société introuvable" });
  const utilisateurs = await prisma.utilisateur.findMany({
    where: { societeId: req.user!.societeId },
    select: { id: true, email: true, role: true, statut: true, societeId: true, createdAt: true },
    orderBy: { email: "asc" },
  });
  // ORG-04 : normes comptables applicables selon le type de société
  const normes = {
    communes: "PCG (règlement ANC n° 2014-03 modifié) · piste d'audit et FEC (art. L.47 A LPF, NF Z 42-020 / NF 20306) · conservation 10 ans (art. L.123-22 C. com.) · facturation électronique (art. 289 CGI) · TVA (CGI, art. 293 B)",
    NUMERIQUE: "Liasse 2050-2059 (réel normal IS) ou 2033 (simplifié) + 2065 (IS) ou 2035/2042 (IR) ; TVA CA3/CA12 ; CR par nature (classes 6/7) avec SIG",
    SCI: "IS : liasse 2072 + 2050-SD ; IR (transparence) : déclaration 2044 ; TVA selon location (nue : non assujettie ; meublée : CA3/CA12) ; comptes 26/27, 61/70",
  };
  res.json({
    societe,
    moi: { id: req.user!.id, email: req.user!.email, role: req.user!.role, societeId: req.user!.societeId },
    utilisateurs,
    normes: { ...normes, applicables: normes[societe.typeSociete as "NUMERIQUE" | "SCI"] ?? normes.NUMERIQUE },
  });
});

// ORG-03 : chargement manuel du guide de comptabilité interne (fichier HTML / PDF textuel / TXT →
// texte extrait puis stocké en societe.guideInterne ; la page Organisation reste en lecture seule ensuite).
// Rôle CLÔTURE requis (dirigeant), tracé dans la piste d'audit.
router.post("/organisation/guide", authMiddleware, requireRole("CLOTURE"), express.raw({ type: "*/*", limit: "10mb" }), async (req: AuthRequest, res) => {
  try {
    const nom = String(req.query.nom ?? "guide");
    const type = String(req.headers["content-type"] ?? "application/octet-stream");
    const contenu = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body ?? "");
    if (contenu.length === 0) return res.status(400).json({ code: "BAD_REQUEST", message: "contenu vide" });
    if (contenu.length > 10 * 1024 * 1024) return res.status(413).json({ code: "TROP_GROS", message: "Guide trop volumineux (10 Mo max)" });
    const texte = extraireTexte(nom, type, contenu);
    if (!texte || !texte.trim()) {
      return res.status(422).json({
        code: "TEXTE_NON_EXTRACTIBLE",
        message: "Aucun texte extractible (PDF scanné/image ?) — fournissez un HTML, un PDF textuel ou un fichier texte",
      });
    }
    const guide = texte.slice(0, 500000); // borne de stockage du guide
    const societe = await prisma.societe.update({ where: { id: req.user!.societeId }, data: { guideInterne: guide } });
    await audit(req.user!.id, "CHARGEMENT_GUIDE_INTERNE", `societe:${societe.id} fichier:${nom} longueur:${guide.length}`);
    res.status(201).json({ ok: true, longueur: guide.length, extrait: guide.slice(0, 500), societeId: societe.id });
  } catch (err) {
    res.status(422).json({ code: "UNPROCESSABLE", message: (err as Error).message });
  }
});

// ORG-05 : liste des utilisateurs de la société de l'utilisateur connecté (filtrée côté serveur par societeId du JWT)
router.get("/utilisateurs", authMiddleware, async (req: AuthRequest, res) => {
  const utilisateurs = await prisma.utilisateur.findMany({
    where: { societeId: req.user!.societeId },
    select: { id: true, email: true, role: true, statut: true, societeId: true, createdAt: true },
    orderBy: { email: "asc" },
  });
  res.json({ utilisateurs });
});

// ORG-05 : le dirigeant (rôle CLÔTURE) modifie le rôle d'un utilisateur de SA société ;
// 403 si non CLÔTURE, si autre société, ou si l'utilisateur vise son propre compte ; tracé dans l'audit
router.put("/utilisateurs/:id/role", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  const role = String(req.body?.role ?? "");
  if (!["SAISIE", "VALIDATION", "CLOTURE"].includes(role)) {
    return res.status(422).json({ code: "UNPROCESSABLE", message: "role : SAISIE | VALIDATION | CLOTURE" });
  }
  const cible = await prisma.utilisateur.findUnique({ where: { id: Number(req.params.id) } });
  if (!cible || cible.societeId !== req.user!.societeId) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Utilisateur d'une autre société ou introuvable" });
  }
  if (cible.id === req.user!.id) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Un utilisateur ne peut pas modifier son propre rôle" });
  }
  const maj = await prisma.utilisateur.update({ where: { id: cible.id }, data: { role } });
  await audit(req.user!.id, "CHANGEMENT_ROLE", `utilisateur:${cible.id} ancien:${cible.role} nouveau:${role}`);
  res.json({ utilisateur: { id: maj.id, email: maj.email, role: maj.role, statut: maj.statut, societeId: maj.societeId } });
});

export default router;
