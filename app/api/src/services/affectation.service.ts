import { PrismaClient } from "@prisma/client";
import { annulerEcriture, creerEcriture, LigneInput } from "./compta.service";

import { aCleIA, suggestionAffectationIA } from "./ia.service";

const prisma = new PrismaClient();

/**
 * Suggestion d'affectation (MVP : déterministe, fondée sur les règles de la société
 * + un mock « IA » par mots-clés ; la vraie IA sera branchée via la clé API en Configuration).
 */
export async function suggestionPourFlux(
  fluxId: number,
  societeId: number,
  opts: { ia?: boolean } = {}
): Promise<{ lignes: LigneInput[]; source: string; rule: string }> {
  const flux = await prisma.fluxBancaire.findUnique({ where: { id: fluxId } });
  if (!flux || flux.societeId !== societeId) throw new Error("Flux introuvable");

  const regles = await prisma.regleAffectation.findMany({ where: { societeId, actif: true } });
  const lib = flux.libelle.toUpperCase();

  // 1. Règles enregistrées (critère libelle_contient)
  for (const r of regles) {
    if (r.critere === "libelle_contient" && lib.includes(r.valeur.toUpperCase())) {
      const lignes: LigneInput[] = [
        { compteCode: r.compteCode, libelle: flux.libelle, debit: Math.abs(flux.montant), credit: 0 },
        { compteCode: "512", libelle: "Banque", debit: 0, credit: Math.abs(flux.montant) },
      ];
      return { lignes, source: "REGLE", rule: r.nom };
    }
  }

  // 2. IA réelle si une clé API IA est configurée (CFG-02) ET demandée (bouton « IA » à la demande) —
  //    jamais sur le chemin critique de la validation (AFF-03 : l'IA est optionnelle et non bloquante).
  if (opts.ia !== false && (await aCleIA(societeId))) {
    try {
      const exercice = await prisma.exercice.findFirst({ where: { societeId }, orderBy: { annee: "desc" } });
      const comptes = exercice
        ? await prisma.compte.findMany({
            where: { exerciceId: exercice.id },
            orderBy: { code: "asc" },
            select: { code: true, libelle: true },
          })
        : [];
      const extrait = comptes.filter((c) => /^[4-7]/.test(c.code) || c.code === "512" || c.code === "471").slice(0, 300);
      const sug = await suggestionAffectationIA(
        societeId,
        { libelle: flux.libelle, montant: flux.montant, date: flux.date, reference: flux.reference, tiers: flux.tiers },
        extrait
      );
      if (sug) return { lignes: sug.lignes as LigneInput[], source: "IA", rule: sug.rule };
    } catch {
      // appel IA indisponible → repli déterministe ci-dessous
    }
  }

  // 3. Produits (crédit bancaire, montant > 0) : préremplissage 7611 au crédit, banque 512 au débit.
  //    Exception : un produit de JANVIER = encaissement d'un PCA constaté à la clôture N-1
  //    (constaté en N-1 par OD : D 487 / C 7611) → ici l'écriture bancaire 2026 est D 512 / C 487.
  const montantAbs = Math.abs(flux.montant);
  if (flux.montant > 0) {
    const estJanvier = (flux.date ?? "").split("/")[1] === "01"; // date au format JJ/MM/AAAA
    const lignes: LigneInput[] = estJanvier
      ? [
          { compteCode: "512", libelle: "Banque", debit: montantAbs, credit: 0 },
          { compteCode: "487", libelle: `${flux.libelle} — solde du PCA constaté en N-1`, debit: 0, credit: montantAbs },
        ]
      : [
          { compteCode: "512", libelle: "Banque", debit: montantAbs, credit: 0 },
          { compteCode: "7611", libelle: flux.libelle, debit: 0, credit: montantAbs },
        ];
    return {
      lignes,
      source: "IA_MOCK",
      rule: estJanvier ? "Produit de janvier = encaissement PCA N-1 : 512 D / 487 C" : "Produit : 7611 au crédit, 512 au débit (mock IA)",
    };
  }

  // 4. Mock IA par mots-clés pour les débits bancaires (charges)
  const motsCles: [RegExp, string, string][] = [
    [/ABONNEMENT|SAAS|LOGICIEL|MISTRAL|OPENAI|ANTHROPIC|CLOUD|API IA|HEBERGEMENT/i, "6511", "Redevance pour solution informatique / SaaS (6511, mock IA)"],
    [/ASSURANCE|PRIME/i, "616", "Prime d'assurance (mock IA)"],
    [/FRAIS BANCAIRE|COMMISSION/i, "627", "Services bancaires (mock IA)"],
    [/TELECOM|INTERNET/i, "6155", "Fournitures d'entretien (mock IA)"],
    [/HONORAIRE|COMPTABLE|NOTAIRE/i, "6226", "Honoraires (mock IA)"],
    [/CREDIT|EMPRUNT|ECH\s*EAN/i, "164", "Remboursement d'emprunt (mock IA)"],
  ];
  for (const [re, compte, label] of motsCles) {
    if (re.test(flux.libelle)) {
      const lignes: LigneInput[] = [
        { compteCode: compte, libelle: flux.libelle, debit: montantAbs, credit: 0 },
        { compteCode: "512", libelle: "Banque", debit: 0, credit: montantAbs },
      ];
      return { lignes, source: "IA_MOCK", rule: label };
    }
  }

  // 5. Défaut : compte d'attente
  const lignes: LigneInput[] = [
    { compteCode: "471", libelle: flux.libelle + " (en attente de qualification)", debit: montantAbs, credit: 0 },
    { compteCode: "512", libelle: "Banque", debit: 0, credit: montantAbs },
  ];
  return { lignes, source: "ATTENTE", rule: "Aucune règle ni mot-clé reconnu — compte d'attente 471" };
}

