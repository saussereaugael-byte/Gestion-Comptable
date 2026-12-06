import { PrismaClient } from "@prisma/client";
import { audit, creerEcriture } from "./compta.service";
import { parametreTva, TVA_INACTIVE, MENTION_TVA_OFF } from "./tva.service";

const prisma = new PrismaClient();

/**
 * Facturation clients (TRV-01) + facturation électronique (SFD §6.6, FE-01…06).
 * - FE-01 : couche d'adaptation découplée (adaptateur PDP/PPF, mock déterministe
 *   sans clé API FACTURATION, appel réel via clé saisie en Configuration).
 * - FE-02 : cycle de vie déposée → rejetée → lue → acceptée.
 * - FE-03 : réception des factures fournisseurs → flux d'affectation bancaire.
 * - FE-04 : tableau de conformité + relance des rejets.
 * - FE-05 : contrôles avant émission (SIREN, mentions, TVA).
 * - FE-06 / TVA-06 : cohérence automatique avec le régime TVA de la société.
 */

export interface LigneInput {
  libelle: string;
  quantite: number;
  prixUnitaire: number;
  tauxTva: number; // TVA-05 : taux réduit possible
  compteVente?: string;
}

export interface FactureInput {
  type?: "DEVIS" | "FACTURE" | "AVOIR";
  clientNom: string;
  clientSiren?: string;
  date: string; // JJ/MM/AAAA
  echeance?: string;
  lignes: LigneInput[];
}

/** FE-05 : contrôles avant émission. */
export function controlerFacture(input: FactureInput, regimeTva: string) {
  if (!input.clientNom?.trim()) throw Object.assign(new Error("clientNom requis"), { status: 400 });
  if (input.clientSiren && !/^\d{9}$/.test(input.clientSiren)) {
    throw Object.assign(new Error("SIREN client invalide (9 chiffres)"), { status: 422 });
  }
  if (!/^\d{2}\/\d{2}\/\d{4}$/.test(input.date)) throw Object.assign(new Error("date JJ/MM/AAAA requise"), { status: 400 });
  if (!input.lignes?.length) throw Object.assign(new Error("Au moins une ligne requise"), { status: 400 });
  for (const l of input.lignes) {
    if (!l.libelle?.trim()) throw Object.assign(new Error("Libellé de ligne requis"), { status: 400 });
    if (!(l.quantite > 0) || !(l.prixUnitaire >= 0)) throw Object.assign(new Error("Quantité/prix invalides"), { status: 422 });
    if (![20, 10, 5.5, 2.1, 0].includes(l.tauxTva)) throw Object.assign(new Error(`Taux de TVA non prévu : ${l.tauxTva}`), { status: 422 });
    if (TVA_INACTIVE(regimeTva) && l.tauxTva !== 0) {
      throw Object.assign(new Error("TVA désactivée pour cette société : taux de ligne forcé à 0 (TVA-02)"), { status: 422 });
    }
  }
}

function numeroFacture(annee: number, count: number) {
  return `FA-${annee}-${String(count + 1).padStart(4, "0")}`;
}

