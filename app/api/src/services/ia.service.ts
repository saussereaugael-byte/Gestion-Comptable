import { PrismaClient } from "@prisma/client";

import { dechiffrer } from "../chiffrement";

/**
 * Service IA (CFG-02) : branchement réel à l'API du fournisseur (Mistral par défaut).
 *
 * La clé est stockée CHIFFRÉE au repos (cleApi, service "IA") — jamais en clair.
 * La valeur enregistrée peut être :
 *   - une clé API brute (ex. "sk-…"), ou
 *   - un JSON { "apiKey": "sk-…", "baseUrl": "https://…", "model": "…" }.
 * baseUrl / modèle par défaut : env API_IA_URL / API_IA_MODELE
 * (défaut https://api.mistral.ai/v1, modèle mistral-small-latest).
 *
 * Toutes les fonctionnalités IA (suggestions d'affectation, OD, OCR) passent par
 * `chatIA` ; en l'absence de clé ou si l'appel échoue, l'appelant retombe en mode
 * dégradé (mock déterministe) avec un avertissement.
 */

const prisma = new PrismaClient();

export interface CleIA {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export async function lireCleIA(societeId: number): Promise<CleIA | null> {
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: "IA" } });
  if (!cle) return null;
  let brut = "";
  try {
    brut = dechiffrer(cle.valeurChiffree).trim();
  } catch {
    return null; // clé illisible (changement de secret) → considéré comme absent
  }
  if (!brut) return null;
  const baseUrlDefaut = (process.env.API_IA_URL ?? "https://api.mistral.ai/v1").replace(/\/$/, "");
  const modeleDefaut = process.env.API_IA_MODELE ?? "mistral-small-latest";
  try {
    const j = JSON.parse(brut);
    if (j && typeof j === "object" && typeof j.apiKey === "string" && j.apiKey) {
      return {
        apiKey: j.apiKey,
        baseUrl: String(j.baseUrl ?? baseUrlDefaut).replace(/\/$/, ""),
        model: String(j.model ?? modeleDefaut),
      };
    }
  } catch {
    // valeur = clé brute
  }
  return { apiKey: brut, baseUrl: baseUrlDefaut, model: modeleDefaut };
}

export async function aCleIA(societeId: number): Promise<boolean> {
  return (await lireCleIA(societeId)) !== null;
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: unknown;
}

/** Appel chat completions de l'API IA. Lève une erreur statusée si pas de clé ou appel KO. */
export async function chatIA(
  societeId: number,
  messages: ChatMessage[],
  opts: { temperature?: number; maxTokens?: number } = {}
): Promise<string> {
  const cle = await lireCleIA(societeId);
  if (!cle) {
    throw Object.assign(new Error("Aucune clé API IA configurée (service IA, écran Configuration)"), { status: 422 });
  }
  const res = await fetch(`${cle.baseUrl}/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${cle.apiKey}` },
    body: JSON.stringify({
      model: cle.model,
      messages,
      temperature: opts.temperature ?? 0.2,
      max_tokens: opts.maxTokens ?? 800,
    }),
  });
  if (!res.ok) {
    const txt = await res.text().catch(() => "");
    throw Object.assign(
      new Error(`API IA a répondu ${res.status}${txt ? ` : ${txt.slice(0, 300)}` : ""}`),
      { status: res.status >= 500 ? 502 : 422 }
    );
  }
  const body = (await res.json()) as any;
  const content = body?.choices?.[0]?.message?.content ?? "";
  return typeof content === "string" ? content : JSON.stringify(content);
}

/** Extrait le premier objet JSON trouvé dans un texte (réponse LLM éventuellement verbeuse). */
export function extraireJson<T = any>(texte: string): T | null {
  const m = texte.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    return JSON.parse(m[0]) as T;
  } catch {
    return null;
  }
}

export interface SuggestionLignes {
  lignes: { compteCode: string; libelle: string; debit: number; credit: number; auxiliaire?: string }[];
  rule: string;
}

/**
 * Suggestion d'affectation par l'IA : reçoit le flux bancaire et un extrait du plan
 * comptable, renvoie un JSON strict { lignes, rule }. Retourne null si la réponse
 * n'est pas parsable (l'appelant retombe alors sur le mode dégradé).
 */
