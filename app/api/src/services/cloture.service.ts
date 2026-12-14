import { PrismaClient } from "@prisma/client";
import { balance, creerEcriture, validerEcriture, audit, LigneInput, PREFIXE_LIBELLE_SOLDATION_CLOTURE } from "./compta.service";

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
      libelle: `${PREFIXE_LIBELLE_SOLDATION_CLOTURE} ${ex.annee} — soldation des comptes de gestion`,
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

// ---------- CR comparatif N / N-1 pour l'export PDF (maquette 16) ----------

export interface LigneCR {
  niveau: 0 | 1 | 2 | 3 | 4; // 0=bloc (I, II…), 1=grand poste liasse, 2=sous-poste (groupe 2 chiffres), 3=compte (n° affiché), 4=total/résultat
  libelle: string;
  compte?: string;
  n: number;   // exercice N
  n1: number;  // exercice N-1
  resultat?: boolean; // niveau 4 : ligne de résultat (fond sombre)
}

interface BlocCR { id: string; libelle: string; prefixes: string[]; sens: "PRODUIT" | "CHARGE"; }

// Liasse 2052 simplifiée : grands blocs du compte de résultat
// Grands postes de la liasse 2052 pour les blocs I et II (maquette 16, niveau 1) ;
// les autres blocs (V à X) n'ont qu'un seul grand poste = le groupe 2 chiffres.
const GRANDS_POSTES: Record<string, { prefixes: string[]; libelle: string }[]> = {
  I: [
    { prefixes: ["70"], libelle: "Ventes de marchandises" },
    { prefixes: ["71", "72"], libelle: "Production vendue (biens et services)" },
    { prefixes: ["73", "74", "75", "78"], libelle: "Autres produits" },
  ],
  II: [
    // PCG : 60 = achats stockés (matières, marchandises, fournitures) ; 61 = services extérieurs (dont 616 assurances)
    // → le 61 relève avec le 62 des « autres achats et charges externes » (liasse 2052), pas des achats stockés.
    { prefixes: ["60"], libelle: "Achats (matières, marchandises, fournitures)" },
    { prefixes: ["61", "62"], libelle: "Autres achats et charges externes" },
    { prefixes: ["63"], libelle: "Impôts et taxes" },
    { prefixes: ["64"], libelle: "Charges de personnel" },
    { prefixes: ["65"], libelle: "Autres charges de gestion courante" },
    { prefixes: ["68"], libelle: "Dotations aux amortissements et provisions" },
  ],
};

const BLOCS_CR: BlocCR[] = [
  { id: "I", libelle: "Produits d'exploitation (I)", prefixes: ["70", "71", "72", "73", "74", "75", "78"], sens: "PRODUIT" },
  { id: "II", libelle: "Charges d'exploitation (II)", prefixes: ["60", "61", "62", "63", "64", "65", "68"], sens: "CHARGE" },
  { id: "V", libelle: "Produits financiers (V)", prefixes: ["76"], sens: "PRODUIT" },
  { id: "VI", libelle: "Charges financières (VI)", prefixes: ["66"], sens: "CHARGE" },
  { id: "VII", libelle: "Produits exceptionnels (VII)", prefixes: ["77"], sens: "PRODUIT" },
  { id: "VIII", libelle: "Charges exceptionnelles (VIII)", prefixes: ["67"], sens: "CHARGE" },
  { id: "IX", libelle: "Participation des salariés (IX)", prefixes: ["647"], sens: "CHARGE" },
  { id: "X", libelle: "Impôts sur les bénéfices (X)", prefixes: ["695", "697"], sens: "CHARGE" },
];

const LIBELLE_GROUPE: Record<string, string> = {
  "70": "Ventes de marchandises", "71": "Production vendue (biens)", "72": "Production vendue (services)",
  "73": "Production stockée", "74": "Subventions d'exploitation", "75": "Autres produits de gestion courante",
  "78": "Reprises sur provisions et transferts de charges",
  "60": "Achats stockés (matières, marchandises, fournitures)", "61": "Services extérieurs",
  "62": "Autres services extérieurs", "63": "Impôts et taxes", "64": "Charges de personnel",
  "65": "Autres charges de gestion courante", "68": "Dotations aux amortissements et provisions",
  "66": "Intérêts et charges assimilées", "67": "Charges exceptionnelles",
  "76": "Produits financiers", "77": "Produits exceptionnels", "681": "Participation des salariés",
  "695": "Impôts sur les bénéfices", "697": "Impôts différés",
};

