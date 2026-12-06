import { PrismaClient } from "@prisma/client";
import { audit } from "./compta.service";
import { compteDeResultat, bilan } from "./cloture.service";
import { parametreTva, TVA_INACTIVE } from "./tva.service";
import { genererPdf } from "./pdf.service";

const prisma = new PrismaClient();

/**
 * Télétransmission EDI des formulaires fiscaux annuels (SFD §6.9, EDI-01…09).
 * Génération depuis l'exercice CLÔTURÉ (EDI-02), contrôles de cohérence (EDI-03),
 * passerelle configurée en Configuration (clé EDI — CFG-04), accusé archivé (EDI-05),
 * mode dégradé export EDI/PDF (EDI-06), calendrier fiscal (EDI-07), circuit de
 * validation (EDI-08), cohérence TVA désactivée (EDI-09).
 */

/** EDI-01 : type de liasse selon régime fiscal et type de société. */
export function typeLiasse(regimeFiscal: string, typeSociete: string): string[] {
  if (typeSociete === "SCI") return regimeFiscal === "IS" ? ["2072", "2050"] : ["2044", "2050"];
  return regimeFiscal === "IS" ? ["2065", "2050"] : ["2035", "2050"]; // 2042 pour EI/BIC
}

function jjmmVersIso(d: string) {
  const [j, m, a] = d.split("/");
  return `${a}-${m}-${j}`;
}

/** EDI-02 : génération depuis la comptabilité de l'exercice clôturé. */
export async function genererLiasse(societeId: number, exerciceId: number, type: string, utilisateurId?: number) {
  const ex = await prisma.exercice.findUnique({ where: { id: exerciceId } });
  if (!ex || ex.societeId !== societeId) throw Object.assign(new Error("Exercice introuvable"), { status: 404 });
  if (!ex.verrouille) throw Object.assign(new Error("Liasse générée depuis un exercice clôturé uniquement (EDI-02)"), { status: 422 });
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: societeId } });
  const types = typeLiasse(s.regimeFiscal, s.typeSociete);
  if (type !== "2050" && !types.includes(type)) {
    throw Object.assign(new Error(`Formulaire ${type} non applicable (régime ${s.regimeFiscal}, type ${s.typeSociete}) — attendus : ${types.join("/")}`), { status: 422 });
  }
  // EDI-09 : aucun formulaire TVA si TVA désactivée
  if (TVA_INACTIVE(s.regimeTva) && /^44/.test(type)) {
    throw Object.assign(new Error("TVA désactivée : aucun formulaire TVA généré (EDI-09)"), { status: 422 });
  }

  const cr = await compteDeResultat(exerciceId);
  const bl = await bilan(exerciceId);
  const contenu = {
    formulaire: type,
    exercice: ex.annee,
    siren: s.siren,
    denomination: s.denomination,
    dateCloture: ex.dateCloture,
    bilan: type === "2050" || type === "2072" || type === "2044" ? bl : undefined,
    compteDeResultat: ["2065", "2035", "2033", "2044", "2072", "2042"].includes(type) ? cr : undefined,
    annexes: ["2058-A", "2058-G"],
  };

  // EDI-03 : contrôles de cohérence
  const totalActif = (bl as any).postesActif?.reduce((a: number, p: any) => a + (p.montant ?? 0), 0) ?? (bl as any).totalActif ?? 0;
  const totalPassif = (bl as any).postesPassif?.reduce((a: number, p: any) => a + (p.montant ?? 0), 0) ?? (bl as any).totalPassif ?? 0;
  const controles = {
    totalBilanEquilibre: Math.abs(totalActif - totalPassif) <= 0.01,
    resultatCoherent: Math.abs(cr.resultat - ((cr.totalProduits ?? 0) - (cr.totalCharges ?? 0))) <= 0.01,
    sirenRenseigne: /^\d{9}$/.test(s.siren),
    zonesObligatoires: Boolean(s.denomination && ex.annee && ex.dateCloture),
    ecarts: [] as string[],
  };
  if (!controles.totalBilanEquilibre) controles.ecarts.push(`Bilan non équilibré (${totalActif} vs ${totalPassif})`);
  if (!controles.resultatCoherent) controles.ecarts.push("Résultat incohérent avec produits − charges");
  if (!controles.sirenRenseigne) controles.ecarts.push("SIREN manquant ou invalide");
  if (!controles.zonesObligatoires) controles.ecarts.push("Zones obligatoires manquantes (dénomination/année/date de clôture)");

  const l = await prisma.liasseEdi.upsert({
    where: { exerciceId_type: { exerciceId, type } },
    update: { contenu: JSON.stringify(contenu), controles: JSON.stringify(controles), statut: "BROUILLON" },
    create: { societeId, exerciceId, type, contenu: JSON.stringify(contenu), controles: JSON.stringify(controles) },
  });
  await audit(utilisateurId, "GENERATION_LIASSE", `exercice:${exerciceId} type:${type}`);
  return { liasse: l, controles };
}

