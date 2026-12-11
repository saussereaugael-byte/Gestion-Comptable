import crypto from "crypto";

import { PrismaClient } from "@prisma/client";

import { chiffrer, dechiffrer } from "../chiffrement";

import { audit } from "./compta.service";

import { normaliserTiers } from "./affectation.service";

import { LigneCsvBancaire, persisterLignesBancaires } from "./csv-bancaire.service";
import { rattacherVirementsInternes } from "./banque.service";
import { lireCleIA } from "./ia.service";

const prisma = new PrismaClient();

/**
 * Connecteurs bancaires natifs Qonto / Shine (BAN-01/02/03/10).
 * Identifiants stockés CHIFFRÉS au repos (cleApi, service BANQUE_<FOURNISSEUR>,
 * AES-256-GCM via chiffrement.ts — CFG-06), jamais journalisés ni renvoyés.
 * Les appels réseau passent par fetch (mockable en test) : aucun identifiant
 * réel n'est requis pour les tests.
 */

export const FOURNISSEURS = [
  { id: "QONTO", nom: "Qonto", champs: ["apiKey", "secretKey"] },
  { id: "SHINE", nom: "Shine", champs: ["clientId", "clientSecret"] },
] as const;

export type FournisseurId = (typeof FOURNISSEURS)[number]["id"];

export function fournisseurValide(id: string): id is FournisseurId {
  return (FOURNISSEURS as readonly { id: string }[]).some((f) => f.id === id.toUpperCase());
}

const serviceCle = (f: string) => `BANQUE_${f.toUpperCase()}`;

export async function listerFournisseurs(societeId: number) {
  const cles = await prisma.cleApi.findMany({ where: { societeId, service: { startsWith: "BANQUE_" } }, select: { service: true } });
  return {
    fournisseurs: FOURNISSEURS.map((f) => ({
      id: f.id,
      nom: f.nom,
      champsRequis: f.champs,
      connecte: cles.some((c) => c.service === serviceCle(f.id)),
    })),
  };
}

export async function enregistrerIdentifiants(societeId: number, fournisseur: string, identifiants: Record<string, string>, utilisateurId?: number) {
  const f = fournisseurValide(fournisseur) ? fournisseur.toUpperCase() : null;
  if (!f) throw Object.assign(new Error("Fournisseur inconnu"), { status: 404 });
  const def = FOURNISSEURS.find((x) => x.id === f)!;
  const manquants = def.champs.filter((c) => !identifiants?.[c] || !String(identifiants[c]).trim());
  if (manquants.length > 0) throw Object.assign(new Error(`Identifiants manquants : ${manquants.join(", ")}`), { status: 400 });
  const valeur = chiffrer(JSON.stringify(identifiants));
  await prisma.cleApi.upsert({
    where: { societeId_service: { societeId, service: serviceCle(f) } },
    update: { valeurChiffree: valeur },
    create: { societeId, service: serviceCle(f), valeurChiffree: valeur },
  });
  await audit(utilisateurId, "IDENTIFIANTS_BANQUE", `fournisseur:${f}`);
  return { ok: true, fournisseur: f };
}

export async function supprimerIdentifiants(societeId: number, fournisseur: string, utilisateurId?: number) {
  if (!fournisseurValide(fournisseur)) throw Object.assign(new Error("Fournisseur inconnu"), { status: 404 });
  const service = serviceCle(fournisseur.toUpperCase());
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service } });
  if (!cle) throw Object.assign(new Error("Aucune connexion enregistrée pour ce fournisseur"), { status: 404 });
  await prisma.cleApi.delete({ where: { id: cle.id } });
  const state = await prisma.cleApi.findFirst({ where: { societeId, service: SERVICE_OAUTH_STATE } });
  if (state) await prisma.cleApi.delete({ where: { id: state.id } });
  await audit(utilisateurId, "SUPPRESSION_BANQUE", `fournisseur:${fournisseur.toUpperCase()}`);
  return { ok: true };
}