/** Soldes par compte complet pour un exercice : produits = C-D (classe 7), charges = D-C (classe 6).
 *  L'écriture de soldation de clôture est exclue (horsCloture) : sur un exercice clôturé, les comptes
 *  6/7 sont soldés contre 120, et le CR comparatif N/N-1 doit restituer l'activité avant soldation.
 *  Si `annee` est fourni (filtre « Année » de la page États) : seules les écritures datées de cette année. */
async function soldesParCompte(exerciceId: number, annee?: number): Promise<Map<string, { libelle: string; montant: number }>> {
  const b = await balance(exerciceId, annee, true);
  const m = new Map<string, { libelle: string; montant: number }>();
  for (const c of b) {
    const classe = Number(c.code[0]);
    if (classe !== 6 && classe !== 7) continue;
    const montant = classe === 7 ? c.credit - c.debit : c.debit - c.credit;
    m.set(c.code, { libelle: c.libelle, montant });
  }
  return m;
}

/**
 * Lignes du compte de résultat comparatif N / N-1, structurées selon la maquette 16 :
 * 0 = bloc (I, II, V…), 1 = grand poste liasse (blocs I et II uniquement), 2 = sous-poste
 * (groupe 2 chiffres, libellé seul), 3 = compte (n° affiché, uniquement si le groupe est non nul
 * en N ou N-1), 4 = totaux et résultats (resultat=true → fond sombre).
 */