export async function affecterFlux(fluxId: number, societeId: number, exerciceId: number, lignes: LigneInput[], utilisateurId: number) {
  const flux = await prisma.fluxBancaire.findUnique({ where: { id: fluxId } });
  if (!flux || flux.societeId !== societeId) throw new Error("Flux introuvable");
  if (flux.statut === "AFFECTE") throw new Error("Flux déjà affecté");

  const ecriture = await creerEcriture(
    exerciceId,
    {
      journalCode: "BQ",
      date: flux.date,
      libelle: flux.libelle,
      origine: "BANQUE",
      lignes,
    },
    utilisateurId
  );

  const updated = await prisma.fluxBancaire.update({
    where: { id: fluxId },
    data: { statut: "AFFECTE", ecritureId: ecriture.id },
  });
  return { flux: updated, ecriture };
}

/**
 * Correction d'une affectation déjà appliquée (flux AFFECTE) :
 * - écriture VALIDEE → annulation par OD inverse (règle comptable : une écriture validée
 *   n'est jamais modifiée, elle est extournée ; l'OD inverse est tracée dans l'audit) ;
 * - écriture encore en BROUILLARD → supprimée (elle sera recréée à la re-validation) ;
 * puis le flux repasse en A_AFFECTER (la suggestion est conservée pour préremplir la correction).
 */
export async function corrigerAffectation(fluxId: number, societeId: number, utilisateurId: number) {
  const flux = await prisma.fluxBancaire.findUnique({ where: { id: fluxId } });
  if (!flux || flux.societeId !== societeId) throw new Error("Flux introuvable");
  if (flux.statut !== "AFFECTE") throw new Error("Le flux n'est pas affecté");

  if (flux.ecritureId) {
    const e = await prisma.ecriture.findUnique({ where: { id: flux.ecritureId } });
    if (e) {
      if (e.statut === "VALIDEE") {
        await annulerEcriture(e.id, utilisateurId); // OD inverse + statut ANNULEE
      } else if (e.statut === "BROUILLARD") {
        await prisma.ligneEcriture.deleteMany({ where: { ecritureId: e.id } });
        await prisma.ecriture.delete({ where: { id: e.id } });
      }
    }
  }
  const maj = await prisma.fluxBancaire.update({
    where: { id: fluxId },
    data: { statut: "A_AFFECTER", ecritureId: null },
  });
  return { flux: maj };
}

