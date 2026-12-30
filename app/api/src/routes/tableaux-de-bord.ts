import { Router } from "express";

import { AuthRequest, authMiddleware } from "../auth";
import { prisma } from "../http/prisma";
import { trancheAnciennete } from "../http/helpers";
import { compteursJustification } from "../services/justification.service";

/**
 * Route Tableaux de bord (TRV-05 avancé : GET /tableaux-de-bord/aging — aging créances
 * 411 / dettes 401 par ancienneté, alertes, compteurs de justification JUS-32) —
 * chantier 4, étape 3 (docs/plan-decoupage-server.md). Déplacée à l'identique depuis la
 * section « TRV-05 avancé : tableau de bord » de server.ts : comportement strictement
 * inchangé, corps du handler préservé octet par octet. Montage dans server.ts :
 * app.use("/api/v1", tableauxDeBordRouter), à la position de la section ; le chemin
 * ci-dessous est relatif à /api/v1.
 * Filet de sécurité : tests/caracterisation-tableaux-de-bord.test.ts (écrits AVANT le
 * déplacement) + tests/tableau-de-bord-avance.test.ts, passés sans modification après.
 */

const router = Router();

// ---------- TRV-05 avancé : tableau de bord (aging créances/dettes, alertes, compteurs JUS-32) ----------
// trancheAnciennete déplacée dans http/helpers.ts (chantier 4, étape 0).

router.get("/tableaux-de-bord/aging", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  if (!ex || ex.societeId !== req.user!.societeId) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : ex.annee; // défaut : année de l'exercice (HIS-07)
  const lignes = await prisma.ligneEcriture.findMany({
    where: {
      lettrage: null, // seules les lignes non lettrées restent en créance/dette
      ecriture: { statut: { not: "ANNULEE" }, exerciceId, date: { endsWith: `/${annee}` } },
      compte: { code: { startsWith: "411" } },
    },
    include: { ecriture: true },
  });
  const lignesDettes = await prisma.ligneEcriture.findMany({
    where: {
      lettrage: null,
      ecriture: { statut: { not: "ANNULEE" }, exerciceId, date: { endsWith: `/${annee}` } },
      compte: { code: { startsWith: "401" } },
    },
    include: { ecriture: true },
  });
  const aujourdhui = new Date();
  const buckets = () => [{ tranche: "0-30", montant: 0 }, { tranche: "31-60", montant: 0 }, { tranche: "61-90", montant: 0 }, { tranche: ">90", montant: 0 }];
  const creances = buckets();
  for (const l of lignes) {
    const [j, m, a] = l.ecriture.date.split("/").map(Number);
    const jours = Math.floor((aujourdhui.getTime() - new Date(a, m - 1, j).getTime()) / 86400000);
    const solde = l.debit - l.credit;
    if (solde <= 0) continue;
    creances.find((b) => b.tranche === trancheAnciennete(jours))!.montant += solde;
  }
  const dettes = buckets();
  for (const l of lignesDettes) {
    const [j, m, a] = l.ecriture.date.split("/").map(Number);
    const jours = Math.floor((aujourdhui.getTime() - new Date(a, m - 1, j).getTime()) / 86400000);
    const solde = l.credit - l.debit;
    if (solde <= 0) continue;
    dettes.find((b) => b.tranche === trancheAnciennete(jours))!.montant += solde;
  }
  const total = (b: { montant: number }[]) => b.reduce((s, x) => s + x.montant, 0);
  const creancesEchouees = creances.find((b) => b.tranche === ">90")!.montant;
  const compteurs = await compteursJustification(req.user!.societeId, exerciceId);
  const alertes = [
    ...(creancesEchouees > 0 ? [{ type: "CREANCES_ECHOUES", message: `${creancesEchouees.toFixed(2)} € de créances échues depuis plus de 90 jours`, montant: creancesEchouees }] : []),
    ...(compteurs.nonJustifiees > 0 ? [{ type: "ECRITURES_NON_JUSTIFIEES", message: `${compteurs.nonJustifiees} écriture(s) bancaire(s) non justifiée(s) (JUS-32)`, montant: compteurs.nonJustifiees }] : []),
    ...(compteurs.aTransmettre > 0 ? [{ type: "PIECES_A_TRANSMETTRE", message: `${compteurs.aTransmettre} lot(s) de justificatifs à transmettre (JUS-30)`, montant: compteurs.aTransmettre }] : []),
  ];
  res.json({
    aging: { creances: { total: total(creances), buckets: creances }, dettes: { total: total(dettes), buckets: dettes } },
    alertes,
    justification: compteurs,
  });
});

export default router;