export async function suggestionAffectationIA(
  societeId: number,
  flux: { libelle: string; montant: number; date: string; reference?: string | null; tiers?: string | null },
  comptes: { code: string; libelle: string }[]
): Promise<SuggestionLignes | null> {
  const extraitComptes = comptes
    .map((c) => `${c.code} ${c.libelle}`)
    .join("\n");
  const sens = flux.montant < 0 ? "DÉBIT bancaire (sortie d'argent)" : "CRÉDIT bancaire (entrée d'argent)";
  // date JJ/MM/AAAA → mois en clair, pour la règle « T4 en janvier »
  const partiesDate = String(flux.date ?? "").split("/");
  const MOIS_FR = ["", "janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
  const mois = MOIS_FR[Number(partiesDate[1])] ?? "";
  const rep = await chatIA(
    societeId,
    [
      {
        role: "system",
        content:
          "Tu es l'assistant comptable d'une société française (PCG). On te donne un flux bancaire (libellé, montant signé, date, tiers) et un extrait du plan comptable. " +
          "Propose l'écriture de banque (journal BQ) en JSON STRICT, sans aucun texte autour : " +
          '{"lignes":[{"compteCode":"…","libelle":"…","debit":0,"credit":0,"auxiliaire":"…"}],"rule":"…"} ' +
          // --- Sens débit/crédit (impératif) ---
          "RÈGLE DE SENS : la contrepartie banque est toujours le compte 512. Un flux au DÉBIT (montant négatif, sortie d'argent) = charge ou actif en DÉBIT + crédit 512. " +
          "Un flux au CRÉDIT (montant positif, entrée d'argent) = débit 512 + produit, encaissement ou créance en CRÉDIT. Total débit = total crédit = abs(montant). " +
          "N'utilise que des comptes présents dans l'extrait ; mets l'auxiliaire 40x (fournisseur) ou 41x (client) quand le tiers est identifié. " +
          // --- Analyse du libellé, du tiers et du mois ---
          "Analyse le LIBELLÉ, le TIERS et le MOIS de l'écriture avant de choisir les comptes : " +
          "• mots-clés : « DIV » = dividende (produit financier 76x ou compte d'associé 457 selon le sens) ; « T1/T2/T3/T4 » = échéance trimestrielle, T4 = 4e trimestre de l'année précédente ; " +
          "• MOIS : si l'écriture est en JANVIER et que le libellé contient « T4 », il s'agit de la RÉGULARISATION d'une facture à établir / non parvenue de l'exercice précédent (comptes 4181/4187 fournisseurs, 4481/4487 clients, 486/487 constatés d'avance) — PAS d'une charge de janvier ; " +
          "• TYPE DE TIERS à identifier dans le libellé ou le champ tiers : banque (frais bancaires 627, agios 66x) ; SCPI (loyers 61/70 en charge, dividendes 76x en produit) ; société numérique (prestations 606/706, abonnements 613…) ; État / service des impôts (taxes 63x, TVA 445x, IS 695). Adapte le compte au type de tiers détecté. " +
          'Le champ "rule" doit citer la règle appliquée (mot-clé détecté, type de tiers, sens, mois) — ex. « T4 en janvier → régularisation facture à établir exercice N-1 ».',
      },
      {
        role: "user",
        content: `Flux : libellé="${flux.libelle}", montant=${flux.montant} EUR (${sens}), date=${flux.date}${mois ? `, mois=${mois}` : ""}${flux.reference ? `, référence=${flux.reference}` : ""}${flux.tiers ? `, tiers=${flux.tiers}` : ""}\n\nExtrait du plan comptable :\n${extraitComptes}`,
      },
    ],
    { temperature: 0.1, maxTokens: 600 }
  );
  const j = extraireJson<{ lignes?: SuggestionLignes["lignes"]; rule?: string }>(rep);
  if (!j || !Array.isArray(j.lignes) || j.lignes.length === 0) return null;
  const lignes = j.lignes
    .filter((l) => l && l.compteCode)
    .map((l) => ({
      compteCode: String(l.compteCode),
      libelle: String(l.libelle ?? flux.libelle),
      debit: Number(l.debit ?? 0),
      credit: Number(l.credit ?? 0),
      ...(l.auxiliaire ? { auxiliaire: String(l.auxiliaire) } : {}),
    }));
  if (lignes.length === 0) return null;
  return { lignes: normaliserSensBanque(lignes, flux.montant), rule: String(j.rule ?? "Suggestion IA") };
}

/**
 * Normalisation déterministe du sens débit/crédit d'une suggestion IA :
 * la contrepartie banque (512) doit être au DÉBIT pour un flux entrant (montant > 0)
 * et au CRÉDIT pour un flux sortant (montant < 0). Si le modèle a inversé, on inverse
 * toutes les lignes. Sans ligne 512, on se base sur l'équilibre global.
 */
function normaliserSensBanque<T extends { debit: number; credit: number }>(lignes: T[], montantFlux: number): T[] {
  const banque = lignes.find((l, i) => lignes[i] && String((l as any).compteCode) === "512") as any;
  const totalDebit = lignes.reduce((s, l) => s + l.debit, 0);
  const totalCredit = lignes.reduce((s, l) => s + l.credit, 0);
  let inverse = false;
  if (banque) {
    const banqueAuDebit = banque.debit > 0 && banque.credit === 0;
    const banqueAuCredit = banque.credit > 0 && banque.debit === 0;
    if (montantFlux >= 0 && banqueAuCredit) inverse = true; // entrée : 512 doit être au débit
    if (montantFlux < 0 && banqueAuDebit) inverse = true; // sortie : 512 doit être au crédit
  } else {
    if (montantFlux >= 0 && totalCredit < totalDebit) inverse = true;
    if (montantFlux < 0 && totalDebit < totalCredit) inverse = true;
  }
  if (!inverse) return lignes;
  return lignes.map((l) => ({ ...l, debit: l.credit, credit: l.debit }));
}