async function identifiantsDe(societeId: number, fournisseur: string): Promise<Record<string, string>> {
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: serviceCle(fournisseur) } });
  if (!cle) throw Object.assign(new Error(`Aucun identifiant enregistré pour ${fournisseur} — renseignez-les en Configuration ou lancez la connexion par redirection OAuth`), { status: 422 });
  return JSON.parse(dechiffrer(cle.valeurChiffree));
}

// ---------- Qonto (API 2.0, auth par clé) ----------

async function qontoFetch(path: string, id: Record<string, string>, init: RequestInit = {}) {
  const res = await fetch(`https://api.qonto.com/2.0/${path}`, {
    ...init,
    headers: { Authorization: `Bearer ${id.apiKey}`, "Content-Type": "application/json", ...(init.headers ?? {}) },
  });
  return res;
}

async function testerQonto(societeId: number) {
  const id = await identifiantsDe(societeId, "QONTO");
  const res = await qontoFetch("organizations", id);
  if (!res.ok) throw Object.assign(new Error(`Qonto a répondu ${res.status}`), { status: res.status });
  return { ok: true, fournisseur: "QONTO" };
}

async function synchroniserQonto(societeId: number, utilisateurId?: number) {
  const id = await identifiantsDe(societeId, "QONTO");
  const resComptes = await qontoFetch("bank_accounts", id);
  if (!resComptes.ok) throw Object.assign(new Error(`Qonto bank_accounts a répondu ${resComptes.status}`), { status: resComptes.status });
  const comptes = ((await resComptes.json()) as any).bank_accounts ?? [];
  let importes = 0;
  let doublons = 0;
  for (const compte of comptes) {
    const resTx = await qontoFetch(`transactions?bank_account_id=${compte.id}`, id);
    if (!resTx.ok) continue;
    const txs = ((await resTx.json()) as any).transactions ?? [];
    for (const tx of txs) {
      const reference = String(tx.id);
      const existe = await prisma.fluxBancaire.findFirst({ where: { societeId, reference } });
      if (existe) { doublons++; continue; }
      const montant = (Number(tx.amount_cents) / 100); // signé : négatif = débit
      const d = new Date(tx.emitted_at);
      const date = `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;
      await prisma.fluxBancaire.create({
        data: {
          societeId,
          compteIban: String(tx.iban ?? compte.iban ?? ""),
          date,
          libelle: String(tx.label ?? ""),
          montant,
          reference,
          statut: "A_AFFECTER",
          tiers: normaliserTiers(String(tx.label ?? "")),
        },
      });
      importes++;
    }
  }
  await audit(utilisateurId, "SYNCHRO_BANQUE", `fournisseur:QONTO importes:${importes} doublons:${doublons}`);
  return { fournisseur: "QONTO", importes, doublons, comptes: comptes.length };
}

// ---------- Shine (OAuth2 : redirection authorization_code, repli client_credentials) ----------

const SHINE_OAUTH_BASE = "https://api.shine.fr/v2/authentication/oauth2";
const SERVICE_OAUTH_STATE = "BANQUE_SHINE_OAUTH";
const DUREE_STATE_OAUTH_MS = 10 * 60 * 1000;

function shineRedirectUri(): string {
  return (
    process.env.SHINE_OAUTH_REDIRECT_URI ??
    `http://localhost:${process.env.PORT ?? "5060"}/api/v1/connexions-bancaires/SHINE/oauth/callback`
  ).trim();
}

function shineClientId(id: Record<string, string>): string {
  return (id.clientId ?? process.env.SHINE_CLIENT_ID ?? "").trim();
}

function shineClientSecret(id: Record<string, string>): string {
  return (id.clientSecret ?? process.env.SHINE_CLIENT_SECRET ?? "").trim();
}

/** Lance la redirection vers Shine : renvoie l'URL d'autorisation (l'utilisateur s'y authentifie et consent chez Shine). */
export async function shineOauthAutorisation(societeId: number, utilisateurId?: number): Promise<{ url: string }> {
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: serviceCle("SHINE") } });
  const id = cle ? (JSON.parse(dechiffrer(cle.valeurChiffree)) as Record<string, string>) : {};
  const clientId = shineClientId(id);
  if (!clientId) throw Object.assign(new Error("Client ID Shine requis (Configuration ou SHINE_CLIENT_ID)"), { status: 422 });
  const state = crypto.randomBytes(24).toString("hex");
  const valeur = chiffrer(JSON.stringify({ state, expireLe: Date.now() + DUREE_STATE_OAUTH_MS }));
  await prisma.cleApi.upsert({
    where: { societeId_service: { societeId, service: SERVICE_OAUTH_STATE } },
    update: { valeurChiffree: valeur },
    create: { societeId, service: SERVICE_OAUTH_STATE, valeurChiffree: valeur },
  });
  const url =
    `${SHINE_OAUTH_BASE}/authorize?` +
    new URLSearchParams({ response_type: "code", client_id: clientId, redirect_uri: shineRedirectUri(), state }).toString();
  await audit(utilisateurId, "OAUTH_BANQUE_AUTORISATION", "fournisseur:SHINE");
  return { url };
}

