import { Router } from "express";

import { AuthRequest, authMiddleware } from "../auth";
import { prisma } from "../http/prisma";
import { exerciceDeLaSociete, themeRequete, infosSocietePdf, anneesExport } from "../http/helpers";
import { exportFEC } from "../services/fec.service";
import { compteDeResultat, sig, crComparatif, bilanComparatif } from "../services/cloture.service";
import { genererPdfTableau, genererPdfSections, LignePdfTableau, SAISONS_PDF, SaisonPdf } from "../services/pdf.service";

/**
 * Routes Exports (HIS-05 : FEC, compte de résultat CSV/PDF, bilan, bilan-complet) +
 * cluster PDF (fmtEurPdf / fmtPctPdf / sectionBilanPdf) — chantier 4
 * (docs/plan-decoupage-server.md). Déplacés à l'identique depuis server.ts (3 régions
 * dispersées) : comportement strictement inchangé, corps des handlers et helpers préservés
 * OCTET PAR OCTET — y compris les espaces insécables U+00A0/U+202F du formatage monétaire
 * (ne pas les retaper à la main). Le préfixe `/api/v1/exports` est porté par le montage
 * dans server.ts (app.use("/api/v1/exports", exportsRouter)) ; les chemins ci-dessous sont
 * relatifs. Ordre relatif des 4 routes préservé (chemins statiques distincts, aucune
 * capture possible). Les helpers PDF sont placés en tête du module pour lisibilité.
 * Filet de sécurité : tests/caracterisation-exports.test.ts (écrits AVANT le déplacement)
 * + tests/etats-fec.test.ts + tests/exports-bilan.test.ts + tests/pdf.test.ts, passés
 * sans modification après.
 */

const router = Router();

// ---------- HIS-05 (maquette 17) : exports Bilan détaillé et Bilan + Résultat ----------
// Colonnes d'années : `annees=2026,2025,…` (plusieurs bilans possibles) — défaut : année de la page + N-1.
// `theme` : visuel saisonnier de l'utilisateur reproduit sur les PDF (hiver|printemps|ete|automne, défaut hiver).

// themeRequete déplacée dans http/helpers.ts (chantier 4, étape 0).

// infosSocietePdf déplacé dans http/helpers.ts (chantier 4, incrément 2).

