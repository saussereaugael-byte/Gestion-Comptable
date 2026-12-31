import crypto from "crypto";

import { prisma } from "../http/prisma";

import { dechiffrer } from "../chiffrement";

import { audit } from "./compta.service";

/**
 * Intégrateur bancaire universel multi-établissements (BAN-19…22, STD §9.6 lot 2) —
 * client provider-agnostic (type EnableBanking, ou équivalent Powens/Bridge/Tink).
 *
 * Configuration (CFG-05 étendu) : CleApi service BANQUE_INTEGRATEUR, valeurChiffree =
 * JSON {urlApi, cleApi} chiffré AES-256-GCM — saisi via la route Configuration
 * existante PUT /configuration/cles/BANQUE_INTEGRATEUR, aucune valeur codée en dur.
 *
 * Couche d'adaptation isolée (BAN-20) : les formes d'API par défaut ci-dessous sont
 * calées sur EnableBanking (GET /aspsps, POST /auth, POST /sessions, GET /accounts,
 * GET /accounts/{id}/transactions — ce dernier utilisé au lot 3) ; les lecteurs de
 * réponse sont tolérants (plusieurs clés acceptées) et l'adaptation à un autre
 * fournisseur se fait UNIQUEMENT ici, sans toucher aux routes ni aux appelants.
 *
 * Consentement SCA (BAN-22) : initierConsentement trace une session locale (UUID,
 * state token) sur une ConnexionBanque au statut EN_ATTENTE_CONSENTEMENT et renvoie
 * l'URL de redirection chez l'intégrateur ; finaliserConsentement (route de retour
 * PUBLIQUE, protégée par le state token in-devignable — même pattern que le callback
 * OAuth2 Shine) échange le code, active la connexion (referenceExterne BAN-19/20,
 * consentement 90 j BAN-02) et efface la session. Appels via fetch (mockable en test).
 */

export const SERVICE_INTEGRATEUR = "BANQUE_INTEGRATEUR";

export interface ConfigurationIntegrateur {
  urlApi: string;
  cleApi: string;
}

/** URL de retour publique déclarée chez l'intégrateur (HTTPS via tunnel en mode exposé, DEP-02). */
export function urlRetourIntegrateur(): string {
  const configuree = (process.env.INTEGRATEUR_URL_RETOUR || "").trim();
  if (configuree) return configuree;
  return `http://127.0.0.1:${process.env.PORT || "5060"}/api/v1/connexions-bancaires/integrateur/retour`;
}

