import { createHash } from "crypto";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

export interface LigneInput {
  compteCode: string;
  auxiliaire?: string;
  libelle: string;
  debit: number;
  credit: number;
  analytique?: string;
}

export interface EcritureInput {
  journalCode: string;
  date: string; // JJ/MM/AAAA
  libelle: string;
  origine?: string;
  lignes: LigneInput[];
}

function empreinte(data: string): string {
  return createHash("sha256").update(data).digest("hex");
}

export async function audit(utilisateurId: number | undefined, action: string, entite: string): Promise<void> {
  const dernier = await prisma.auditLog.findFirst({ orderBy: { id: "desc" } });
  const prev = dernier?.empreintePrecedente ?? "GENESIS";
  const h = empreinte(`${prev}|${utilisateurId ?? "?"}|${action}|${entite}|${new Date().toISOString()}`);
  await prisma.auditLog.create({
    data: { utilisateurId, action, entite, empreintePrecedente: h },
  });
}

export async function numeroEcriture(exerciceId: number, journalCode: string): Promise<string> {
  // ECART-NUM corrigé : séquence par journal (et non par exercice global).
  // Basée sur le MAX des numéros existants (robuste aux suppressions de jeux de test).
  const existantes = await prisma.ecriture.findMany({
    where: { exerciceId, numero: { startsWith: `${journalCode}-` } },
    select: { numero: true },
  });
  let max = 0;
  for (const e of existantes) {
    const m = /([0-9]+)$/.exec(e.numero);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return `${journalCode}-${String(max + 1).padStart(5, "0")}`;
}

/** Valide les lignes (équilibre + sens) et résout les comptes du plan de l'exercice. */
async function validerEtResoudreLignes(exerciceId: number, lignes: LigneInput[]) {
  const totalDebit = lignes.reduce((s, l) => s + l.debit, 0);
  const totalCredit = lignes.reduce((s, l) => s + l.credit, 0);
  if (Math.abs(totalDebit - totalCredit) > 0.005) {
    throw new Error(`Écriture déséquilibrée : débit ${totalDebit} ≠ crédit ${totalCredit}`);
  }
  for (const l of lignes) {
    if (l.debit < 0 || l.credit < 0 || (l.debit > 0 && l.credit > 0)) {
      throw new Error("Ligne invalide : un seul sens (débit ou crédit) positif");
    }
  }
  return Promise.all(
    lignes.map(async (l) => {
      const compte = await prisma.compte.findUnique({
        where: { exerciceId_code: { exerciceId, code: l.compteCode } },
      });
      if (!compte) throw new Error(`Compte ${l.compteCode} inconnu dans le plan de l'exercice`);
      return {
        compteId: compte.id,
        auxiliaire: l.auxiliaire ?? null,
        libelle: l.libelle,
        debit: l.debit,
        credit: l.credit,
        analytique: l.analytique ?? null,
      };
    })
  );
}

export async function creerEcriture(exerciceId: number, input: EcritureInput, utilisateurId?: number) {
  const exercice = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  if (!exercice) throw new Error("Exercice introuvable");
  if (exercice.verrouille) throw new Error("Exercice verrouillé");

  const lignesData = await validerEtResoudreLignes(exerciceId, input.lignes);

  // Chantier 2 (docs/revue-chantiers.md) : résoudre le journal DANS la société de l'exercice
  // via la clé composite societeId_code — jamais le journal d'une autre société, même à code
  // identique. findUnique sur la clé composite renvoie null si le journal est absent de CETTE
  // société, sans révéler l'existence d'un journal homonyme ailleurs (erreur explicite neutre).
  // Pattern aligné sur la résolution des comptes (validerEtResoudreLignes, clé exerciceId_code).
  const journal = await prisma.journal.findUnique({
    where: { societeId_code: { societeId: exercice.societeId, code: input.journalCode } },
  });
  if (!journal) throw new Error("Journal introuvable");

  const numero = await numeroEcriture(exerciceId, input.journalCode);
  const ecriture = await prisma.ecriture.create({
    data: {
      exerciceId,
      journalId: journal.id,
      numero,
      date: input.date,
      libelle: input.libelle,
      origine: input.origine ?? "MANUELLE",
      statut: "BROUILLARD",
      createdBy: utilisateurId ?? null,
      lignes: { create: lignesData },
    },
    include: { lignes: { include: { compte: true } }, journal: true },
  });
  await audit(utilisateurId, "CREATION_ECRITURE", `ecriture:${ecriture.id}`);
  return ecriture;
}

/**
 * Corrige une écriture EN BROUILLARD (date, libellé, lignes) — exercice non verrouillé.
 * Une écriture VALIDEE n'est jamais modifiée : on la dévalide d'abord (dévaliderEcriture),
 * ou on passe par une OD inverse (annulerEcriture). La modification est tracée dans l'audit.
 */
export async function modifierEcriture(id: number, input: EcritureInput, utilisateurId?: number) {
  const e = await prisma.ecriture.findUnique({ where: { id }, include: { exercice: true } });
  if (!e) throw new Error("Écriture introuvable");
  if (e.statut !== "BROUILLARD") throw new Error("Seul un brouillard est modifiable (dévalidez d'abord ou annulez par OD inverse)");
  if (e.exercice.verrouille) throw new Error("Exercice verrouillé");

  const lignesData = await validerEtResoudreLignes(e.exerciceId, input.lignes);

  await prisma.ligneEcriture.deleteMany({ where: { ecritureId: id } });
  const maj = await prisma.ecriture.update({
    where: { id },
    data: {
      date: input.date,
      libelle: input.libelle,
      lignes: { create: lignesData },
    },
    include: { lignes: { include: { compte: true } }, journal: true },
  });
  await audit(utilisateurId, "MODIFICATION_ECRITURE", `ecriture:${id}`);
  return maj;
}

/**
 * Dévalide une écriture VALIDEE (retour en BROUILLARD) pour correction — exercice non verrouillé.
 * L'empreinte de validation reste tracée dans la piste d'audit (DEVALIDATION_ECRITURE).
 */
export async function devaliderEcriture(id: number, utilisateurId?: number) {
  const e = await prisma.ecriture.findUnique({ where: { id }, include: { exercice: true } });
  if (!e) throw new Error("Écriture introuvable");
  if (e.statut !== "VALIDEE") throw new Error("Seule une écriture validée peut être dévalidée");
  if (e.exercice.verrouille) throw new Error("Exercice verrouillé");
  const maj = await prisma.ecriture.update({
    where: { id },
    data: { statut: "BROUILLARD", empreinte: null },
    include: { lignes: { include: { compte: true } }, journal: true },
  });
  await audit(utilisateurId, "DEVALIDATION_ECRITURE", `ecriture:${id}`);
  return maj;
}

export async function validerEcriture(id: number, utilisateurId?: number) {
  const e = await prisma.ecriture.findUnique({ where: { id }, include: { lignes: true } });
  if (!e) throw new Error("Écriture introuvable");
  if (e.statut === "VALIDEE") throw new Error("Écriture déjà validée");
  if (e.statut === "ANNULEE") throw new Error("Écriture annulée");
  // SOC-06 assoupli (décision produit) : un utilisateur ayant le droit de validation
  // PEUT valider sa propre écriture — la piste d'audit trace qui a validé quoi.
  const totalDebit = e.lignes.reduce((s, l) => s + l.debit, 0);
  const totalCredit = e.lignes.reduce((s, l) => s + l.credit, 0);
  if (Math.abs(totalDebit - totalCredit) > 0.005) throw new Error("Écriture déséquilibrée : validation refusée");

  // empreinte chaînée sur l'écriture validée
  const dernier = await prisma.auditLog.findFirst({ orderBy: { id: "desc" } });
  const prev = dernier?.empreintePrecedente ?? "GENESIS";
  const h = empreinte(`${prev}|validation|ecriture:${id}|${JSON.stringify(e.lignes.map((l) => [l.compteId, l.debit, l.credit]))}`);

  const updated = await prisma.ecriture.update({
    where: { id },
    data: { statut: "VALIDEE", empreinte: h },
    include: { lignes: { include: { compte: true } }, journal: true },
  });
  await audit(utilisateurId, "VALIDATION_ECRITURE", `ecriture:${id}`);
  return updated;
}

export async function annulerEcriture(id: number, utilisateurId?: number) {
  const e = await prisma.ecriture.findUnique({ where: { id }, include: { lignes: { include: { compte: true } } } });
  if (!e) throw new Error("Écriture introuvable");
  if (e.statut !== "VALIDEE") throw new Error("Seule une écriture validée s'annule (par OD inverse)");
  // OD-04 : OD inverse traçable (journal OD, lignes inversées, référence au numéro d'origine)
  await creerEcriture(
    e.exerciceId,
    {
      journalCode: "OD",
      date: e.date,
      libelle: `Annulation OD inverse de ${e.numero}`,
      origine: "OD",
      lignes: e.lignes.map((l) => ({
        compteCode: l.compte.code,
        auxiliaire: l.auxiliaire ?? undefined,
        libelle: l.libelle,
        debit: l.credit,
        credit: l.debit,
        analytique: l.analytique ?? undefined,
      })),
    },
    utilisateurId
  );
  const updated = await prisma.ecriture.update({ where: { id }, data: { statut: "ANNULEE" } });
  await audit(utilisateurId, "ANNULATION_ECRITURE", `ecriture:${id}`);
  return updated;
}

/** Préfixe du libellé de l'écriture de soldation créée à la clôture (HIS-06) :
 *  exclue des états de gestion (CR comparatif N/N-1) pour restituer l'activité de l'exercice. */
export const PREFIXE_LIBELLE_SOLDATION_CLOTURE = "Clôture de l'exercice";
/** Préfixe du libellé de l'écriture de soldation d'une ANNÉE (clôture manuelle HIS-10). */
export const PREFIXE_LIBELLE_SOLDATION_ANNEE = "Clôture de l'année";
/** Marqueur du libellé du report à nouveau de clôture manuelle d'année (HIS-10, v1.21) : ce RAN
 *  sert de solde d'ouverture en vue filtrée N+1 mais est EXCLU du cumulé de l'exercice support. */
export const MARQUEUR_RAN_CLOTURE_ANNEE = "clôture manuelle de l'année";

export async function balance(exerciceId: number, annee?: number, horsCloture = false) {
  // Filtre d'année explicite (annee=2022…) : s'applique à TOUTES les classes — vue « écritures de l'année ».
  // Vue par défaut (sans annee) : les comptes patrimoniaux (classes 1 à 5 : actif/passif) sont CUMULÉS
  // sur toutes les années de l'exercice (un emprunt ou un actif acheté en 2022 reste au bilan de 2026) ;
  // seuls les comptes de gestion (classes 6 et 7) restent limités à l'année de l'exercice, comme avant.
  const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  const anneeExercice = ex?.annee;
  const lignes = await prisma.ligneEcriture.findMany({
    where: {
      ecriture: {
        exerciceId,
        statut: "VALIDEE",
        ...(annee ? { date: { endsWith: `/${annee}` } } : {}),
        // horsCloture : exclut les écritures de soldation (clôture d'exercice OU clôture manuelle
        // d'année HIS-10 — comptes 6/7 soldés contre 120), afin de restituer le compte de résultat
        // de l'exercice/année clôturé(e) tel qu'avant soldation. Le bilan, lui, les conserve (120 au passif).
        ...(horsCloture
          ? { NOT: [{ libelle: { startsWith: PREFIXE_LIBELLE_SOLDATION_CLOTURE } }, { libelle: { startsWith: PREFIXE_LIBELLE_SOLDATION_ANNEE } }] }
          : {}),
      },
      // sans filtre d'année explicite : classes 1-5 sans limite de date, classes 6/7 année de l'exercice
      // (v1.21 : le RAN de clôture manuelle d'année est exclu du cumulé — il ne sert que de solde
      // d'ouverture en vue filtrée N+1 ; sinon il doublerait actif/passif de l'exercice support)
      ...(annee
        ? {}
        : {
            OR: [
              ...["1", "2", "3", "4", "5"].map((c) => ({
                AND: [
                  { compte: { code: { startsWith: c } } },
                  { ecriture: { NOT: { libelle: { contains: MARQUEUR_RAN_CLOTURE_ANNEE } } } },
                ],
              })),
              ...(anneeExercice ? [{ ecriture: { date: { endsWith: `/${anneeExercice}` } } }] : []),
            ],
          }),
    },
    include: { compte: true },
  });
  const parCompte = new Map<string, { compte: any; debit: number; credit: number }>();
  for (const l of lignes) {
    const key = l.compte.code;
    const cur = parCompte.get(key) ?? { compte: l.compte, debit: 0, credit: 0 };
    cur.debit += l.debit;
    cur.credit += l.credit;
    parCompte.set(key, cur);
  }
  return [...parCompte.values()]
    .map((x) => ({
      code: x.compte.code,
      libelle: x.compte.libelle,
      debit: x.debit,
      credit: x.credit,
      solde: x.debit - x.credit,
    }))
    .sort((a, b) => a.code.localeCompare(b.code));
}

// ---------- AFF-04 : lettrage bancaire ----------

/** Lettre deux lignes d'écritures (même société) : code de lettrage + date, tracé en audit. */
export async function lettrerLignes(
  societeId: number,
  ecritureA: number,
  ligneA: number | undefined,
  ecritureB: number,
  ligneB: number | undefined,
  utilisateurId?: number
) {
  const eA = await prisma.ecriture.findUnique({ where: { id: ecritureA }, include: { exercice: true, lignes: true } });
  const eB = await prisma.ecriture.findUnique({ where: { id: ecritureB }, include: { exercice: true, lignes: true } });
  if (!eA || !eB || eA.exercice.societeId !== societeId || eB.exercice.societeId !== societeId) {
    throw new Error("Écritures introuvables pour cette société");
  }
  const lA = eA.lignes.find((l) => l.id === ligneA) ?? eA.lignes[0];
  const lB = eB.lignes.find((l) => l.id === ligneB) ?? eB.lignes[0];
  if (!lA || !lB) throw new Error("Lignes introuvables");
  // contrôle : montants opposés sur le même compte (lettrage bancaire)
  if (lA.compteId !== lB.compteId) throw new Error("Le lettrage porte sur le même compte (ex. 411 client)");
  const ok = (lA.debit > 0 && Math.abs(lA.debit - lB.credit) <= 0.005) || (lA.credit > 0 && Math.abs(lA.credit - lB.debit) <= 0.005);
  if (!ok) throw new Error("Montants non opposés : lettrage refusé");
  const count = await prisma.ligneEcriture.count({ where: { lettrage: { not: null }, ecriture: { exercice: { societeId } } } });
  const code = `L${String(count + 1).padStart(4, "0")}`;
  const today = `${String(new Date().getDate()).padStart(2, "0")}/${String(new Date().getMonth() + 1).padStart(2, "0")}/${new Date().getFullYear()}`;
  await prisma.ligneEcriture.update({ where: { id: lA.id }, data: { lettrage: code, dateLettrage: today } });
  await prisma.ligneEcriture.update({ where: { id: lB.id }, data: { lettrage: code, dateLettrage: today } });
  await audit(utilisateurId, "LETTRAGE", `code:${code} lignes:${lA.id},${lB.id}`);
  return { code, dateLettrage: today, lignes: [lA.id, lB.id] };
}

export async function listerLettrage(societeId: number, code?: string) {
  return prisma.ligneEcriture.findMany({
    where: {
      lettrage: code ? code : { not: null },
      ecriture: { exercice: { societeId }, statut: "VALIDEE" },
    },
    include: { ecriture: { include: { journal: true } }, compte: true },
    orderBy: [{ lettrage: "asc" }, { id: "asc" }],
  });
}

export async function grandLivre(exerciceId: number, compteCode?: string, annee?: number) {
  const lignes = await prisma.ligneEcriture.findMany({
    where: {
      ecriture: {
        exerciceId,
        statut: "VALIDEE",
        // filtre par année de la date d'écriture (JJ/MM/AAAA) — ex. consultation d'une année passée
        ...(annee && Number.isFinite(annee) ? { date: { endsWith: `/${annee}` } } : {}),
        // v1.21 : sans filtre d'année (vue cumulée), le RAN de clôture manuelle d'année est exclu :
        // il restitue les soldes au 31/12/N, déjà présents dans le cumul — sinon solde doublé au 01/01/N+1
        ...(annee ? {} : { NOT: { libelle: { contains: MARQUEUR_RAN_CLOTURE_ANNEE } } }),
      },
      ...(compteCode
        ? { compte: { code: compteCode } }
        : {}),
    },
    include: { compte: true, ecriture: { include: { journal: true } } },
    orderBy: [{ id: "asc" }],
  });
  // TRI-01 : tri chronologique réel (les dates JJ/MM/AAAA ne se trient pas comme du texte)
  const parseDate = (d: string) => {
    const [j, m, a] = d.split("/").map(Number);
    return (a || 0) * 10000 + (m || 0) * 100 + (j || 0);
  };
  lignes.sort((a, b) => parseDate(a.ecriture.date) - parseDate(b.ecriture.date) || a.ecriture.numero.localeCompare(b.ecriture.numero) || a.id - b.id);
  let solde = 0;
  return lignes.map((l) => {
    solde += l.debit - l.credit;
    return {
      date: l.ecriture.date,
      journal: l.ecriture.journal.code,
      numero: l.ecriture.numero,
      libelle: l.libelle,
      compte: l.compte.code,
      debit: l.debit,
      credit: l.credit,
      solde,
    };
  });
}