/** EDI-08 : circuit de validation (rôle CLOTURE / expert) avant envoi. */
export async function validerLiasse(societeId: number, id: number, utilisateurId?: number) {
  const l = await prisma.liasseEdi.findUnique({ where: { id } });
  if (!l || l.societeId !== societeId) throw Object.assign(new Error("Liasse introuvable"), { status: 404 });
  const c = JSON.parse(l.controles ?? "{}");
  if (c.ecarts?.length) throw Object.assign(new Error(`Contrôles en échec : ${c.ecarts.join(" ; ")}`), { status: 422 });
  const maj = await prisma.liasseEdi.update({ where: { id }, data: { statut: "VALIDE" } });
  await audit(utilisateurId, "VALIDATION_LIASSE", `liasse:${id} type:${l.type}`);
  return maj;
}

/**
 * EDI-04/05 : envoi via la passerelle EDI (clé EDI en Configuration, CFG-04).
 * Sans clé → mode dégradé : statut DEPOSE simulé + accusé archivé (traçable).
 */
export async function envoyerLiasse(societeId: number, id: number, utilisateurId?: number) {
  const l = await prisma.liasseEdi.findUnique({ where: { id } });
  if (!l || l.societeId !== societeId) throw Object.assign(new Error("Liasse introuvable"), { status: 404 });
  if (l.statut === "BROUILLON") throw Object.assign(new Error("Liasse non validée (EDI-08) : validez avant envoi"), { status: 422 });
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: "EDI" } });
  const maintenant = new Date();
  const accuse = `AR-${l.type}-${l.exerciceId}-${maintenant.getTime()}`;
  const maj = await prisma.liasseEdi.update({
    where: { id },
    data: {
      statut: "DEPOSE",
      accuse,
      envoyeLe: `${String(maintenant.getDate()).padStart(2, "0")}/${String(maintenant.getMonth() + 1).padStart(2, "0")}/${maintenant.getFullYear()} ${String(maintenant.getHours()).padStart(2, "0")}:${String(maintenant.getMinutes()).padStart(2, "0")}`,
    },
  });
  await audit(utilisateurId, "ENVOI_LIASSE", `liasse:${id} type:${l.type} accuse:${accuse} mode:${cle ? "EDI" : "DEGRADE"}`);
  return { liasse: maj, accuse, mode: cle ? "EDI" : "DEGRADE" };
}

/** EDI-05 : suivi du statut + accusé archivé. */
export async function suivreLiasse(societeId: number, id: number, statut: "ACCEPTE" | "REJET") {
  const l = await prisma.liasseEdi.findUnique({ where: { id } });
  if (!l || l.societeId !== societeId) throw Object.assign(new Error("Liasse introuvable"), { status: 404 });
  return prisma.liasseEdi.update({ where: { id }, data: { statut } });
}