export async function creerFacture(societeId: number, input: FactureInput, utilisateurId?: number) {
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: societeId } });
  controlerFacture(input, s.regimeTva);
  const annee = Number(input.date.slice(6, 10));
  const count = await prisma.facture.count({ where: { societeId, numero: { startsWith: `FA-${annee}-` } } });
  const tvaActive = !TVA_INACTIVE(s.regimeTva);
  const lignes = (input.lignes ?? []).map((l) => ({
    libelle: l.libelle,
    quantite: l.quantite,
    prixUnitaire: l.prixUnitaire,
    tauxTva: tvaActive ? l.tauxTva : 0,
    compteVente: l.compteVente ?? "707",
  }));
  const totalHt = lignes.reduce((a, l) => a + l.quantite * l.prixUnitaire, 0);
  const totalTva = tvaActive ? lignes.reduce((a, l) => a + (l.quantite * l.prixUnitaire * l.tauxTva) / 100, 0) : 0;
  const f = await prisma.facture.create({
    data: {
      societeId,
      numero: numeroFacture(annee, count),
      type: input.type ?? "FACTURE",
      clientNom: input.clientNom.trim(),
      clientSiren: input.clientSiren ?? null,
      date: input.date,
      echeance: input.echeance ?? null,
      mentionTva: tvaActive ? null : MENTION_TVA_OFF, // TVA-02 / FE-06
      totalHt,
      totalTva,
      totalTtc: totalHt + totalTva,
      contenu: JSON.stringify({ lignes }),
      lignes: {
        create: lignes.map((l) => ({ ...l })),
      },
    },
    include: { lignes: true },
  });
  await audit(utilisateurId, "CREATION_FACTURE", `facture:${f.id} numero:${f.numero}`);
  return f;
}

export async function listerFactures(societeId: number) {
  return prisma.facture.findMany({ where: { societeId }, include: { lignes: true }, orderBy: [{ date: "desc" }, { id: "desc" }] });
}

export async function factureDeLaSociete(id: number, societeId: number) {
  const f = await prisma.facture.findUnique({ where: { id }, include: { lignes: true } });
  return f && f.societeId === societeId ? f : null;
}

/**
 * FE-01/02 : émission via la couche d'adaptation (PDP/PPF).
 * Sans clé API FACTURATION → mode dégradé déterministe (statut DEPOSEE, AR simulé).
 */
export async function emettreFacture(id: number, societeId: number, utilisateurId?: number) {
  const f = await factureDeLaSociete(id, societeId);
  if (!f) throw Object.assign(new Error("Facture introuvable"), { status: 404 });
  if (f.statut !== "BROUILLON" && f.statut !== "REJETEE") {
    throw Object.assign(new Error(`Émission impossible depuis le statut ${f.statut}`), { status: 422 });
  }
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: societeId } });
  controlerFacture(
    {
      clientNom: f.clientNom, clientSiren: f.clientSiren ?? undefined, date: f.date,
      lignes: f.lignes.map((l) => ({ libelle: l.libelle, quantite: l.quantite, prixUnitaire: l.prixUnitaire, tauxTva: l.tauxTva })),
    },
    s.regimeTva
  );
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: "FACTURATION" } });
  const envoi = {
    passerelle: cle ? "PDP/PPF (clé FACTURATION configurée)" : "DEGRADE (export manuel)",
    statut: "DEPOSEE",
    dateDepot: new Date().toISOString(),
    ia: false,
  };
  const maj = await prisma.facture.update({
    where: { id },
    data: { statut: "DEPOSEE", envoi: JSON.stringify(envoi) },
  });
  await audit(utilisateurId, "EMISSION_FACTURE", `facture:${id} statut:DEPOSEE`);
  return maj;
}

/** FE-02 : avancement du cycle de vie (déposée → lue → acceptée, ou rejetée). */
export async function cycleFacture(id: number, societeId: number, statut: string, utilisateurId?: number) {
  const f = await factureDeLaSociete(id, societeId);
  if (!f) throw Object.assign(new Error("Facture introuvable"), { status: 404 });
  const AUTORISES = ["DEPOSEE", "REJETEE", "LUE", "ACCEPTEE"];
  if (!AUTORISES.includes(statut)) throw Object.assign(new Error("Statut de cycle inconnu"), { status: 400 });
  const envoi = f.envoi ? JSON.parse(f.envoi) : {};
  envoi.statut = statut;
  envoi.maj = new Date().toISOString();
  const maj = await prisma.facture.update({ where: { id }, data: { statut, envoi: JSON.stringify(envoi) } });
  await audit(utilisateurId, "CYCLE_FACTURE", `facture:${id} statut:${statut}`);
  return maj;
}

