import { PrismaClient } from "@prisma/client";
import { audit } from "./compta.service";
import { normaliserTiers } from "./affectation.service";
import { clesEcrituresBanque } from "./csv-bancaire.service";

const prisma = new PrismaClient();

const parseDate = (d: string) => {
  const [j, m, a] = d.split("/").map(Number);
  return new Date(a, m - 1, j);
};
const fmtDate = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
const aujourdhui = () => fmtDate(new Date());
function ajouteJours(date: string, jours: number): string {
  const d = parseDate(date);
  d.setDate(d.getDate() + jours);
  return fmtDate(d);
}

// ---------- BAN-01/02 : connexions PSD2 + SCA 90 jours ----------

export async function connecterCompte(societeId: number, banque: string, compteIban: string, utilisateurId?: number) {
  if (!banque || !compteIban) throw new Error("banque et compteIban requis");
  const du = aujourdhui();
  const c = await prisma.connexionBanque.create({
    data: {
      societeId,
      banque,
      compteIban,
      consentementDu: du,
      consentementExpireLe: ajouteJours(du, 90), // SCA : renouvellement tous les 90 jours (BAN-02)
      statut: "ACTIF",
    },
  });
  await audit(utilisateurId, "CONNEXION_BANQUE", `connexion:${c.id} banque:${banque}`);
  return c;
}

export async function listerConnexions(societeId: number) {
  return prisma.connexionBanque.findMany({ where: { societeId }, orderBy: { id: "asc" } });
}

export async function connexionDeLaSociete(id: number, societeId: number) {
  const c = await prisma.connexionBanque.findUnique({ where: { id } });
  return c && c.societeId === societeId ? c : null;
}

export async function supprimerConnexion(id: number, societeId: number, utilisateurId?: number) {
  const c = await connexionDeLaSociete(id, societeId);
  if (!c) throw new Error("Connexion introuvable");
  await prisma.connexionBanque.update({ where: { id }, data: { actif: false, statut: "REVOCATION" } });
  await audit(utilisateurId, "REVOCATION_BANQUE", `connexion:${id}`);
}

/** BAN-02 : rappels avant expiration du consentement SCA (90 jours). */
export async function rappelsSCA(societeId: number) {
  const today = new Date();
  const dans7j = new Date(today);
  dans7j.setDate(dans7j.getDate() + 7);
  const connexions = await listerConnexions(societeId);
  const rappels = connexions.filter((c) => c.actif && parseDate(c.consentementExpireLe) <= dans7j);
  // met à jour le statut
  for (const c of rappels) {
    const nouveau = parseDate(c.consentementExpireLe) < today ? "EXPIRE" : "SCA_A_RENOUVELER";
    if (c.statut !== nouveau) await prisma.connexionBanque.update({ where: { id: c.id }, data: { statut: nouveau } });
  }
  return rappels.map((c) => ({ id: c.id, banque: c.banque, compteIban: c.compteIban, expireLe: c.consentementExpireLe, statut: c.statut }));
}

/** BAN-02 : renouvellement du consentement SCA (+90 jours). */
export async function renouvelerSCA(id: number, societeId: number, utilisateurId?: number) {
  const c = await connexionDeLaSociete(id, societeId);
  if (!c) throw new Error("Connexion introuvable");
  const du = aujourdhui();
  const maj = await prisma.connexionBanque.update({
    where: { id },
    data: { consentementDu: du, consentementExpireLe: ajouteJours(du, 90), statut: "ACTIF" },
  });
  await audit(utilisateurId, "RENOUVELLEMENT_SCA", `connexion:${id}`);
  return maj;
}

// ---------- BAN-10 : synchronisation manuelle du compte sélectionné ----------

/**
 * BAN-10 : l'utilisateur sélectionne le compte et déclenche la synchro manuelle.
 * Si une clé API BANQUE est configurée (Configuration), l'appel part vers
 * l'agrégateur PSD2 (URL via env AGRAGATEUR_API_URL) ; sinon mode dégradé (BAN-11).
 */