/** Callback Shine : échange le code d'autorisation contre un token d'accès, stocké chiffré (CleApi BANQUE_SHINE). */
export async function shineOauthCallback(code: string, state: string, utilisateurId?: number) {
  if (!code || !state) throw Object.assign(new Error("Paramètres code et state requis"), { status: 400 });
  const lignes = await prisma.cleApi.findMany({ where: { service: SERVICE_OAUTH_STATE } });
  let cible: { cleId: number; societeId: number; expireLe: number } | null = null;
  for (const l of lignes) {
    try {
      const v = JSON.parse(dechiffrer(l.valeurChiffree)) as any;
      if (v?.state === state) {
        cible = { cleId: l.id, societeId: l.societeId, expireLe: Number(v.expireLe ?? 0) };
        break;
      }
    } catch {
      // entrée illisible : ignorée
    }
  }
  if (!cible || cible.expireLe < Date.now()) throw Object.assign(new Error("state inconnu ou expiré — relancer la connexion Shine"), { status: 400 });
  await prisma.cleApi.delete({ where: { id: cible.cleId } });
  const existant = await prisma.cleApi.findFirst({ where: { societeId: cible.societeId, service: serviceCle("SHINE") } });
  const precedent = existant ? (JSON.parse(dechiffrer(existant.valeurChiffree)) as Record<string, string>) : {};
  const clientId = shineClientId(precedent);
  const clientSecret = shineClientSecret(precedent);
  if (!clientId) throw Object.assign(new Error("Client ID Shine requis (Configuration ou SHINE_CLIENT_ID)"), { status: 422 });
  const res = await fetch(`${SHINE_OAUTH_BASE}/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "authorization_code",
      code,
      redirect_uri: shineRedirectUri(),
      client_id: clientId,
      ...(clientSecret ? { client_secret: clientSecret } : {}),
    }),
  });
  if (!res.ok) throw Object.assign(new Error(`Shine oauth/token (authorization_code) a répondu ${res.status}`), { status: res.status });
  const body = (await res.json()) as any;
  if (!body.access_token) throw Object.assign(new Error("Shine n'a pas renvoyé d'access_token"), { status: 502 });
  const maj: Record<string, string> = {
    clientId,
    clientSecret,
    accessToken: String(body.access_token),
    refreshToken: body.refresh_token ? String(body.refresh_token) : "",
    expireLe: body.expires_in ? String(Date.now() + Number(body.expires_in) * 1000) : "",
  };
  const valeur = chiffrer(JSON.stringify(maj));
  await prisma.cleApi.upsert({
    where: { societeId_service: { societeId: cible.societeId, service: serviceCle("SHINE") } },
    update: { valeurChiffree: valeur },
    create: { societeId: cible.societeId, service: serviceCle("SHINE"), valeurChiffree: valeur },
  });
  await audit(utilisateurId, "OAUTH_BANQUE_CALLBACK", `fournisseur:SHINE societe:${cible.societeId}`);
  return { ok: true, fournisseur: "SHINE" };
}

/** Token Shine : access_token valide, sinon refresh_token, sinon repli client_credentials. */
async function shineToken(societeId: number, id: Record<string, string>): Promise<string> {
  const expireLe = Number(id.expireLe ?? 0);
  if (id.accessToken && (!expireLe || expireLe - 60_000 > Date.now())) return id.accessToken;
  if (id.refreshToken) {
    const res = await fetch(`${SHINE_OAUTH_BASE}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: id.refreshToken,
        client_id: shineClientId(id),
        ...(shineClientSecret(id) ? { client_secret: shineClientSecret(id) } : {}),
      }),
    });
    if (res.ok) {
      const body = (await res.json()) as any;
      if (body.access_token) {
        const maj: Record<string, string> = {
          ...id,
          accessToken: String(body.access_token),
          refreshToken: body.refresh_token ? String(body.refresh_token) : id.refreshToken,
          expireLe: body.expires_in ? String(Date.now() + Number(body.expires_in) * 1000) : id.expireLe,
        };
        const cle = await prisma.cleApi.findFirst({ where: { societeId, service: serviceCle("SHINE") } });
        if (cle) await prisma.cleApi.update({ where: { id: cle.id }, data: { valeurChiffree: chiffrer(JSON.stringify(maj)) } });
        return String(body.access_token);
      }
    }
  }
  if (shineClientId(id) && shineClientSecret(id)) {
    const res = await fetch(`${SHINE_OAUTH_BASE}/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "client_credentials", client_id: shineClientId(id), client_secret: shineClientSecret(id) }),
    });
    if (!res.ok) throw Object.assign(new Error(`Shine oauth/token a répondu ${res.status}`), { status: res.status });
    return ((await res.json()) as any).access_token;
  }
  throw Object.assign(new Error("Aucun token Shine valide — lancer la connexion par redirection OAuth (« Se connecter à Shine »)"), { status: 422 });
}

async function shineFetch(token: string, path: string) {
  return fetch(`https://public.api.shine.fr/${path}`, { headers: { Authorization: `Bearer ${token}` } });
}

async function testerShine(societeId: number) {
  const id = await identifiantsDe(societeId, "SHINE");
  const token = await shineToken(societeId, id);
  const res = await shineFetch(token, "me");
  if (!res.ok) throw Object.assign(new Error(`Shine me a répondu ${res.status}`), { status: res.status });
  return { ok: true, fournisseur: "SHINE" };
}

async function synchroniserShine(societeId: number, utilisateurId?: number, annee?: number) {
  const id = await identifiantsDe(societeId, "SHINE");
  const token = await shineToken(societeId, id);
  const resComptes = await shineFetch(token, "accounts");
  if (!resComptes.ok) throw Object.assign(new Error(`Shine accounts a répondu ${resComptes.status}`), { status: resComptes.status });
  const comptes = (await resComptes.json()) as any[];
  let importes = 0;
  let doublons = 0;
  for (const compte of comptes) {
    const resTx = await shineFetch(token, `accounts/${compte.id}/transactions`);
    if (!resTx.ok) continue;
    const txs = (await resTx.json()) as any[];
    for (const tx of txs) {
      if (annee && !String(tx.date ?? "").startsWith(String(annee))) continue; // BAN-18 : seule l'année sélectionnée est chargée
      const reference = String(tx.id);
      const existe = await prisma.fluxBancaire.findFirst({ where: { societeId, reference } });
      if (existe) { doublons++; continue; }
      const [a, m, j] = String(tx.date).split("-"); // AAAA-MM-JJ → JJ/MM/AAAA
      const date = `${j}/${m}/${a}`;
      await prisma.fluxBancaire.create({
        data: {
          societeId,
          compteIban: String(tx.iban ?? compte.iban ?? ""),
          date,
          libelle: String(tx.description ?? ""),
          montant: Number(tx.amount), // signé : négatif = débit
          reference,
          statut: "A_AFFECTER",
          tiers: normaliserTiers(String(tx.description ?? "")),
        },
      });
      importes++;
    }
  }
  await audit(utilisateurId, "SYNCHRO_BANQUE", `fournisseur:SHINE mode:DIRECT importes:${importes} doublons:${doublons} annee:${annee ?? "toutes"}`);
  return { fournisseur: "SHINE", mode: "DIRECT", annee: annee ?? null, importes, doublons, comptes: comptes.length };
}

// ---------- Repli IA : connecteur Studio Shine (BAN-17) ----------

/**
 * BAN-17 : chargement IA via le connecteur Shine présent sur Mistral Studio
 * (ex. « shine_4aaf », outils setting_list_accounts + bank_list_bank_lines),
 * qui permet de rapatrier les écritures (bank lines) d'une année donnée.
 * Appel via la passerelle des connecteurs Studio (STUDIO_CONNECTORS_URL, mockable
 * en test) ; le connecteur est identifié par CONNECTEUR_STUDIO_SHINE (désactivé
 * si absent). La passerelle s'authentifie avec la clé API IA (service "IA")
 * ou STUDIO_API_KEY.
 */

export function connecteurStudioShineId(): string | null {
  const id = process.env.CONNECTEUR_STUDIO_SHINE ?? "";
  return id.trim() ? id.trim() : null;
}

async function studioApiKey(societeId: number): Promise<string> {
  const env = (process.env.STUDIO_API_KEY ?? "").trim();
  if (env) return env;
  return (await lireCleIA(societeId))?.apiKey ?? "";
}

async function studioFetch(societeId: number, connecteur: string, outil: string, body: Record<string, unknown>) {
  const base = (process.env.STUDIO_CONNECTORS_URL ?? "https://api.mistral.ai/v1/connectors").replace(/\/$/, "");
  const apiKey = await studioApiKey(societeId);
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  try {
    // Throttle : le gateway renvoie 429 si on enchaîne les appels trop vite (scan multi-années).
    await new Promise((r) => setTimeout(r, Number(process.env.STUDIO_FETCH_DELAY_MS ?? 300)));
    // Le gateway MCP attend { "arguments": {...} } (body à plat = arguments manquants côté tool).
    return await fetch(`${base}/${connecteur}/tools/${outil}/call`, {
      method: "POST",
      headers,
      body: JSON.stringify({ arguments: body }),
    });
  } catch (err) {
    // Erreur réseau (fetch failed) → erreur structurée explicite au lieu d'un 422 opaque
    throw Object.assign(
      new Error(`Passerelle des connecteurs Studio injoignable (${(err as Error).message}) — vérifier STUDIO_CONNECTORS_URL et l'accès réseau depuis le serveur`),
      { status: 503 }
    );
  }
}

/**
 * Extrait le vrai payload d'une réponse du gateway MCP : structuredContent,
 * ou content[0].text (JSON sérialisé). Lève une erreur si isError=true
 * (le gateway renvoie HTTP 200 même en cas d'erreur tool).
 */
function payloadStudio(body: any): any {
  const meta = body?.metadata?.mcp_meta;
  if (meta?.isError) {
    const msg = Array.isArray(body?.content) ? body.content.map((c: any) => c?.text ?? "").join(" ") : "erreur inconnue";
    throw Object.assign(new Error(`Connecteur Studio : ${msg}`), { status: 502 });
  }
  if (meta?.structuredContent) return meta.structuredContent;
  if (Array.isArray(body?.content) && body.content[0]?.type === "text") {
    try { return JSON.parse(body.content[0].text); } catch { /* retombe sur body */ }
  }
  return body;
}

/** Comptes bancaires du connecteur Studio : env CONNECTEUR_STUDIO_SHINE_ACCOUNT, sinon découverte via setting_list_accounts (filtré isBankAccount côté client, paginé). */
async function comptesBancairesStudio(societeId: number, connecteur: string): Promise<string[]> {
  const accountEnv = (process.env.CONNECTEUR_STUDIO_SHINE_ACCOUNT ?? "").trim();
  if (accountEnv) return [accountEnv];
  try {
    const ids: string[] = [];
    let page = 1;
    for (;;) {
      const res = await studioFetch(societeId, connecteur, "setting_list_accounts", { is_bank_account: true, page_size: 100, page });
      if (!res.ok) return [""]; // repli : appel tel quel (account_id vide), comme en MVP
      const body = payloadStudio(await res.json());
      const comptes: any[] = body?.accounts ?? body?.result?.accounts ?? [];
      for (const c of comptes) {
        if (c?.isBankAccount === true) {
          const id = String(c?.id ?? c?.account_id ?? "");
          if (id) ids.push(id);
        }
      }
      const pageCount = Number(body?.pageCount ?? 1);
      if (page >= pageCount) break;
      page++;
    }
    return ids.length > 0 ? ids : [""];
  } catch {
    return [""];
  }
}

/**
 * Liste toutes les bank lines d'un compte bancaire Studio pour une plage de dates
 * (le tool ne renvoie qu'une année à la fois : sans max_entry_date, la période
 * par défaut est l'année de min_entry_date, et sans min, l'année en cours).
 */
async function listerBankLinesStudio(
  societeId: number,
  connecteur: string,
  accountId: string,
  minDate: string,
  maxDate: string
): Promise<any[]> {
  const brut: any[] = [];
  // is_reconciled=false ET true : on importe tout l'historique (les réconciliées aussi),
  // le dédoublonnage se fait par référence côté persistance.
  for (const isReconciled of [false, true]) {
    let page = 1;
    for (;;) {
      const res = await studioFetch(societeId, connecteur, "bank_list_bank_lines", {
        account_id: accountId,
        min_entry_date: minDate,
        max_entry_date: maxDate,
        page,
        page_size: 1000,
        status: null, // booked + pending
        is_reconciled: isReconciled,
      });
      if (!res.ok) throw Object.assign(new Error(`Connecteur Studio ${connecteur} a répond ${res.status}`), { status: res.status });
      const body = payloadStudio(await res.json());
      const lignes: any[] = body.bankLines ?? body.bank_lines ?? body.result?.bank_lines ?? [];
      brut.push(...lignes);
      const pageCount = Number(body.pageCount ?? 1);
      if (lignes.length === 0 || page >= pageCount) break;
      page++;
    }
  }
  return brut;
}

/** Normalise une bank line Studio (camelCase : entryDate/amount+side) vers LigneCsvBancaire (JJ/MM/AAAA, montant signé). */
function normaliserLigneStudio(l: any, anneeFiltre?: number): LigneCsvBancaire | null {
  const rawDate = String(l.entryDate ?? l.entry_date ?? l.date ?? "");
  const aaaa = rawDate.slice(0, 4);
  if (anneeFiltre && aaaa !== String(anneeFiltre)) return null; // BAN-18 : filtre année aussi côté app
  const [a, m, j] = rawDate.split("-"); // AAAA-MM-JJ → JJ/MM/AAAA
  const montantBrut = Number(l.amount);
  // Convention connecteur Studio (Billy) : side "debit" = ENTRÉE d'argent (crédit bancaire, positif),
  // side "credit" = SORTIE (débit bancaire, négatif) — l'inverse de l'API directe Shine.
  const montant = l.side === "debit" ? Math.abs(montantBrut) : l.side === "credit" ? -Math.abs(montantBrut) : montantBrut;
  return {
    reference: l.id ? String(l.id) : null,
    date: `${j}/${m}/${a}`,
    libelle: String(l.label ?? l.description ?? "Opération bancaire"),
    montant,
    iban: String(l.iban ?? l.account_iban ?? l.accountIban ?? ""),
    pieceNom: null,
    contrepartie: l.counterparty ?? null,
  };
}

/**
 * Années disponibles chez le connecteur Studio (BAN-18) : le tool ne renvoie qu'une année
 * à la fois, on scanne donc l'année en cours jusqu'à il y a 11 ans pour détecter les années
 * réellement présentes (page_size=1, une requête par année et par compte).
 */
export async function anneesDisponiblesStudio(
  societeId: number
): Promise<{ mode: "IA_CONNECTEUR"; connecteur: string; comptes: number; totalLignes: number; annees: number[]; plusAncienne: number | null }> {
  const connecteur = connecteurStudioShineId();
  if (!connecteur) throw Object.assign(new Error("Connecteur Studio Shine non configuré (CONNECTEUR_STUDIO_SHINE)"), { status: 422 });
  const comptes = await comptesBancairesStudio(societeId, connecteur);
  const anneeEnCours = new Date().getFullYear();
  const anneesTestees: number[] = [];
  for (let a = anneeEnCours; a >= anneeEnCours - 11; a--) anneesTestees.push(a);
  const presentes = new Set<number>();
  let totalLignes = 0;
  for (const accountId of comptes) {
    for (const a of anneesTestees) {
      const res = await studioFetch(societeId, connecteur, "bank_list_bank_lines", {
        account_id: accountId,
        min_entry_date: `${a}-01-01`,
        max_entry_date: `${a}-12-31`,
        page: 1,
        page_size: 1,
        status: null,
        is_reconciled: false,
      });
      if (!res.ok) continue; // année sans données ou erreur ponctuelle : on passe
      const body = payloadStudio(await res.json());
      const total = Number(body.total ?? (body.bankLines ?? []).length ?? 0);
      if (total > 0) {
        presentes.add(a);
        totalLignes += total;
      }
    }
  }
  const annees = [...presentes].sort((x, y) => y - x);
  return { mode: "IA_CONNECTEUR", connecteur, comptes: comptes.length, totalLignes, annees, plusAncienne: annees.length ? annees[annees.length - 1] : null };
}

export async function rapatrierViaConnecteurStudio(
  societeId: number,
  annee: number | undefined,
  utilisateurId?: number
): Promise<{ mode: "IA_CONNECTEUR"; connecteur: string; annee: number | null; importes: number; doublons: number; dejaEnComptabilite: number; virementsInternes: number; comptes: number }> {
  const connecteur = connecteurStudioShineId();
  if (!connecteur) throw Object.assign(new Error("Connecteur Studio Shine non configuré (CONNECTEUR_STUDIO_SHINE)"), { status: 422 });
  const comptes = await comptesBancairesStudio(societeId, connecteur);
  // Sans année demandée : on charge toutes les années réellement disponibles chez Shine
  // (le tool ne renvoie que l'année en cours par défaut), de la plus ancienne à la plus récente.
  const anneesCibles: number[] = annee ? [annee] : (await anneesDisponiblesStudio(societeId)).annees;
  const lignes: LigneCsvBancaire[] = [];
  for (const accountId of comptes) {
    for (const a of anneesCibles) {
      const brut = await listerBankLinesStudio(societeId, connecteur, accountId, `${a}-01-01`, `${a}-12-31`);
      for (const l of brut) {
        const n = normaliserLigneStudio(l, a);
        if (n) lignes.push(n);
      }
    }
  }
  const { importes, doublons, dejaEnComptabilite, ids } = await persisterLignesBancaires(societeId, lignes);
  const virementsInternes = await rattacherVirementsInternes(societeId, ids);
  await audit(utilisateurId, "SYNCHRO_BANQUE", `fournisseur:SHINE mode:IA_CONNECTEUR connecteur:${connecteur} annee:${annee ?? "toutes"} importes:${importes} doublons:${doublons} dejaEnComptabilite:${dejaEnComptabilite}`);
  return { mode: "IA_CONNECTEUR", connecteur, annee: annee ?? null, importes, doublons, dejaEnComptabilite, virementsInternes, comptes: comptes.length };
}

// ---------- façade ----------

export async function testerConnexion(societeId: number, fournisseur: string, utilisateurId?: number) {
  if (!fournisseurValide(fournisseur)) throw Object.assign(new Error("Fournisseur inconnu"), { status: 404 });
  const f = fournisseur.toUpperCase();
  const r = f === "QONTO" ? await testerQonto(societeId) : await testerShine(societeId);
  await audit(utilisateurId, "TEST_CONNEXION_BANQUE", `fournisseur:${f}`);
  return r;
}

export async function synchroniserFournisseur(societeId: number, fournisseur: string, utilisateurId?: number, annee?: number) {
  if (!fournisseurValide(fournisseur)) throw Object.assign(new Error("Fournisseur inconnu"), { status: 404 });
  const f = fournisseur.toUpperCase();
  if (f === "QONTO") return synchroniserQonto(societeId, utilisateurId);
  // BAN-17 : connexion directe Shine non opérationnelle → repli par chargement IA via le connecteur Studio
  try {
    return await synchroniserShine(societeId, utilisateurId, annee);
  } catch (err) {
    if (connecteurStudioShineId()) return rapatrierViaConnecteurStudio(societeId, annee, utilisateurId);
    throw err;
  }
}