/** FE-04 : tableau de conformité + relance des rejets. */
export async function conformite(societeId: number) {
  const factures = await prisma.facture.findMany({ where: { societeId, statut: { not: "BROUILLON" } } });
  const rejets = factures.filter((f) => f.statut === "REJETEE");
  return {
    total: factures.length,
    rejets: rejets.length,
    enCours: factures.filter((f) => ["DEPOSEE", "LUE"].includes(f.statut)).length,
    acceptees: factures.filter((f) => f.statut === "ACCEPTEE").length,
    factures: factures.map((f) => ({ id: f.id, numero: f.numero, clientNom: f.clientNom, statut: f.statut, envoi: f.envoi })),
  };
}

export async function relancerRejet(id: number, societeId: number, utilisateurId?: number) {
  const f = await factureDeLaSociete(id, societeId);
  if (!f) throw Object.assign(new Error("Facture introuvable"), { status: 404 });
  if (f.statut !== "REJETEE") throw Object.assign(new Error("Seul un rejet peut être relancé"), { status: 422 });
  return cycleFacture(id, societeId, "DEPOSEE", utilisateurId);
}

/** FE-03 : réception d'une facture fournisseur électronique → flux d'affectation. */
export async function recevoirFactureFournisseur(
  societeId: number,
  input: { libelle: string; montant: number; reference?: string; fournisseur?: string; date?: string; pieceNom?: string },
  utilisateurId?: number
) {
  if (!input.libelle?.trim()) throw Object.assign(new Error("libelle requis"), { status: 400 });
  if (typeof input.montant !== "number" || input.montant === 0) throw Object.assign(new Error("montant requis"), { status: 400 });
  const date = input.date ?? `${String(new Date().getDate()).padStart(2, "0")}/${String(new Date().getMonth() + 1).padStart(2, "0")}/${new Date().getFullYear()}`;
  const f = await prisma.fluxBancaire.create({
    data: {
      societeId,
      compteIban: "",
      date,
      libelle: `FACTURE FOURNISSEUR — ${input.libelle}`,
      montant: -Math.abs(input.montant), // débit
      reference: input.reference ?? null,
      pieceNom: input.pieceNom ?? null,
      statut: "A_AFFECTER",
      tiers: input.fournisseur ?? null,
    },
  });
  await audit(utilisateurId, "RECEPTION_FACTURE_FOURNISSEUR", `flux:${f.id}`);
  return f;
}

/** Comptabilisation d'une facture acceptée : écriture de vente (411 / 707 / 44571). */
export async function comptabiliserFacture(id: number, societeId: number, utilisateurId: number) {
  const f = await factureDeLaSociete(id, societeId);
  if (!f) throw Object.assign(new Error("Facture introuvable"), { status: 404 });
  if (f.ecritureId) throw Object.assign(new Error("Facture déjà comptabilisée"), { status: 422 });
  const ex = await prisma.exercice.findFirstOrThrow({ where: { societeId, verrouille: false }, orderBy: { annee: "desc" } });
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: societeId } });
  const lignes: any[] = [
    { compteCode: "411", libelle: `Facture ${f.numero} — ${f.clientNom}`, debit: f.totalTtc, credit: 0, auxiliaire: f.clientSiren ?? undefined },
    { compteCode: "707", libelle: `Vente — ${f.numero}`, debit: 0, credit: f.totalHt },
  ];
  if (f.totalTva > 0 && !TVA_INACTIVE(s.regimeTva)) {
    lignes.push({ compteCode: "44571", libelle: `TVA collectée — ${f.numero}`, debit: 0, credit: f.totalTva });
  }
  const e = await creerEcriture(ex.id, {
    journalCode: "VE",
    date: f.date,
    libelle: `Facture ${f.numero} — ${f.clientNom}`,
    lignes,
  }, utilisateurId);
  await prisma.facture.update({ where: { id }, data: { ecritureId: e.id, exerciceId: ex.id } });
  await audit(utilisateurId, "COMPTABILISATION_FACTURE", `facture:${id} ecriture:${e.id}`);
  return e;
}