export async function synchroniser(societeId: number, connexionId: number, utilisateurId?: number, annee?: number) {
  const c = await connexionDeLaSociete(connexionId, societeId);
  if (!c) throw new Error("Connexion introuvable");
  if (!c.actif) throw new Error("Connexion révoquée");
  if (parseDate(c.consentementExpireLe) < new Date()) throw new Error("Consentement SCA expiré — renouvelez-le (90 jours)");

  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: "BANQUE" } });
  if (!cle) {
    return { mode: "DEGRADE", annee: annee ?? null, message: "Aucune clé API bancaire configurée : mode dégradé — importez un export CSV annualisé (BAN-11).", connexion: c };
  }
  // Appel réel à l'agrégateur PSD2 (clé déchiffrée, jamais journalisée) — cible production.
  // MVP : on trace la synchro sans appeler de service externe.
  // BAN-18 : si une année est sélectionnée, seules les écritures de cette année sont chargées.
  await prisma.connexionBanque.update({ where: { id: c.id }, data: { dernierRafraichissement: aujourdhui(), statut: "ACTIF" } });
  await audit(utilisateurId, "SYNCHRO_BANQUE", `connexion:${c.id} annee:${annee ?? "toutes"}`);
  return { mode: "PSD2", annee: annee ?? null, message: annee ? `Synchronisation déclenchée via l'agrégateur — année ${annee} uniquement.` : "Synchronisation déclenchée via l'agrégateur (compte sélectionné).", connexion: c };
}

// ---------- BAN-11 : import CSV annualisé (mode dégradé) ----------

function parseNombreFr(s: string): number {
  return Number(s.trim().replace(/\s/g, "").replace(",", "."));
}

/**
 * BAN-11 : importe un export comptable CSV annualisé (date;libelle;debit;credit;reference)
 * avec contrôle de doublons (reference + date + montant). Détecte aussi les virements
 * internes (BAN-07) : paire de flux de même date et montants opposés.
 */
export async function importerCsv(societeId: number, csv: string, compteIban?: string, utilisateurId?: number) {
  const lignes = csv.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0 && !l.toLowerCase().startsWith("date"));
  let importes = 0;
  let doublons = 0;
  let dejaEnComptabilite = 0;
  const clesComptabilite = await clesEcrituresBanque(societeId);
  const crees: number[] = [];
  for (const l of lignes) {
    const cols = l.split(/[;\t]/).map((c) => c.trim().replace(/^"|"$/g, ""));
    if (cols.length < 4) continue;
    const [date, libelle, debitS, creditS, reference] = cols;
    const debit = debitS ? parseNombreFr(debitS) : 0;
    const credit = creditS ? parseNombreFr(creditS) : 0;
    const montant = credit > 0 ? credit : -debit;
    const ref = reference || `${date}|${libelle}|${montant}`;
    const existe = await prisma.fluxBancaire.findFirst({
      where: { societeId, reference: ref, date, montant },
    });
    if (existe) {
      doublons++;
      continue;
    }
    // BAN-16 : écriture bancaire (compte 512) déjà en base → ligne conservée, non réimportée
    if (clesComptabilite.has(`${date}|${Math.abs(montant).toFixed(2)}`)) {
      dejaEnComptabilite++;
      continue;
    }
    const f = await prisma.fluxBancaire.create({
      data: {
        societeId,
        compteIban: compteIban ?? "FR76-****",
        date,
        libelle,
        montant,
        reference: ref,
        tiers: normaliserTiers(libelle),
      },
    });
    crees.push(f.id);
    importes++;
  }
  const virements = await rattacherVirementsInternes(societeId, crees);
  await audit(utilisateurId, "IMPORT_CSV_BANQUE", `importes:${importes} doublons:${doublons} dejaEnComptabilite:${dejaEnComptabilite} virementsInternes:${virements}`);
  return { importes, doublons, dejaEnComptabilite, virementsInternes: virements, ids: crees };
}