const fmtEurPdf = (v: number) => v.toLocaleString("fr-FR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).replace(/ | /g, " ");
const fmtPctPdf = (n: number, n1: number) =>
  n1 === 0 ? (n !== 0 ? "n/a" : "0,0%") : `${((n - n1) / Math.abs(n1) * 100).toLocaleString("fr-FR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`;

/** Années à exporter : `annees` explicite, sinon année de la page (filtre `annee` ou exercice) + N-1. */
// anneesExport déplacé dans http/helpers.ts (chantier 4, incrément 2).

function sectionBilanPdf(comp: { annees: number[]; lignes: Awaited<ReturnType<typeof bilanComparatif>>["lignes"] }, theme?: string) {
  return {
    titre: "Bilan",
    periode: comp.annees.length > 1 ? `Bilans au ${comp.annees.map((a) => `31/12/${a}`).join(", au ")}` : `Bilan au 31/12/${comp.annees[0]}`,
    colonnes: ["%", ...comp.annees.map((a) => `Bilan ${a} (€)`)],
    lignes: comp.lignes.map((l): LignePdfTableau => ({
      classe: l.niveau === 0 ? "bloc" : l.niveau === 4 ? "total" : l.niveau === 3 ? "compte" : "sous",
      libelle: l.libelle,
      compte: l.compte,
      pct: comp.annees.length >= 2 ? fmtPctPdf(l.valeurs[0], l.valeurs[1]) : undefined,
      valeurs: l.valeurs.map(fmtEurPdf),
    })),
    theme,
  };
}

router.get("/fec", authMiddleware, async (req: AuthRequest, res) => {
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

// HIS-05 : exports par exercice — FEC (déjà), compte de résultat en CSV (tableur) ou PDF
router.get("/compte-de-resultat", authMiddleware, async (req: AuthRequest, res) => {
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
      valeurs: [fmtEur(l.n), fmtEur(l.n1)],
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
      // `theme` : visuel saisonnier actif de l'utilisateur reproduit sur le PDF (défaut hiver/Iceberg)
      theme: SAISONS_PDF.includes(String(req.query.theme) as SaisonPdf) ? String(req.query.theme) : undefined,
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

router.get("/bilan", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const format = String(req.query.format ?? "csv");
  const theme = themeRequete(req);
  const annees = await anneesExport(req, exerciceId);
  const comp = await bilanComparatif(exerciceId, annees);
  const suffix = `${exerciceId}${annees.length ? `_${annees.join("-")}` : ""}`;
  if (format === "pdf") {
    const { bloc } = await infosSocietePdf(req.user!.societeId);
    const pdf = genererPdfTableau({ ...sectionBilanPdf(comp, theme), societe: bloc });
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="bilan_${suffix}.pdf"`);
    return res.send(pdf);
  }
  const rows = [
    ["code", "libelle", ...annees.map((a) => `bilan_${a}_EUR`)].join(";"),
    ...comp.lignes.map((l) =>
      [l.compte ?? "", `"${l.libelle.replace(/"/g, '""')}"`, ...l.valeurs.map((v) => v.toFixed(2).replace(".", ","))].join(";")
    ),
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="bilan_${suffix}.csv"`);
  res.send(rows.join("\r\n") + "\r\n");
});

// Bilan complet = Bilan + Compte de résultat (+ SIG en CSV) dans un seul export (maquette 17, haut de page États)
router.get("/bilan-complet", authMiddleware, async (req: AuthRequest, res) => {
  const exerciceId = Number(req.query.exerciceId);
  if (!(await exerciceDeLaSociete(exerciceId, req.user!.societeId))) {
    return res.status(403).json({ code: "FORBIDDEN", message: "Exercice d'une autre société" });
  }
  const annee = req.query.annee ? Number(req.query.annee) : undefined; // filtre « Année » de la page États
  const format = String(req.query.format ?? "csv");
  const theme = themeRequete(req);
  const annees = await anneesExport(req, exerciceId);
  const compBilan = await bilanComparatif(exerciceId, annees);
  const cr = await compteDeResultat(exerciceId, annee);
  const s = await sig(exerciceId, annee);
  const suffix = `${exerciceId}${annee ? `_${annee}` : ""}`;
  if (format === "pdf") {
    const { bloc } = await infosSocietePdf(req.user!.societeId);
    const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } });
    const compCr = await crComparatif(exerciceId, annee);
    const classeOf = (l: (typeof compCr.lignes)[number]): LignePdfTableau["classe"] =>
      l.niveau === 0 ? "bloc" : l.niveau === 1 ? "poste" : l.niveau === 2 ? "sous" : l.niveau === 3 ? "compte" : l.resultat ? "resultat" : "total";
    const sectionCr = {
      titre: "Compte de résultats",
      periode: annee
        ? `Écritures de ${compCr.anneeN}` + (compCr.anneeN1 ? ` — comparatif avec ${compCr.anneeN1}` : "")
        : `Exercice du ${ex.dateOuverture} au 31/12/${compCr.anneeN}` + (compCr.anneeN1 ? ` — comparatif avec ${compCr.anneeN1}` : ""),
      colonnes: ["%", `Balance ${compCr.anneeN} (€)`, "Balance N-1 (€)"],
      lignes: compCr.lignes.map((l): LignePdfTableau => ({
        classe: classeOf(l),
        libelle: l.libelle,
        compte: l.compte,
        pct: fmtPctPdf(l.n, l.n1),
        valeurs: [fmtEurPdf(l.n), fmtEurPdf(l.n1)],
      })),
    };
    const pdf = genererPdfSections(bloc, theme, [sectionBilanPdf(compBilan), sectionCr]);
    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", `attachment; filename="bilan_complet_${suffix}.pdf"`);
    return res.send(pdf);
  }
  const rows = [
    "section;code;libelle;" + annees.map((a) => `bilan_${a}_EUR`).join(";") + ";montant_EUR",
    ...compBilan.lignes.map((l) => ["BILAN", l.compte ?? "", `"${l.libelle.replace(/"/g, '""')}"`, ...l.valeurs.map((v) => v.toFixed(2).replace(".", ",")), ""].join(";")),
    ...cr.lignes.map((l) => ["COMPTE_DE_RESULTAT", l.code, `"${l.libelle.replace(/"/g, '""')}"`, ...annees.map(() => ""), l.montant.toFixed(2).replace(".", ",")].join(";")),
    ["COMPTE_DE_RESULTAT", "TOTAL_PRODUITS", "", ...annees.map(() => ""), cr.totalProduits.toFixed(2).replace(".", ",")].join(";"),
    ["COMPTE_DE_RESULTAT", "TOTAL_CHARGES", "", ...annees.map(() => ""), cr.totalCharges.toFixed(2).replace(".", ",")].join(";"),
    ["COMPTE_DE_RESULTAT", "RESULTAT", "", ...annees.map(() => ""), cr.resultat.toFixed(2).replace(".", ",")].join(";"),
    ...s.map((x) => ["SIG", x.code ?? "", `"${x.libelle.replace(/"/g, '""')}"`, ...annees.map(() => ""), x.montant.toFixed(2).replace(".", ",")].join(";")),
  ];
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader("Content-Disposition", `attachment; filename="bilan_complet_${suffix}.csv"`);
  res.send(rows.join("\r\n") + "\r\n");
});

export default router;
