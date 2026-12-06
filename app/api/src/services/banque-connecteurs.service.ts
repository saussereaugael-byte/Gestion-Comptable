import { PrismaClient } from "@prisma/client";
import { chiffrer, dechiffrer } from "../chiffrement";
import { audit } from "./compta.service";
import { normaliserTiers } from "./affectation.service";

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
  await audit(utilisateurId, "SUPPRESSION_BANQUE", `fournisseur:${fournisseur.toUpperCase()}`);
  return { ok: true };
}

async function identifiantsDe(societeId: number, fournisseur: string): Promise<Record<string, string>> {
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: serviceCle(fournisseur) } });
  if (!cle) throw Object.assign(new Error(`Aucun identifiant enregistré pour ${fournisseur} — renseignez-les en Configuration`), { status: 422 });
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

// ---------- Shine (OAuth2 client_credentials) ----------

async function shineToken(id: Record<string, string>): Promise<string> {
  const res = await fetch("https://api.shine.fr/oauth/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: id.clientId, client_secret: id.clientSecret }),
  });
  if (!res.ok) throw Object.assign(new Error(`Shine oauth/token a répondu ${res.status}`), { status: res.status });
  return ((await res.json()) as any).access_token;
}

async function shineFetch(token: string, path: string) {
  return fetch(`https://api.shine.fr/1.0/${path}`, { headers: { Authorization: `Bearer ${token}` } });
}

async function testerShine(societeId: number) {
  const id = await identifiantsDe(societeId, "SHINE");
  const token = await shineToken(id);
  const res = await shineFetch(token, "me");
  if (!res.ok) throw Object.assign(new Error(`Shine me a répondu ${res.status}`), { status: res.status });
  return { ok: true, fournisseur: "SHINE" };
}

async function synchroniserShine(societeId: number, utilisateurId?: number) {
  const id = await identifiantsDe(societeId, "SHINE");
  const token = await shineToken(id);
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
  await audit(utilisateurId, "SYNCHRO_BANQUE", `fournisseur:SHINE importes:${importes} doublons:${doublons}`);
  return { fournisseur: "SHINE", importes, doublons, comptes: comptes.length };
}

// ---------- façade ----------

export async function testerConnexion(societeId: number, fournisseur: string, utilisateurId?: number) {
  if (!fournisseurValide(fournisseur)) throw Object.assign(new Error("Fournisseur inconnu"), { status: 404 });
  const f = fournisseur.toUpperCase();
  const r = f === "QONTO" ? await testerQonto(societeId) : await testerShine(societeId);
  await audit(utilisateurId, "TEST_CONNEXION_BANQUE", `fournisseur:${f}`);
  return r;
}

export async function synchroniserFournisseur(societeId: number, fournisseur: string, utilisateurId?: number) {
  if (!fournisseurValide(fournisseur)) throw Object.assign(new Error("Fournisseur inconnu"), { status: 404 });
  const f = fournisseur.toUpperCase();
  return f === "QONTO" ? synchroniserQonto(societeId, utilisateurId) : synchroniserShine(societeId, utilisateurId);
}
