import crypto from "crypto";

import { prisma } from "../http/prisma";

import { dechiffrer } from "../chiffrement";

import { audit } from "./compta.service";

import { LigneCsvBancaire, persisterLignesBancaires } from "./csv-bancaire.service";
import { rattacherVirementsInternes } from "./banque.service";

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
  /** Mode « clé statique » (fournisseur générique, lots 2–3) — rétrocompatible. */
  cleApi?: string;
  /** Mode Enable Banking (lot 4) : ID d'application, utilisé comme `kid` du JWT RS256. */
  applicationId?: string;
  /** Mode Enable Banking (lot 4) : clé privée RSA au format PEM (PKCS#1/PKCS#8), chiffrée au repos. */
  clePriveePem?: string;
  /** Pays ISO 3166 alpha-2 du catalogue ASPSP (défaut « FR » en mode Enable Banking). */
  pays?: string;
  /** Type de PSU (« business » par défaut en mode Enable Banking, « personal » possible). */
  psuType?: string;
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
  if (!cfg?.urlApi) {
    throw Object.assign(new Error("Configuration intégrateur incomplète (urlApi requis)"), { status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
  }
  const urlApi = String(cfg.urlApi).replace(/\/+$/, "");
  // Lot 4 — mode Enable Banking : applicationId + clePriveePem → JWT RS256 signé à chaque appel.
  if (cfg.applicationId || cfg.clePriveePem) {
    if (!cfg.applicationId || !cfg.clePriveePem) {
      throw Object.assign(new Error("Configuration Enable Banking incomplète (applicationId ET clePriveePem requis)"), { status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
    }
    try {
      crypto.createPrivateKey(String(cfg.clePriveePem)); // valide le PEM RSA (PKCS#1/PKCS#8)
    } catch {
      throw Object.assign(new Error("Clé privée Enable Banking illisible (PEM RSA attendu — fichier <application-id>.pem téléchargé lors de l'enregistrement de l'application)"), { status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
    }
    return {
      urlApi,
      applicationId: String(cfg.applicationId),
      clePriveePem: String(cfg.clePriveePem),
      pays: String(cfg.pays ?? "FR").toUpperCase(),
      psuType: String(cfg.psuType ?? "business"),
    };
  }
  // Mode « clé statique » (fournisseur générique, lots 2–3) — inchangé.
  if (!cfg?.cleApi) {
    throw Object.assign(new Error("Configuration intégrateur incomplète (urlApi et cleApi requis, ou applicationId + clePriveePem pour Enable Banking)"), { status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
  }
  return { urlApi, cleApi: String(cfg.cleApi) };
}

// ---------- Lot 4 : authentification Enable Banking par JWT RS256 ----------

const b64url = (data: Buffer | string): string =>
  Buffer.from(data).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/**
 * JWT RS256 exigé par l'API Enable Banking (quick-start « Creating JWT for API
 * authorisation », API reference « JWT format and signature ») : header
 * {typ:"JWT", alg:"RS256", kid: applicationId}, payload {iss:"enablebanking.com",
 * aud:"api.enablebanking.com", iat, exp: iat+3600}, signé RSASSA-PKCS1-v1_5/SHA-256
 * avec la clé privée PEM de l'application. Régénéré à chaque appel (TTL 1 h).
 */
export function jwtEnableBanking(applicationId: string, clePriveePem: string, maintenant: number = Date.now()): string {
  const iat = Math.floor(maintenant / 1000);
  const header = b64url(JSON.stringify({ typ: "JWT", alg: "RS256", kid: applicationId }));
  const payload = b64url(JSON.stringify({ iss: "enablebanking.com", aud: "api.enablebanking.com", iat, exp: iat + 3600 }));
  const data = `${header}.${payload}`;
  let signature: Buffer;
  try {
    signature = crypto.sign("RSA-SHA256", Buffer.from(data), crypto.createPrivateKey(clePriveePem));
  } catch {
    throw Object.assign(new Error("Clé privée Enable Banking illisible (PEM RSA attendu)"), { status: 422, code: "INTEGRATEUR_CONFIG_INVALIDE" });
  }
  return `${data}.${b64url(signature)}`;
}

async function appelIntegrateur(cfg: ConfigurationIntegrateur, chemin: string, init: RequestInit = {}) {
  let res: Response;
  try {
    // Enable Banking : JWT RS256 frais à chaque appel ; fournisseur générique : clé statique.
    const authorization = cfg.applicationId && cfg.clePriveePem
      ? `Bearer ${jwtEnableBanking(cfg.applicationId, cfg.clePriveePem)}`
      : `Bearer ${cfg.cleApi}`;
    res = await fetch(`${cfg.urlApi}${chemin}`, {
      ...init,
      headers: { Authorization: authorization, "Content-Type": "application/json", ...(init.headers ?? {}) },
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

/** Identifiant du compte chez l'intégrateur. Enable Banking : `uid` (les appels
 *  suivants se font sur /accounts/{uid}/...) ; `account_id` n'est retenu que s'il
 *  est une chaîne (chez Enable Banking c'est un objet {iban, other}). */
const idCompte = (c: any): string => {
  const candidats = [c?.uid, c?.id, c?.accountId, c?.resourceId, typeof c?.account_id === "string" ? c.account_id : undefined];
  for (const v of candidats) {
    if (typeof v === "string" && v.trim()) return v.trim();
    if (typeof v === "number" && Number.isFinite(v)) return String(v);
  }
  return "";
};

/** IBAN du compte. Enable Banking : `account_id.iban` (objet AccountIdentification). */
const ibanCompte = (c: any): string => {
  const direct = c?.iban ?? c?.accountIban ?? c?.account_iban;
  if (typeof direct === "string" && direct.trim()) return direct.trim();
  const aid = c?.account_id;
  if (typeof aid === "string" && aid.trim()) return aid.trim();
  if (aid && typeof aid === "object" && typeof aid.iban === "string" && aid.iban.trim()) return aid.iban.trim();
  return "";
};

const fmtDate = (d: Date): string =>
  `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;

// ---------- BAN-19 : catalogue des établissements supportés ----------

export async function catalogueBanques(societeId: number) {
  const cfg = await configurationIntegrateur(societeId);
  return catalogueAvecCfg(cfg);
}

async function catalogueAvecCfg(cfg: ConfigurationIntegrateur) {
  // Enable Banking exige le paramètre country (ISO 3166 alpha-2) sur GET /aspsps.
  const chemin = `/aspsps${cfg.pays ? `?country=${encodeURIComponent(cfg.pays)}` : ""}`;
  const res = await appelIntegrateur(cfg, chemin);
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
  let corps: any;
  if (cfg.applicationId && cfg.clePriveePem) {
    // Lot 4 — format réel Enable Banking : aspsp {name, country} résolu dans le
    // catalogue, access.valid_until (90 j, BAN-02), psu_type, state. L'URL de retour
    // ne porte AUCUNE query string : elle doit matcher exactement l'URL whitelistée
    // dans le Control Panel ; le state est retourné dans la query string du retour.
    const catalogue = await catalogueAvecCfg(cfg);
    const trouve = catalogue.banques.find((b) => b.id === banqueId || b.nom.trim().toLowerCase() === banqueId.trim().toLowerCase());
    if (!trouve) {
      throw Object.assign(
        new Error(`Établissement « ${banqueId} » introuvable dans le catalogue de l'intégrateur (pays ${cfg.pays ?? "FR"})`),
        { status: 422, code: "BANQUE_INTEGRATEUR_INCONNUE" },
      );
    }
    corps = {
      access: { valid_until: new Date(Date.now() + 90 * 86400000).toISOString() }, // BAN-02 : SCA 90 j
      aspsp: { name: trouve.nom, country: trouve.pays ?? cfg.pays ?? "FR" },
      state: session,
      redirect_url: urlRetourIntegrateur(),
      psu_type: cfg.psuType ?? "business",
    };
  } else {
    // Fournisseur générique (lots 2–3) — comportement inchangé.
    const redirectUrl = `${urlRetourIntegrateur()}?session=${encodeURIComponent(session)}`;
    corps = { aspsp: banqueId, redirect_url: redirectUrl, state: session };
  }
  const res = await appelIntegrateur(cfg, "/auth", {
    method: "POST",
    body: JSON.stringify(corps),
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
    // repli : les comptes se récupèrent par GET /accounts (fournisseurs génériques).
    // Enable Banking retourne les comptes directement dans POST /sessions et n'expose
    // pas de GET /accounts : un 404 y est normal et ne doit pas masquer le vrai message.
    try {
      const resComptes = await appelIntegrateur(cfg, "/accounts");
      comptes = listeDe(await resComptes.json(), ["accounts", "comptes"]);
    } catch {
      comptes = [];
    }
  }
  const utilisables = comptes.filter((c) => idCompte(c));
  if (utilisables.length === 0) {
    throw Object.assign(new Error("Aucun compte bancaire retourné par l'intégrateur"), { status: 422, code: "AUCUN_COMPTE_INTEGRATEUR" });
  }
  const maintenant = new Date();
  const consentementDu = fmtDate(maintenant);
  // BAN-02 : SCA 90 j. Enable Banking retourne access.valid_until dans POST /sessions :
  // on privilégie le consentement réel accordé, repli sur +90 j si absent/illisible.
  const validUntilBrut = String(bodySession?.access?.valid_until ?? bodySession?.valid_until ?? "");
  const validUntil = validUntilBrut ? new Date(validUntilBrut.replace(/(\.\d{3})\d+/, "$1")) : null;
  const consentementExpireLe = validUntil && !Number.isNaN(validUntil.getTime())
    ? fmtDate(validUntil)
    : fmtDate(new Date(maintenant.getTime() + 90 * 86400000));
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

// ---------- Lot 3 : synchronisation des écritures via l'intégrateur (RG10, BAN-16/18, BAN-07) ----------

/**
 * Normalise une transaction de l'intégrateur vers LigneCsvBancaire (même cible que le
 * connecteur Studio — persisterLignesBancaires réutilise l'anti-doublon BAN-16).
 * Tolérant sur les formes (bookingDate/valueDate/date, amount/montant, indicator/side)
 * et, depuis le lot 4, sur le snake_case de l'API Enable Banking (booking_date,
 * transaction_amount {amount, currency}, credit_debit_indicator, remittance_information,
 * entry_reference, creditor/debtor {name}).
 * Retourne null si la date est illisible ou hors de l'année demandée (BAN-18).
 * Exportée pour tests unitaires (la contrepartie n'est pas persistée dans FluxBancaire).
 */
export function normaliserTransactionIntegrateur(tx: any, ibanConnexion: string, annee?: number): LigneCsvBancaire | null {
  // Lot 4 : lecteurs snake_case de l'API Enable Banking en priorité, formes des
  // lots 2–3 conservées en repli (booking_date/bookingDate, etc.).
  const rawDate = String(tx?.booking_date ?? tx?.bookingDate ?? tx?.value_date ?? tx?.valueDate ?? tx?.transaction_date ?? tx?.date ?? tx?.entryDate ?? "");
  let date = "";
  const mIso = rawDate.match(/^(\d{4})-(\d{2})-(\d{2})/);
  const mFr = rawDate.match(/^(\d{2})\/(\d{2})\/(\d{4})/);
  if (mIso) date = `${mIso[3]}/${mIso[2]}/${mIso[1]}`; // AAAA-MM-JJ → JJ/MM/AAAA
  else if (mFr) date = `${mFr[1]}/${mFr[2]}/${mFr[3]}`;
  else return null;
  if (annee && !date.endsWith(`/${annee}`)) return null; // BAN-18 : filtre année aussi côté app
  // Enable Banking : transaction_amount = {amount: "123.45", currency: "EUR"} (chaîne).
  const brutBrut = tx?.transaction_amount ?? tx?.transactionAmount ?? tx?.montant ?? tx?.amount ?? 0;
  const brut = Number(brutBrut && typeof brutBrut === "object" ? (brutBrut.amount ?? brutBrut.value ?? 0) : brutBrut);
  const sens = String(tx?.credit_debit_indicator ?? tx?.creditDebitIndicator ?? tx?.side ?? tx?.sens ?? "").toUpperCase();
  // Convention PCG du projet : montant signé, négatif = débit. CRDT/CREDIT → positif, DBIT/DEBIT → négatif.
  const montant =
    sens.startsWith("CRDT") || sens === "CREDIT" || sens === "C"
      ? Math.abs(brut)
      : sens.startsWith("DBIT") || sens === "DEBIT" || sens === "D"
        ? -Math.abs(brut)
        : brut; // déjà signé par le fournisseur
  const reference = tx?.entry_reference ?? tx?.transaction_id ?? tx?.id ?? tx?.transactionId ?? tx?.reference ?? tx?.reference_number ?? null;
  // Libellé : remittance_information Enable Banking est une liste de lignes non structurées.
  const remittance = tx?.remittance_information ?? tx?.remittanceInformation;
  const libelleRemittance = Array.isArray(remittance)
    ? remittance.filter((l: any) => typeof l === "string" && l.trim()).join(" ").trim()
    : typeof remittance === "string"
      ? remittance
      : "";
  const libelle = libelleRemittance || String(tx?.label ?? tx?.description ?? tx?.libelle ?? tx?.bank_transaction_code?.description ?? "") || "Opération bancaire";
  // Contrepartie Enable Banking : creditor/debtor {name} — côté opposé au titulaire
  // (DBIT = argent qui sort → le créditeur est la contrepartie ; CRDT → le débiteur).
  const partieEB = sens.startsWith("DBIT") || sens === "DEBIT" || sens === "D" ? tx?.creditor : tx?.debtor;
  const contrepartieEB = partieEB && typeof partieEB?.name === "string" && partieEB.name.trim() ? partieEB.name.trim() : null;
  return {
    reference: reference ? String(reference) : null,
    date,
    libelle,
    montant,
    iban: String(tx?.iban ?? tx?.accountIban ?? tx?.account_iban ?? ibanConnexion),
    pieceNom: null,
    contrepartie: tx?.counterpartyName ?? tx?.debtorName ?? tx?.creditorName ?? tx?.contrepartie ?? contrepartieEB ?? null,
  };
}

/**
 * Synchronise les écritures d'une connexion intégrateur (RG10 : referenceExterne requis,
 * connexion ACTIF) : GET /accounts/{referenceExterne}/transactions → normalisation →
 * persisterLignesBancaires (anti-doublon BAN-16) → rattacherVirementsInternes (BAN-07).
 * Filtre année BAN-18 passé à l'intégrateur (date_from/date_to) ET appliqué côté app.
 */
export async function synchroniserViaIntegrateur(
  societeId: number,
  connexionId: number,
  utilisateurId?: number,
  annee?: number,
) {
  const connexion = await prisma.connexionBanque.findFirst({ where: { id: connexionId, societeId } });
  if (!connexion) {
    throw Object.assign(new Error("Connexion bancaire introuvable"), { status: 404, code: "CONNEXION_INCONNUE" });
  }
  // RG10 : une connexion intégrateur n'est synchronisable que si referenceExterne est renseigné
  if (!connexion.referenceExterne) {
    throw Object.assign(
      new Error("Connexion sans referenceExterne — finalisez d'abord le consentement SCA via l'intégrateur (BAN-22) ou utilisez le connecteur natif de la banque"),
      { status: 422, code: "SYNCHRO_SANS_REFERENCE_EXTERNE" },
    );
  }
  if (connexion.statut !== "ACTIF") {
    throw Object.assign(
      new Error(`Connexion non active (statut ${connexion.statut}) — renouvelez le consentement SCA (BAN-02)`),
      { status: 422, code: "CONNEXION_NON_ACTIVE" },
    );
  }
  const cfg = await configurationIntegrateur(societeId);
  // BAN-18 : filtre année passé à l'intégrateur (date_from/date_to). Pagination
  // Enable Banking par continuation_key (query string), bornée à 20 pages et protégée
  // contre les boucles (clé répétée) — une synchro interactive ne doit pas tourner
  // indéfiniment sur un ASPSP qui pagine très petit.
  const MAX_PAGES = 20;
  const brutes: any[] = [];
  const clesVues = new Set<string>();
  let continuation: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const params = new URLSearchParams();
    if (annee) {
      params.set("date_from", `${annee}-01-01`);
      params.set("date_to", `${annee}-12-31`);
    }
    if (continuation) params.set("continuation_key", continuation);
    const query = params.toString() ? `?${params.toString()}` : "";
    const res = await appelIntegrateur(cfg, `/accounts/${encodeURIComponent(connexion.referenceExterne)}/transactions${query}`);
    const body: any = await res.json();
    brutes.push(...listeDe(body, ["transactions", "entries", "items", "operations"]));
    const suivante = body?.continuation_key ?? body?.continuationKey ?? null;
    if (typeof suivante !== "string" || !suivante || clesVues.has(suivante)) break;
    clesVues.add(suivante);
    continuation = suivante;
  }
  const lignes: LigneCsvBancaire[] = [];
  for (const tx of brutes) {
    const n = normaliserTransactionIntegrateur(tx, connexion.compteIban, annee);
    if (n) lignes.push(n);
  }
  const { importes, doublons, dejaEnComptabilite, ids } = await persisterLignesBancaires(societeId, lignes);
  const virementsInternes = await rattacherVirementsInternes(societeId, ids);
  await prisma.connexionBanque.update({ where: { id: connexion.id }, data: { dernierRafraichissement: fmtDate(new Date()) } });
  await audit(
    utilisateurId,
    "SYNCHRO_BANQUE",
    `mode:INTEGRATEUR banque:${connexion.banque} connexion:${connexion.id} annee:${annee ?? "toutes"} importes:${importes} doublons:${doublons} dejaEnComptabilite:${dejaEnComptabilite} virementsInternes:${virementsInternes}`,
  );
  return {
    mode: "INTEGRATEUR",
    connexionId: connexion.id,
    banque: connexion.banque,
    annee: annee ?? null,
    transactions: lignes.length,
    importes,
    doublons,
    dejaEnComptabilite,
    virementsInternes,
  };
}