export async function crComparatif(exerciceId: number, anneeFiltre?: number): Promise<{ anneeN: number; anneeN1: number | null; lignes: LigneCR[] }> {
  const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } });
  // Sans filtre année : N = exercice, N-1 = exercice formel précédent.
  // Avec filtre année (page États, ex. 2022) : N = écritures de `anneeFiltre` sur l'exercice support,
  // N-1 = écritures de `anneeFiltre - 1` sur le même support.
  const anneeN = anneeFiltre ?? ex.annee;
  const exN1 = anneeFiltre ? null : await prisma.exercice.findFirst({ where: { societeId: ex.societeId, annee: ex.annee - 1 } });
  const soldesN = await soldesParCompte(exerciceId, anneeFiltre);
  const soldesN1 = exN1
    ? await soldesParCompte(exN1.id)
    : anneeFiltre
      ? await soldesParCompte(exerciceId, anneeFiltre - 1)
      : new Map<string, { libelle: string; montant: number }>();

  const montant = (code: string, sens: "PRODUIT" | "CHARGE") => {
    const a = soldesN.get(code)?.montant ?? 0;
    const b = soldesN1.get(code)?.montant ?? 0;
    // normalisation signe : on affiche des montants positifs en colonne
    return { n: a, n1: b };
  };

  const lignes: LigneCR[] = [];
  const totaux: Record<string, { n: number; n1: number }> = {};
  for (const bloc of BLOCS_CR) {
    let bn = 0, bn1 = 0;
    const groupes = new Map<string, { n: number; n1: number }>();
    for (const [code, v] of soldesN) {
      if (!bloc.prefixes.some((p) => code.startsWith(p))) continue;
      if (bloc.id === "II" && code.startsWith("647")) continue; // participation présentée en IX
      const g = code.slice(0, 2);
      const cur = groupes.get(g) ?? { n: 0, n1: 0 };
      cur.n += v.montant; cur.n1 += (soldesN1.get(code)?.montant ?? 0);
      groupes.set(g, cur);
    }
    // groupes présents en N-1 mais absents en N
    for (const [code, v] of soldesN1) {
      if (!bloc.prefixes.some((p) => code.startsWith(p))) continue;
      if (bloc.id === "II" && code.startsWith("647")) continue; // participation présentée en IX
      const g = code.slice(0, 2);
      if (!groupes.has(g)) groupes.set(g, { n: 0, n1: v.montant });
    }
    lignes.push({ niveau: 0, libelle: bloc.libelle, n: 0, n1: 0 });
    const groupesTriees = [...groupes.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    const postes = GRANDS_POSTES[bloc.id] ?? [];
    if (postes.length > 0) {
      // blocs I et II : grand poste liasse (niveau 1) regroupant un ou plusieurs groupes 2 chiffres
      for (const poste of postes) {
        const groupesDuPoste = groupesTriees.filter(([g]) => poste.prefixes.some((p) => g.startsWith(p)));
        if (groupesDuPoste.length === 0) continue;
        const pn = groupesDuPoste.reduce((a, [, t]) => a + t.n, 0);
        const pn1 = groupesDuPoste.reduce((a, [, t]) => a + t.n1, 0);
        lignes.push({ niveau: 1, libelle: poste.libelle, n: pn, n1: pn1 });
        for (const [g, tot] of groupesDuPoste) lignes.push(...lignesGroupe(g, tot));
      }
    } else {
      for (const [g, tot] of groupesTriees) lignes.push(...lignesGroupe(g, tot));
    }
    function lignesGroupe(g: string, tot: { n: number; n1: number }): LigneCR[] {
      const out: LigneCR[] = [];
      const libelle = LIBELLE_GROUPE[g] ?? `Groupe ${g}`;
      out.push({ niveau: 2, libelle, n: tot.n, n1: tot.n1 });
      bn += tot.n; bn1 += tot.n1;
      // niveau 3 : comptes détaillés uniquement si le groupe est non nul (N ou N-1)
      if (tot.n !== 0 || tot.n1 !== 0) {
        const comptes = [...new Set([...soldesN.keys(), ...soldesN1.keys()])]
          .filter((c) => c.startsWith(g))
          .sort();
        for (const code of comptes) {
          const v = montant(code, bloc.sens);
          if (v.n === 0 && v.n1 === 0) continue;
          out.push({ niveau: 3, libelle: soldesN.get(code)?.libelle ?? soldesN1.get(code)?.libelle ?? code, compte: code, n: v.n, n1: v.n1 });
        }
      }
      return out;
    }
    const v = { n: bn, n1: bn1 };
    totaux[bloc.id] = v;
    lignes.push({ niveau: 4, libelle: `Total ${bloc.libelle}`, n: v.n, n1: v.n1 });
  }
  const r1 = { n: totaux.I.n - totaux.II.n, n1: totaux.I.n1 - totaux.II.n1 };
  const r2 = { n: totaux.V.n - totaux.VI.n, n1: totaux.V.n1 - totaux.VI.n1 };
  const r3 = { n: r1.n + r2.n, n1: r1.n1 + r2.n1 };
  const r4 = { n: totaux.VII.n - totaux.VIII.n, n1: totaux.VII.n1 - totaux.VIII.n1 };
  const benef = { n: r3.n + r4.n - totaux.IX.n - totaux.X.n, n1: r3.n1 + r4.n1 - totaux.IX.n1 - totaux.X.n1 };
  lignes.push({ niveau: 4, resultat: true, libelle: "1 — Résultat d'exploitation (I − II)", ...r1 });
  lignes.push({ niveau: 4, resultat: true, libelle: "2 — Résultat financier (V − VI)", ...r2 });
  lignes.push({ niveau: 4, resultat: true, libelle: "3 — Résultat courant avant impôts", ...r3 });
  lignes.push({ niveau: 4, resultat: true, libelle: "4 — Résultat exceptionnel (VII − VIII)", ...r4 });
  lignes.push({ niveau: 4, libelle: "Total des produits (I+V+VII)", n: totaux.I.n + totaux.V.n + totaux.VII.n, n1: totaux.I.n1 + totaux.V.n1 + totaux.VII.n1 });
  lignes.push({ niveau: 4, libelle: "Total des charges (II+VI+VIII+IX+X)", n: totaux.II.n + totaux.VI.n + totaux.VIII.n + totaux.IX.n + totaux.X.n, n1: totaux.II.n1 + totaux.VI.n1 + totaux.VIII.n1 + totaux.IX.n1 + totaux.X.n1 });
  lignes.push({ niveau: 4, resultat: true, libelle: "Bénéfice ou perte", ...benef });
  return { anneeN, anneeN1: exN1?.annee ?? (anneeFiltre ? anneeFiltre - 1 : null), lignes };
}