/**
 * Validation groupée (AFF-10) : applique la suggestion enregistrée à chaque flux
 * sélectionné, en un seul acte. `lignesParFlux` permet de surcharger la suggestion
 * d'un flux (répartition choisie manuellement — AFF-12).
 * L'IA n'est JAMAIS appelée ici : sans suggestion enregistrée ni lignes manuelles,
 * on retombe sur le déterministe (règles + mock), jamais sur un appel IA bloquant.
 */
export async function validerSelection(
  societeId: number,
  exerciceId: number,
  ids: number[],
  utilisateurId: number,
  lignesParFlux?: Record<number, LigneInput[]>
) {
  const results = [];
  for (const id of ids) {
    const flux = await prisma.fluxBancaire.findUnique({ where: { id } });
    if (!flux || flux.societeId !== societeId || flux.statut === "AFFECTE") continue;
    const lignes =
      lignesParFlux?.[id] ??
      (flux.suggestion ? JSON.parse(flux.suggestion).lignes : (await suggestionPourFlux(id, societeId, { ia: false })).lignes);
    const r = await affecterFlux(id, societeId, exerciceId, lignes, utilisateurId);
    results.push({ fluxId: id, ecritureId: r.ecriture.id, source: lignesParFlux?.[id] ? "MANUEL" : flux.suggestion ? JSON.parse(flux.suggestion).source : "REGLES_MOCK" });
  }
  return { valides: results.length, details: results };
}

export async function enregistrerSuggestion(fluxId: number, societeId: number): Promise<any> {
  const sug = await suggestionPourFlux(fluxId, societeId);
  await prisma.fluxBancaire.update({
    where: { id: fluxId },
    data: { suggestion: JSON.stringify(sug) },
  });
  return sug;
}

// ---------- AFF-09 : sélection « même fournisseur, créancier ou client » ----------

const MOTS_BANQUE = /\b(PRLV|PRELEVEMENT|PRÉLÈVEMENT|SEPA|VIR|VIREMENT|VIRINST|INST|CB|CARTE|CHEQUE|CHÈQUE|COMMISSION|FRAIS|AGIOS|COTISATION|ABONNEMENT|TEL|TEL.|TEL:)\b/gi;

const MOIS_FR = /(JANVIER|JANV|F[EÉ]VRIER|F[EÉ]VR|MARS|AVRIL|AVR|MAI|JUIN|JUILLET|JUIL|AO[UÛ]T|SEPTEMBRE|SEPT|OCTOBRE|OCT|NOVEMBRE|NOV|D[EÉ]CEMBRE|D[EÉ]C)/gi;