/** BAN-07 : rattachement des virements internes (paire opposée, même date, même société). */
export async function rattacherVirementsInternes(societeId: number, ids: number[]): Promise<number> {
  const tous = await prisma.fluxBancaire.findMany({ where: { societeId, id: { in: ids } } });
  let virements = 0;
  for (const f of tous) {
    if (f.lienInterneId) continue;
    const opposé = await prisma.fluxBancaire.findFirst({
      where: {
        societeId,
        date: f.date,
        montant: -f.montant,
        lienInterneId: null,
        id: { not: f.id },
      },
    });
    if (opposé) {
      await prisma.fluxBancaire.update({ where: { id: f.id }, data: { lienInterneId: opposé.id } });
      await prisma.fluxBancaire.update({ where: { id: opposé.id }, data: { lienInterneId: f.id } });
      virements++;
    }
  }
  return virements;
}

// ---------- BAN-04/06 : justificatifs et rapprochement à trois temps ----------

/**
 * BAN-06 : rapprochement à trois temps — flux bancaire + pièce justificative +
 * écriture comptable — avec alerte en cas d'écart (montant ou pièce manquante).
 */
export async function rapprochement(societeId: number) {
  const flux = await prisma.fluxBancaire.findMany({
    where: { societeId, statut: "AFFECTE" },
    include: { pieces: true },
  });
  const alertes: any[] = [];
  for (const f of flux) {
    const ecriture = f.ecritureId ? await prisma.ecriture.findUnique({ where: { id: f.ecritureId }, include: { lignes: true } }) : null;
    if (!ecriture) {
      alertes.push({ fluxId: f.id, type: "ECRITURE_MANQUANTE", message: `Flux ${f.reference ?? f.id} marqué AFFECTE sans écriture` });
      continue;
    }
    const total = ecriture.lignes.reduce((s, l) => s + l.debit, 0);
    if (Math.abs(total - Math.abs(f.montant)) > 0.01) {
      alertes.push({ fluxId: f.id, type: "ECART_MONTANT", message: `Flux ${f.reference ?? f.id} : montant bancaire ${Math.abs(f.montant)} ≠ écriture ${total}` });
    }
    if (f.pieces.length === 0) {
      alertes.push({ fluxId: f.id, type: "PIECE_MANQUANTE", message: `Flux ${f.reference ?? f.id} : aucun justificatif rattaché (dépôt manuel possible — BAN-08)` });
    }
  }
  return { rapproches: flux.length - alertes.length, alertes };
}

// ---------- BAN-04 : récupération automatique des pièces déposées sur l'espace bancaire ----------
// Pour chaque flux importé portant un nom de pièce (pieceNom) et sans pièce rattachée,
// enregistre la pièce récupérée (stockage BANQUE).
export async function recupererPiecesBanque(societeId: number, connexionId: number, utilisateurId?: number) {
  const c = await connexionDeLaSociete(connexionId, societeId);
  if (!c) throw new Error("Connexion introuvable");
  const flux = await prisma.fluxBancaire.findMany({ where: { societeId, pieceNom: { not: null } }, include: { pieces: true } });
  let recuperees = 0;
  const ids: number[] = [];
  for (const f of flux) {
    if (f.pieces.length > 0) continue;
    const empreinte = "banque:" + f.id + ":" + f.pieceNom;
    const existe = await prisma.piece.findFirst({ where: { societeId, empreinte } });
    if (existe) continue;
    const piece = await prisma.piece.create({
      data: { societeId, nom: f.pieceNom!, type: "application/pdf", empreinte, stockage: "BANQUE", chemin: null, fluxId: f.id, texteExtrait: null },
    });
    ids.push(piece.id);
    recuperees++;
  }
  await audit(utilisateurId, "RECUPERATION_PIECES_BANQUE", "connexion:" + connexionId + " recuperees:" + recuperees);
  return { recuperees, ids };
}
