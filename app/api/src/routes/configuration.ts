import { Router } from "express";

import { AuthRequest, authMiddleware, requireRole } from "../auth";
import { chiffrer } from "../chiffrement";
import { prisma } from "../http/prisma";

/**
 * Routes Configuration (CFG-06 clés API, DOC-07 statut des clés, BAN-09 conservation) —
 * chantier 4, étape 1 (docs/plan-decoupage-server.md). Déplacées à l'identique depuis
 * server.ts (3 blocs dispersés) : comportement strictement inchangé (corps des handlers
 * préservés octet par octet). Le préfixe `/api/v1/configuration` est porté par le montage
 * dans server.ts (app.use("/api/v1/configuration", configurationRouter)) ; les chemins
 * ci-dessous sont relatifs à ce préfixe. Ordre relatif d'origine préservé (GET /cles,
 * PUT /cles/:service, GET /cles/statut, GET /conservation — méthodes distinctes, pas de
 * capture croisée ; GET /cles en correspondance exacte ne capture pas /cles/statut).
 * Filet de sécurité : tests/caracterisation-configuration.test.ts (écrits AVANT le
 * déplacement) + tests/securite-roles-config.test.ts + tests/banque.test.ts, passés
 * sans modification après.
 */

const router = Router();

// ---------- Configuration (clés API chiffrées au repos AES-256-GCM — CFG-06) ----------
router.get("/cles", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  const cles = await prisma.cleApi.findMany({ where: { societeId: req.user!.societeId } });
  // jamais de valeur en clair
  res.json({ cles: cles.map((c) => ({ id: c.id, service: c.service, dateExpiration: c.dateExpiration, createdAt: c.createdAt })) });
});

router.put("/cles/:service", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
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

// ---------- DOC-07 : statut des clés API (clé IA requise par la SFD CFG-02) ----------
router.get("/cles/statut", authMiddleware, requireRole("CLOTURE"), async (req: AuthRequest, res) => {
  const cles = await prisma.cleApi.findMany({ where: { societeId: req.user!.societeId }, select: { service: true } });
  const services = ["IA", "BANQUE", "BANQUE_INTEGRATEUR", "FACTURATION", "EDI"]; // BANQUE_INTEGRATEUR : P1 lot 2 (CFG-05 étendu, BAN-19)
  const presentes: Record<string, boolean> = {};
  for (const sv of services) presentes[sv] = cles.some((c) => c.service === sv);
  res.json({ iaRequise: true, services: presentes, avertissement: presentes.IA ? null : "Clé API IA non configurée (SFD CFG-02) : les suggestions IA restent en mode mock" });
});

router.get("/conservation", authMiddleware, async (req: AuthRequest, res) => {
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: req.user!.societeId } });
  res.json({ dureeConservationAnnees: s.dureeConservationAn, conforme: s.dureeConservationAn >= 10 });
});

export default router;