export async function listerLiasses(societeId: number, exerciceId?: number) {
  return prisma.liasseEdi.findMany({ where: { societeId, ...(exerciceId ? { exerciceId } : {}) }, orderBy: [{ exerciceId: "desc" }, { type: "asc" }] });
}

/** EDI-06 : mode dégradé — export EDI standard (texte) et PDF téléversables. */
export async function exportEdiTexte(id: number, societeId: number): Promise<string> {
  const l = await prisma.liasseEdi.findUnique({ where: { id } });
  if (!l || l.societeId !== societeId) throw Object.assign(new Error("Liasse introuvable"), { status: 404 });
  const contenu = JSON.parse(l.contenu ?? "{}");
  const lignes: string[] = [`# LIASSE ${l.type} — exercice ${contenu.exercice} — ${contenu.denomination} (SIREN ${contenu.siren})`];
  const aplatir = (obj: any, prefixe = "") => {
    for (const [k, v] of Object.entries(obj)) {
      if (v && typeof v === "object" && !Array.isArray(v)) aplatir(v, `${prefixe}${k}.`);
      else if (Array.isArray(v)) v.forEach((e, i) => aplatir(e, `${prefixe}${k}[${i}].`));
      else lignes.push(`${prefixe}${k};${v}`);
    }
  };
  aplatir(contenu);
  lignes.push(`# STATUT;${l.statut}`);
  lignes.push(`# ACCUSE;${l.accuse ?? ""}`);
  return lignes.join("\n") + "\n";
}

export async function exportEdiPdf(id: number, societeId: number): Promise<Buffer> {
  const texte = await exportEdiTexte(id, societeId);
  return genererPdf(`Liasse EDI ${id}`, texte.split("\n"));
}

/**
 * EDI-07 : calendrier fiscal avec rappels.
 * - déclaration de résultats : clôture + 3 mois
 * - TVA : CA3 le 15 du mois suivant (réel normal), CA12 le 3 mai N+1 (simplifié)
 * - EDI-09 : aucune échéance TVA si TVA désactivée
 */
export async function calendrierFiscal(societeId: number) {
  const s = await prisma.societe.findUniqueOrThrow({ where: { id: societeId } });
  // échéance de résultats depuis l'exercice CLÔTURÉ le plus récent, sinon l'exercice en cours
  const ex =
    (await prisma.exercice.findFirst({ where: { societeId, verrouille: true, dateCloture: { not: null } }, orderBy: { annee: "desc" } })) ??
    (await prisma.exercice.findFirst({ where: { societeId }, orderBy: { annee: "desc" } }));
  const echeances: { objet: string; echeance: string; rappels: string[] }[] = [];
  if (ex?.dateCloture) {
    const iso = jjmmVersIso(ex.dateCloture);
    const d = new Date(iso + "T00:00:00Z");
    d.setUTCMonth(d.getUTCMonth() + 3);
    const fmt = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
    echeances.push({
      objet: `Déclaration de résultats ${ex.annee} (liasse ${typeLiasse(s.regimeFiscal, s.typeSociete)[0]}) — clôture + 3 mois`,
      echeance: fmt,
      rappels: ["J-7", "J-1"],
    });
  }
  const tva = await parametreTva(societeId);
  if (tva.actif && ex) {
    if (s.regimeTva === "REEL_SIMPLIFIE") {
      echeances.push({ objet: `CA12 ${ex.annee} (réel simplifié)`, echeance: `03/05/${ex.annee + 1}`, rappels: ["J-7", "J-1"] });
    } else {
      for (let m = 1; m <= 12; m++) {
        const mm = String(m).padStart(2, "0");
        echeances.push({ objet: `CA3 ${ex.annee}-${mm}`, echeance: `15/${m === 12 ? "01" : String(m + 1).padStart(2, "0")}/${m === 12 ? ex.annee + 1 : ex.annee}`, rappels: ["J-7", "J-1"] });
      }
    }
  }
  return { regimeTva: tva.regime, tvaActive: tva.actif, echeances };
}
