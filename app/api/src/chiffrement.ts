import crypto from "crypto";

/**
 * Chiffrement au repos des clés API (AES-256-GCM, ECART-CFG / SFD CFG-06).
 * Clé : env CLE_CHIFFREMENT_HEX (64 caractères hex) ; en dev, dérivée (SHA-256)
 * de JWT_SECRET — jamais de valeur en dur dans le code.
 * Format stocké : v1:<iv hex>:<tag hex>:<ciphertext hex>
 */
function cle(): Buffer {
  const hex = process.env.CLE_CHIFFREMENT_HEX ?? "";
  if (/^[0-9a-f]{64}$/i.test(hex)) return Buffer.from(hex, "hex");
  return crypto.createHash("sha256").update(process.env.JWT_SECRET ?? "").digest();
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
  return Buffer.concat([d.update(Buffer.from(ct, "hex")), d.final()]).toString("utf8");
}
