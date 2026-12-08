import { PrismaClient } from "@prisma/client";
import { balance, creerEcriture, validerEcriture, audit, LigneInput } from "./compta.service";

const prisma = new PrismaClient();

const parseDate = (d: string) => {
  const [j, m, a] = d.split("/").map(Number);
  return (a || 0) * 10000 + (m || 0) * 100 + (j || 0);
};

// ---------- États financiers (HIS-01) ----------

interface PosteCR { code: string; libelle: string; montant: number }

/** Compte de résultat par nature (liasse 2052 simplifiée) depuis la balance validée. */
export async function compteDeResultat(exerciceId: number, annee?: number): Promise<{ lignes: PosteCR[]; totalProduits: number; totalCharges: number; resultat: number }> {
  const b = await balance(exerciceId, annee);
  const groupes = new Map<string, PosteCR>();
  let totalProduits = 0;
  let totalCharges = 0;
  for (const c of b) {
    const classe = Number(c.code[0]);
    if (classe === 7) {
      const montant = c.credit - c.debit;
      totalProduits += montant;
      const g = c.code.slice(0, 2);
      const cur = groupes.get(g) ?? { code: g, libelle: c.libelle, montant: 0 };
      cur.montant += montant;
      groupes.set(g, cur);
    } else if (classe === 6) {
      const montant = c.debit - c.credit;
      totalCharges += montant;
      const g = c.code.slice(0, 2);
      const cur = groupes.get(g) ?? { code: g, libelle: c.libelle, montant: 0 };
      cur.montant += montant;
      groupes.set(g, cur);
    }
  }
  const lignes = [...groupes.values()].sort((a, b) => a.code.localeCompare(b.code));
  return { lignes, totalProduits, totalCharges, resultat: totalProduits - totalCharges };
}

/** Bilan simplifié : actif (classes 2,3,4D,5D) / passif (classe 1, 4C, résultat si non clôturé). */
export async function bilan(exerciceId: number, annee?: number) {
  const b = await balance(exerciceId, annee);
  const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } });
  let actif = 0;
  let passif = 0;
  const postesActif: PosteCR[] = [];
  const postesPassif: PosteCR[] = [];
  for (const c of b) {
    const classe = Number(c.code[0]);
    const solde = c.debit - c.credit;
    if ([2, 3, 5].includes(classe) || (classe === 4 && solde > 0)) {
      actif += solde;
      postesActif.push({ code: c.code, libelle: c.libelle, montant: solde });
    } else if (classe === 1 || (classe === 4 && solde < 0)) {
      passif += -solde;
      postesPassif.push({ code: c.code, libelle: c.libelle, montant: -solde });
    }
  }
  // exercice non clôturé : le résultat de l'exercice figure au passif (compte 120)
  if (!ex.verrouille) {
    const cr = await compteDeResultat(exerciceId, annee);
    if (cr.resultat !== 0) {
      passif += cr.resultat;
      postesPassif.push({ code: "120", libelle: "Résultat de l'exercice", montant: cr.resultat });
    }
  }
  return { actif: { total: actif, postes: postesActif }, passif: { total: passif, postes: postesPassif } };
}