/** Déduit un « tiers » (fournisseur / créancier / client) du libellé bancaire. */
export function normaliserTiers(libelle: string): string {
  return libelle
    .toUpperCase()
    .replace(MOTS_BANQUE, " ")
    .replace(MOIS_FR, " ")
    .replace(/\d+/g, " ")
    .replace(/[^A-ZÀ-Ü' -]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Tous les flux de la société appartenant au même tiers que le flux donné (AFF-09). */
export async function fluxMemeTiers(societeId: number, fluxId: number) {
  const ref = await prisma.fluxBancaire.findUnique({ where: { id: fluxId } });
  if (!ref || ref.societeId !== societeId) throw new Error("Flux introuvable");
  const tiers = ref.tiers ?? normaliserTiers(ref.libelle);
  const tous = await prisma.fluxBancaire.findMany({
    where: { societeId },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  // backfill du tiers pour les flux existants
  for (const f of tous) {
    if (!f.tiers) {
      const t = normaliserTiers(f.libelle);
      if (t !== f.tiers) await prisma.fluxBancaire.update({ where: { id: f.id }, data: { tiers: t } });
    }
  }
  return tous.filter((f) => (f.tiers ?? normaliserTiers(f.libelle)) === tiers);
}

// ---------- AFF-10/12 + UC-RAP-01/02 : suggestion depuis un document déposé ----------

export interface Ventilation {
  mois: string;
  principal: number;
  interets: number;
  montant: number;
}

const MOIS = /JANV?\.?|F[EÉ]VR?\.?|MARS|AVR\.?|MAI|JUIN|JUIL\.?|AO[UÛ]T|SEPT?\.?|OCT\.?|NOV\.?|D[EÉ]C\.?|JANUARY|FEBRUARY|MARCH|APRIL|JUNE|JULY|AUGUST|SEPTEMBER|OCTOBER|NOVEMBER|DECEMBER/i;

function parseNombre(s: string): number {
  return Number(s.replace(/\s/g, "").replace(",", "."));
}

/**
 * Parse un tableau d'amortissement / échéancier extrait d'un document (texte, CSV).
 * Formats reconnus par ligne : « Janvier 800,00 200,00 » (principal, intérêts),
 * « 01/2026;1000,00;800,00;200,00 » (montant, principal, intérêts),
 * « Février principal 810,00 intérêts 190,00 », ou « Mars 990,00 » (montant seul).
 */
export function parserTableauAmortissement(texte: string): Ventilation[] {
  const out: Ventilation[] = [];
  for (const ligne of texte.split(/\r?\n/)) {
    const t = ligne.trim();
    if (!t) continue;
    const dateMatch = t.match(/\b\d{2}\/\d{2}\/\d{4}\b/);
    const moisMatch = t.match(MOIS);
    if (!moisMatch && !dateMatch) continue;
    const mois = moisMatch?.[0] ?? dateMatch?.[0] ?? "";
    const nombres = [...t.matchAll(/\d[\d\s]*[.,]\d{2}/g)].map((m) => parseNombre(m[0]));
    if (nombres.length === 0) continue;
    const hasPrincipal = /PRINCIPAL/i.test(t);
    const hasInterets = /INT[EÉ]R[EÊ]T/i.test(t);
    let principal = 0;
    let interets = 0;
    let montant = 0;
    if (hasPrincipal && hasInterets && nombres.length >= 2) {
      principal = nombres[0];
      interets = nombres[1];
      montant = principal + interets;
    } else if (nombres.length >= 3) {
      montant = nombres[0];
      principal = nombres[1];
      interets = nombres[2];
    } else if (nombres.length === 2) {
      principal = nombres[0];
      interets = nombres[1];
      montant = principal + interets;
    } else {
      montant = nombres[0];
    }
    out.push({ mois, principal, interets, montant });
  }
  return out;
}

export interface SuggestionDocumentOpts {
  comptePrincipal?: string; // défaut 164 (Emprunts)
  compteInterets?: string; // défaut 6611 (Intérêts des emprunts)
  compteCharge?: string; // défaut 616 (Primes d'assurance) pour les échéanciers simples
}

/**
 * AFF-10 + AFF-12 + UC-RAP-01/02 : à partir d'un ou N documents déposés (pièces),
 * lit le tableau d'amortissement / l'échéancier et propose pour CHAQUE flux
 * sélectionné sa ventilation propre (une ligne = un mois = une paire principal/intérêts).
 * La suggestion est enregistrée sur chaque flux ; rien n'est appliqué sans validation (AFF-03).
 */
export async function suggestionDepuisDocuments(
  societeId: number,
  fluxIds: number[],
  pieceIds: number[] | undefined,
  opts: SuggestionDocumentOpts = {}
) {
  const comptePrincipal = opts.comptePrincipal ?? "164";
  const compteInterets = opts.compteInterets ?? "6611";
  const compteCharge = opts.compteCharge ?? "616";

  const flux = await prisma.fluxBancaire.findMany({
    where: { id: { in: fluxIds }, societeId },
    orderBy: [{ date: "asc" }, { id: "asc" }],
  });
  if (flux.length === 0) throw new Error("Aucun flux trouvé pour cette société");
  const idsValides = flux.map((f) => f.id);

  // pièces explicites, ou pièces rattachées aux flux sélectionnés (AFF-11)
  let pieces = pieceIds?.length
    ? await prisma.piece.findMany({ where: { id: { in: pieceIds }, societeId } })
    : await prisma.piece.findMany({ where: { societeId, fluxId: { in: idsValides } } });
  if (pieces.length === 0) throw new Error("Aucun justificatif déposé à lire (déposez le tableau d'amortissement ou l'échéancier via l'encart « Justificatif(s) »)");

  const texte = pieces.map((p) => p.texteExtrait ?? "").join("\n");
  const ventilations = parserTableauAmortissement(texte);
  if (ventilations.length === 0) throw new Error("Aucune ligne d'échéance reconnue dans le(s) document(s) — attendu : une ligne par mois avec principal et/ou intérêts");

  const avertissements: string[] = [];
  if (ventilations.length !== idsValides.length) {
    avertissements.push(`Le document contient ${ventilations.length} échéance(s) pour ${idsValides.length} ligne(s) bancaire(s) sélectionnée(s) : appairage par ordre chronologique.`);
  }

  const suggestions = [];
  for (let i = 0; i < idsValides.length; i++) {
    const f = flux[i];
    const vent = ventilations[Math.min(i, ventilations.length - 1)];
    const attendu = Math.abs(f.montant);
    if (Math.abs(vent.montant - attendu) > Math.max(0.01, attendu * 0.001)) {
      avertissements.push(`Flux ${f.reference ?? f.id} (${f.date}) : montant bancaire ${attendu.toFixed(2)} € ≠ échéance du document ${vent.montant.toFixed(2)} € (${vent.mois}).`);
    }
    let lignes: LigneInput[];
    if (vent.interets > 0) {
      // UC-RAP-01 : ventilation propre à l'échéance — D 164 principal / D 6611 intérêts / C 512 banque
      lignes =
        f.montant < 0
          ? [
              { compteCode: comptePrincipal, libelle: `${f.libelle} — principal ${vent.mois}`, debit: vent.principal, credit: 0 },
              { compteCode: compteInterets, libelle: `${f.libelle} — intérêts ${vent.mois}`, debit: vent.interets, credit: 0 },
              { compteCode: "512", libelle: "Banque", debit: 0, credit: vent.principal + vent.interets },
            ]
          : [
              { compteCode: "512", libelle: "Banque", debit: vent.principal + vent.interets, credit: 0 },
              { compteCode: comptePrincipal, libelle: `${f.libelle} — principal ${vent.mois}`, debit: 0, credit: vent.principal },
              { compteCode: compteInterets, libelle: `${f.libelle} — intérêts ${vent.mois}`, debit: 0, credit: vent.interets },
            ];
    } else {
      // UC-RAP-02 : échéancier simple (ex. primes d'assurance) — une charge, contrepartie banque
      lignes =
        f.montant < 0
          ? [
              { compteCode: compteCharge, libelle: `${f.libelle} — ${vent.mois}`, debit: vent.montant, credit: 0 },
              { compteCode: "512", libelle: "Banque", debit: 0, credit: vent.montant },
            ]
          : [
              { compteCode: "512", libelle: "Banque", debit: vent.montant, credit: 0 },
              { compteCode: compteCharge, libelle: `${f.libelle} — ${vent.mois}`, debit: 0, credit: vent.montant },
            ];
    }
    const suggestion = {
      source: "IA_DOCUMENT",
      rule: `Lecture de ${pieces.map((p) => p.nom).join(", ")} — échéance ${vent.mois}`,
      pieceId: pieces[0].id,
      ventilation: vent,
      lignes,
    };
    await prisma.fluxBancaire.update({ where: { id: f.id }, data: { suggestion: JSON.stringify(suggestion) } });
    suggestions.push({ fluxId: f.id, suggestion });
  }
  return { suggestions, avertissements, ventilations };
}