export async function configurationIntegrateur(societeId: number): Promise<ConfigurationIntegrateur> {
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: SERVICE_INTEGRATEUR } });
  if (!cle) {
    throw Object.assign(
      new Error("Intégrateur bancaire non configuré — renseignez l'URL de l'API et la clé API en Configuration (CFG-05)"),
      { status: 422, code: "INTEGRATEUR_NON_CONFIGURE" },
    );
  }
  let cfg: any;
  try {
    cfg = JSON.parse(dechiffrer(cle.valeurChiffree));
  } catch {
    throw Object.assign(new Error("Configuration intégrateur illisible (JSON {urlApi, cleApi} attendu)"), { status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
  }
  if (!cfg?.urlApi || !cfg?.cleApi) {
    throw Object.assign(new Error("Configuration intégrateur incomplète (urlApi et cleApi requis)"), { status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
  }
  return { urlApi: String(cfg.urlApi).replace(/\/+$/, ""), cleApi: String(cfg.cleApi) };
}

async function appelIntegrateur(cfg: ConfigurationIntegrateur, chemin: string, init: RequestInit = {}) {
  let res: Response;
  try {
    res = await fetch(`${cfg.urlApi}${chemin}`, {
      ...init,
      headers: { Authorization: `Bearer ${cfg.cleApi}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
    });
  } catch (err) {
    throw Object.assign(new Error(`Intégrateur injoignable sur ${chemin} : ${(err as Error).message}`), { status: 502, code: "INTEGRATEUR_INJOIGNABLE" });
  }
  if (!res.ok) {
    throw Object.assign(new Error(`L'intégrateur a répondu ${res.status} sur ${chemin}`), { status: 502, code: "ECHEC_INTEGRATEUR" });
  }
  return res;
}

// ---------- Lecteurs de réponse tolérants (adaptation provider-agnostic, BAN-20) ----------

const listeDe = (body: any, cles: string[]): any[] => {
  for (const k of cles) if (Array.isArray(body?.[k])) return body[k];
  return Array.isArray(body) ? body : [];
};

const idCompte = (c: any): string => String(c?.id ?? c?.accountId ?? c?.account_id ?? c?.resourceId ?? "");
const ibanCompte = (c: any): string => String(c?.iban ?? c?.accountIban ?? c?.account_iban ?? "");

const fmtDate = (d: Date): string =>
  `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;

// ---------- BAN-19 : catalogue des établissements supportés ----------

export async function catalogueBanques(societeId: number) {
  const cfg = await configurationIntegrateur(societeId);
  const res = await appelIntegrateur(cfg, "/aspsps");
  const bruts = listeDe(await res.json(), ["aspsps", "institutions", "banques", "providers"]);
  const banques = bruts
    .map((b: any) => ({
      id: String(b?.id ?? b?.code ?? b?.name ?? b?.nom ?? ""),
      nom: String(b?.nom ?? b?.name ?? b?.id ?? ""),
      pays: b?.pays ?? b?.country ?? null,
    }))
    .filter((b) => b.id);
  return { banques };
}

// ---------- BAN-22 : initiation du consentement SCA ----------

export async function initierConsentement(societeId: number, banqueId: string, utilisateurId?: number, iban?: string) {
  const cfg = await configurationIntegrateur(societeId);
  const session = crypto.randomUUID(); // state token local, in-devignable
  const redirectUrl = `${urlRetourIntegrateur()}?session=${encodeURIComponent(session)}`;
  const res = await appelIntegrateur(cfg, "/auth", {
    method: "POST",
    body: JSON.stringify({ aspsp: banqueId, redirect_url: redirectUrl, state: session }),
  });
  const body: any = await res.json();
  const urlRedirection = body?.url ?? body?.auth_url ?? body?.authorization_url ?? body?.urlRedirection;
  if (!urlRedirection) {
    throw Object.assign(new Error("L'intégrateur n'a pas renvoyé d'URL de redirection SCA"), { status: 502, code: "ECHEC_INTEGRATEUR" });
  }
  const connexion = await prisma.connexionBanque.create({
    data: {
      societeId,
      banque: banqueId,
      compteIban: iban ?? "",
      consentementDu: "",
      consentementExpireLe: "",
      statut: "EN_ATTENTE_CONSENTEMENT", // BAN-22
      sessionIntegrateur: session,
      actif: true,
    },
  });
  await audit(utilisateurId, "INTEGRATEUR_SESSION_INITIEE", `banque:${banqueId} connexion:${connexion.id}`);
  return { urlRedirection: String(urlRedirection), session, connexionId: connexion.id };
}

// ---------- BAN-22 : finalisation au retour SCA (route publique, state token) ----------

export async function finaliserConsentement(code: string, session: string, utilisateurId?: number) {
  const enAttente = await prisma.connexionBanque.findFirst({
    where: { sessionIntegrateur: session, statut: "EN_ATTENTE_CONSENTEMENT" },
  });
  if (!enAttente) {
    throw Object.assign(new Error("Session de consentement introuvable ou déjà consommée"), { status: 404, code: "SESSION_INTEGRATEUR_INCONNUE" });
  }
  const cfg = await configurationIntegrateur(enAttente.societeId);
  const resSession = await appelIntegrateur(cfg, "/sessions", { method: "POST", body: JSON.stringify({ code }) });
  const bodySession: any = await resSession.json();
  let comptes = listeDe(bodySession, ["accounts", "comptes"]);
  if (comptes.length === 0) {
    // repli : les comptes se récupèrent par GET /accounts (forme EnableBanking)
    const resComptes = await appelIntegrateur(cfg, "/accounts");
    comptes = listeDe(await resComptes.json(), ["accounts", "comptes"]);
  }
  const utilisables = comptes.filter((c) => idCompte(c));
  if (utilisables.length === 0) {
    throw Object.assign(new Error("Aucun compte bancaire retourné par l'intégrateur"), { status: 422, code: "AUCUN_COMPTE_INTEGRATEUR" });
  }
  const maintenant = new Date();
  const consentementDu = fmtDate(maintenant);
  const consentementExpireLe = fmtDate(new Date(maintenant.getTime() + 90 * 86400000)); // BAN-02 : SCA 90 j
  const connexions: { id: number; compteIban: string; referenceExterne: string }[] = [];
  for (let i = 0; i < utilisables.length; i++) {
    const c = utilisables[i];
    const data = {
      compteIban: ibanCompte(c) || (i === 0 ? enAttente.compteIban : ""),
      referenceExterne: idCompte(c), // BAN-19/20 : requis pour synchroniser (RG10)
      statut: "ACTIF",
      consentementDu,
      consentementExpireLe,
      sessionIntegrateur: null, // BAN-22 : session consommée, effacée
      dernierRafraichissement: null,
      actif: true,
    };
    const row = i === 0
      ? await prisma.connexionBanque.update({ where: { id: enAttente.id }, data })
      : await prisma.connexionBanque.create({ data: { ...data, societeId: enAttente.societeId, banque: enAttente.banque } });
    connexions.push({ id: row.id, compteIban: row.compteIban, referenceExterne: row.referenceExterne ?? "" });
  }
  await audit(utilisateurId, "INTEGRATEUR_CONSENTEMENT_FINALISE", `banque:${enAttente.banque} comptes:${connexions.length}`);
  return { ok: true, connexions, consentementDu, consentementExpireLe };
}