/** Soldes intermédiaires de gestion (SIG, liasse 2052 simplifiée). */
export async function sig(exerciceId: number, annee?: number) {
  const b = await balance(exerciceId, annee);
  const solde = (prefix: string) =>
    b.filter((c) => c.code.startsWith(prefix)).reduce((s, c) => s + (c.debit - c.credit), 0);
  const credit = (prefix: string) =>
    b.filter((c) => c.code.startsWith(prefix)).reduce((s, c) => s + (c.credit - c.debit), 0);
  const ca = credit("70");
  const achats = solde("60");
  const margeCommerciale = ca - achats;
  const chargesExternes = solde("61") + solde("62");
  const impotsTaxes = solde("63");
  const salaires = solde("64");
  const autresCharges = solde("65");
  const dotations = solde("68");
  const subventions = credit("74");
  const autresProduits = credit("75");
  const ebe = margeCommerciale - chargesExternes - impotsTaxes - salaires - autresCharges + subventions + autresProduits;
  const resultatExploitation = ebe - dotations;
  const resultatFinancier = credit("76") - solde("66");
  const resultatExceptionnel = credit("77") - solde("78");
  const impot = solde("695") + credit("697");
  const resultatNet = resultatExploitation + resultatFinancier + resultatExceptionnel - impot;
  return [
    { code: "CA", libelle: "Chiffre d'affaires net", montant: ca },
    { code: "ACHATS", libelle: "Achats consommés", montant: achats },
    { code: "MARGE", libelle: "Marge commerciale", montant: margeCommerciale },
    { code: "EBE", libelle: "Excédent brut d'exploitation", montant: ebe },
    { code: "REX", libelle: "Résultat d'exploitation", montant: resultatExploitation },
    { code: "RFI", libelle: "Résultat financier", montant: resultatFinancier },
    { code: "REXcep", libelle: "Résultat exceptionnel", montant: resultatExceptionnel },
    { code: "IS", libelle: "Impôt sur les sociétés", montant: impot },
    { code: "RN", libelle: "Résultat net", montant: resultatNet },
  ];
}

/**
 * HIS-02 : comparaison d'exercices. Par défaut : l'exercice en cours (N) puis les
 * exercices clôturés précédents (N-1, N-2…). Variations calculées entre N et chaque N-k.
 */
export async function comparaison(societeId: number, exerciceIds: number[] | undefined, annees?: number[]) {
  let ids = exerciceIds;
  if (!ids || ids.length === 0) {
    const exs = await prisma.exercice.findMany({ where: { societeId }, orderBy: { annee: "desc" } });
    ids = exs.map((e) => e.id);
  }
  const tous = await prisma.exercice.findMany({ where: { id: { in: ids }, societeId } });
  const valides = tous.filter((e) => exerciceIds || true).sort((a, b) => b.annee - a.annee);
  const etats = [];
  for (const ex of valides) {
    const cr = await compteDeResultat(ex.id);
    const s = await sig(ex.id);
    const bl = await bilan(ex.id);
    etats.push({
      exerciceId: ex.id,
      annee: ex.annee,
      cloture: ex.verrouille,
      resultat: cr.resultat,
      totalProduits: cr.totalProduits,
      totalCharges: cr.totalCharges,
      sig: s,
      bilan: { actif: bl.actif.total, passif: bl.passif.total },
      lignesCR: cr.lignes,
    });
  }
  // Années passées sans exercice formel (ex. 2022) : états filtrés par année de date d'écriture,
  // calculés sur l'exercice en cours comme support (plan comptable).
  if (annees?.length) {
    const exCours = await prisma.exercice.findFirst({ where: { societeId }, orderBy: { annee: "desc" } });
    const anneesExos = new Set(valides.map((e) => Number(e.annee)));
    for (const a of annees.filter((x) => Number.isFinite(x) && !anneesExos.has(x))) {
      if (!exCours) continue;
      const cr = await compteDeResultat(exCours.id, a);
      const s = await sig(exCours.id, a);
      const bl = await bilan(exCours.id, a);
      etats.push({
        exerciceId: null,
        annee: a,
        cloture: false,
        anneeEcritures: true, // repère front : année issue des écritures, pas d'un exercice formel
        resultat: cr.resultat,
        totalProduits: cr.totalProduits,
        totalCharges: cr.totalCharges,
        sig: s,
        bilan: { actif: bl.actif.total, passif: bl.passif.total },
        lignesCR: cr.lignes,
      });
    }
  }
  etats.sort((a, b) => b.annee - a.annee);
  // variations N vs N-k (N = premier de la liste triée par année desc)
  const n = etats[0];
  const variations = etats.slice(1).map((e) => ({
    annee: e.annee,
    resultat: { valeur: e.resultat - n.resultat, pct: n.resultat !== 0 ? ((e.resultat - n.resultat) / Math.abs(n.resultat)) * 100 : null },
    totalProduits: { valeur: e.totalProduits - n.totalProduits, pct: n.totalProduits !== 0 ? ((e.totalProduits - n.totalProduits) / Math.abs(n.totalProduits)) * 100 : null },
    totalCharges: { valeur: e.totalCharges - n.totalCharges, pct: n.totalCharges !== 0 ? ((e.totalCharges - n.totalCharges) / Math.abs(n.totalCharges)) * 100 : null },
  }));
  return { exerciceReference: n?.annee, etats, variations };
}

