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
  const sens = flux.montant < 0 ? "débit (sortie d'argent)" : "crédit (entrée d'argent)";
  const rep = await chatIA(
    societeId,
    [
      {
        role: "system",
        content:
          "Tu es l'assistant comptable d'une SCI française (PCG). On te donne un flux bancaire et un extrait du plan comptable. " +
          "Propose l'écriture de banque (journal BQ) en JSON STRICT, sans aucun texte autour : " +
          '{"lignes":[{"compteCode":"…","libelle":"…","debit":0,"credit":0}],"rule":"…"} ' +
          "Règles : la contrepartie banque est toujours le compte 512 ; un débit bancaire = charge en débit + crédit 512 ; un crédit bancaire = débit 512 + produit/créance en crédit. " +
          "N'utilise que des comptes présents dans l'extrait. Le total débit = total crédit = abs(montant).",
      },
      {
        role: "user",
        content: `Flux : libellé="${flux.libelle}", montant=${flux.montant} EUR (${sens}), date=${flux.date}${flux.reference ? `, référence=${flux.reference}` : ""}${flux.tiers ? `, tiers=${flux.tiers}` : ""}\n\nExtrait du plan comptable :\n${extraitComptes}`,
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
  return { lignes, rule: String(j.rule ?? "Suggestion IA") };
}
