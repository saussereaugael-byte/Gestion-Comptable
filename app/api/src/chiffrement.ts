import crypto from "crypto";
import fs from "fs";
import path from "path";

/**
 * Chiffrement au repos des clés API (AES-256-GCM, ECART-CFG / SFD CFG-06).
 * Clé : env CLE_CHIFFREMENT_HEX (64 caractères hex) — OBLIGATOIRE en production
 * et dès qu'on enregistre de vraies clés API.
 * Format stocké : v1:<iv hex>:<tag hex>:<ciphertext hex>
 *
 * Revue sécurité point 4 :
 * - En production, CLE_CHIFFREMENT_HEX absent → erreur franche au démarrage (fail-fast).
 * - En dev/test sans CLE_CHIFFREMENT_HEX, une clé locale stable est persistée dans un
 *   fichier gitignoré (.cle-chiffrement-dev.key) pour que les clés API chiffrées
 *   survivent aux redémarrages — plus de dérivation d'un secret éphémère (JWT_SECRET
 *   régénéré à chaque boot) qui rendait les secrets indéchiffrables après redémarrage.
 */

const FICHIER_CLE_DEV = path.resolve(process.cwd(), ".cle-chiffrement-dev.key");

/** Vrai si CLE_CHIFFREMENT_HEX est défini et bien formé (64 caractères hex). */
export function cleChiffrementConfiguree(): boolean {
  return /^[0-9a-f]{64}$/i.test(process.env.CLE_CHIFFREMENT_HEX ?? "");
}

/**
 * Résout la clé AES-256. Ordre de priorité :
 * 1. CLE_CHIFFREMENT_HEX (env) — priorité absolue, requise en production ;
 * 2. fichier local gitignoré .cle-chiffrement-dev.key (dev/test) — persisté entre
 *    redémarrages, généré aléatoirement au premier lancement ;
 * 3. en production, aucune de ces sources → erreur franche (fail-fast).
 */
function cle(): Buffer {
  const hex = process.env.CLE_CHIFFREMENT_HEX ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, "hex");

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "CLE_CHIFFREMENT_HEX obligatoire en production : sans elle, les clés API chiffrées sont indéchiffrables.",
    );
  }

  // Dev/test : clé locale persistée (gitignorée) pour survivre aux redémarrages.
  try {
    if (fs.existsSync(FICHIER_CLE_DEV)) {
      const lu = fs.readFileSync(FICHIER_CLE_DEV, "utf8").trim();
      if (/^[0-9a-f]{64}$/i.test(lu)) return Buffer.from(lu, "hex");
    }
    const generee = crypto.randomBytes(32).toString("hex");
    fs.writeFileSync(FICHIER_CLE_DEV, generee, { mode: 0o600 });
    console.warn(
      "[chiffrement] CLE_CHIFFREMENT_HEX non défini : clé locale aléatoire générée dans " +
        ".cle-chiffrement-dev.key (gitignoré). Définissez CLE_CHIFFREMENT_HEX pour toute donnée réelle.",
    );
    return Buffer.from(generee, "hex");
  } catch {
    // Repli ultimate (ex. FS en lecture seule) : dérivation de JWT_SECRET + avertissement explicite.
    console.warn(
      "[chiffrement] ATTENTION : CLE_CHIFFREMENT_HEX absent et fichier de clé locale indisponible. " +
        "Clé dérivée de JWT_SECRET (éphémère en dev) : les clés API chiffrées ne survivront PAS au redémarrage.",
    );
    return crypto.createHash("sha256").update(process.env.JWT_SECRET ?? "").digest();
  }
}

export function chiffrer(plain: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", cle(), iv);
  const ct = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return `v1:${iv.toString("hex")}:${c.getAuthTag().toString("hex")}:${ct.toString("hex")}`;
}

export function dechiffrer(v: string): string {
  const [ver, iv, tag, ct] = v.split(":");
  if (ver !== "v1" || !iv || !tag || !ct) throw new Error("Format de clé chiffrée inconnu");
  const d = crypto.createDecipheriv("aes-256-gcm", cle(), Buffer.from(iv, "hex"));
  d.setAuthTag(Buffer.from(tag, "hex"));
  try {
    return Buffer.concat([d.update(Buffer.from(ct, "hex")), d.final()]).toString("utf8");
  } catch {
    // Revue sécurité point 4 : échec explicite si la clé a changé (ex. secret éphémère régénéré).
    throw new Error(
      "Déchiffrement impossible : la clé de chiffrement a changé depuis le chiffrement " +
        "(CLE_CHIFFREMENT_HEX modifiée ou secret éphémère régénéré au redémarrage).",
    );
  }
}