// ---------- Clôture (HIS-03/04/06) ----------

/**
 * Clôture guidée d'un exercice (HIS-06 + HIS-03 + HIS-04) :
 * 1. constatation de l'IS (D 695 / C 444, taux normal 25 %) si société à l'IS et bénéfice ;
 * 2. écriture de clôture : soldation des comptes de gestion (classes 6/7) contre 120 ;
 * 3. verrouillage de l'exercice (date de clôture renseignée) ;
 * 4. création de l'exercice N+1 avec report à nouveau automatique (contrepartie 119).
 */
export async function cloturerExercice(exerciceId: number, societeId: number, utilisateurId: number, dateCloture: string) {
  const ex = await prisma.exercice.findUnique({ where: { id: exerciceId }, include: { societe: true } });
  if (!ex || ex.societeId !== societeId) throw new Error("Exercice introuvable");
  if (ex.verrouille) throw new Error("Exercice déjà clôturé/verrouillé");

  const brouillards = await prisma.ecriture.count({ where: { exerciceId, statut: "BROUILLARD" } });
  const cr = await compteDeResultat(exerciceId);

  // 1. IS (société à l'IS, bénéfice) — écriture système (createdBy null) pour respecter SOC-06
  if (ex.societe.regimeFiscal === "IS" && cr.resultat > 0) {
    const impot = Math.round(cr.resultat * 0.25 * 100) / 100;
    const eIs = await creerEcriture(exerciceId, {
      journalCode: "OD",
      date: dateCloture,
      libelle: `Constatation de l'impôt sur les sociétés (taux normal 25 %) — clôture ${ex.annee}`,
      origine: "OD",
      lignes: [
        { compteCode: "695", libelle: "Impôt sur les bénéfices", debit: impot, credit: 0 },
        { compteCode: "444", libelle: "État — impôt sur les sociétés", debit: 0, credit: impot },
      ],
    });
    await validerEcriture(eIs.id, utilisateurId);
  }

  // 2. Soldation des comptes de gestion contre 120 (résultat de l'exercice)
  const b = await balance(exerciceId);
  const lignesCloture: LigneInput[] = [];
  for (const c of b) {
    const classe = Number(c.code[0]);
    if (classe !== 6 && classe !== 7) continue;
    const solde = c.debit - c.credit;
    if (Math.abs(solde) < 0.005) continue;
    lignesCloture.push(
      solde > 0
        ? { compteCode: c.code, libelle: `Soldation ${c.libelle}`, debit: 0, credit: solde }
        : { compteCode: c.code, libelle: `Soldation ${c.libelle}`, debit: -solde, credit: 0 }
    );
  }
  const resultatApresIS = (await compteDeResultat(exerciceId)).resultat;
  if (Math.abs(resultatApresIS) >= 0.005) {
    lignesCloture.push(
      resultatApresIS > 0
        ? { compteCode: "120", libelle: "Résultat de l'exercice (bénéfice)", debit: 0, credit: resultatApresIS }
        : { compteCode: "120", libelle: "Résultat de l'exercice (perte)", debit: -resultatApresIS, credit: 0 }
    );
  }
  if (lignesCloture.length > 0) {
    const eClo = await creerEcriture(exerciceId, {
      journalCode: "OD",
      date: dateCloture,
      libelle: `Clôture de l'exercice ${ex.annee} — soldation des comptes de gestion`,
      origine: "OD",
      lignes: lignesCloture,
    });
    await validerEcriture(eClo.id, utilisateurId);
  }

  // 3. Verrouillage
  await prisma.exercice.update({ where: { id: exerciceId }, data: { verrouille: true, dateCloture } });
  await audit(utilisateurId, "CLOTURE_EXERCICE", `exercice:${exerciceId} annee:${ex.annee}`);

  // 4. Exercice N+1 + report à nouveau (HIS-03)
  let exerciceSuivant = null;
  const anneeSuivante = ex.annee + 1;
  const existe = await prisma.exercice.findUnique({ where: { societeId_annee: { societeId, annee: anneeSuivante } } });
  if (!existe) {
    exerciceSuivant = await prisma.exercice.create({
      data: {
        societeId,
        annee: anneeSuivante,
        dateOuverture: `01/01/${anneeSuivante}`,
        planVersion: ex.planVersion,
      },
    });
    // copie du plan de comptes
    const comptes = await prisma.compte.findMany({ where: { exerciceId } });
    await prisma.compte.createMany({
      data: comptes.map((c) => ({ exerciceId: exerciceSuivant!.id, code: c.code, libelle: c.libelle, classe: c.classe, sensUsuel: c.sensUsuel })),
    });
    // reports à nouveau : soldes des comptes de bilan (classes 1-5) contre 119
    const bApres = await balance(exerciceId);
    const lignesRAN: LigneInput[] = [];
    for (const c of bApres) {
      const classe = Number(c.code[0]);
      if (classe < 1 || classe > 5) continue;
      const solde = c.debit - c.credit;
      if (Math.abs(solde) < 0.005) continue;
      lignesRAN.push(
        solde > 0
          ? { compteCode: c.code, libelle: `Report à nouveau ${c.libelle}`, debit: solde, credit: 0 }
          : { compteCode: c.code, libelle: `Report à nouveau ${c.libelle}`, debit: 0, credit: -solde }
      );
    }
    if (lignesRAN.length > 0) {
      const totalD = lignesRAN.reduce((s, l) => s + l.debit, 0);
      const totalC = lignesRAN.reduce((s, l) => s + l.credit, 0);
      lignesRAN.push({
        compteCode: "119",
        libelle: "Report à nouveau",
        debit: Math.max(0, totalC - totalD),
        credit: Math.max(0, totalD - totalC),
      });
      const eRAN = await creerEcriture(exerciceSuivant.id, {
        journalCode: "OD",
        date: `01/01/${anneeSuivante}`,
        libelle: `Report à nouveau ${ex.annee} → ${anneeSuivante} (automatique à la clôture)`,
        origine: "OD",
        lignes: lignesRAN,
      });
      await validerEcriture(eRAN.id, utilisateurId);
    }
    await audit(utilisateurId, "REPORT_A_NOUVEAU", `exercice:${exerciceSuivant.id} depuis:${exerciceId}`);
  }

  return {
    exercice: { id: exerciceId, annee: ex.annee, verrouille: true, dateCloture },
    resultat: resultatApresIS,
    brouillardsRestants: brouillards,
    exerciceSuivant: exerciceSuivant ? { id: exerciceSuivant.id, annee: anneeSuivante } : null,
  };
}

/** HIS-04 : dérogation tracée au verrouillage (qui, quand, pourquoi → piste d'audit). */
export async function deverrouillerExercice(exerciceId: number, societeId: number, utilisateurId: number, motif: string) {
  const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  if (!ex || ex.societeId !== societeId) throw new Error("Exercice introuvable");
  if (!ex.verrouille) throw new Error("Exercice non verrouillé");
  if (!motif || motif.trim().length < 3) throw new Error("Motif de dérogation requis (qui, quand, pourquoi)");
  await prisma.exercice.update({ where: { id: exerciceId }, data: { verrouille: false } });
  await audit(utilisateurId, "DEVERROUILLAGE_EXERCICE", `exercice:${exerciceId} motif:${motif.trim()}`);
  return { id: exerciceId, verrouille: false };
}
