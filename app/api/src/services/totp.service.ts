import crypto from "crypto";
import { PrismaClient } from "@prisma/client";
import { audit } from "./compta.service";

const prisma = new PrismaClient();

/**
 * 2FA TOTP (RFC 6238, HMAC-SHA1, pas 30 s, 6 chiffres) — aucune dépendance externe.
 * Le secret est stocké uniquement sur l'utilisateur (totpSecret), jamais journalisé.
 */

const B32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function genererSecretBase32(): string {
  const buf = crypto.randomBytes(20);
  let bits = 0;
  let value = 0;
  let out = "";
  for (const byte of buf) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += B32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(s: string): Buffer {
  let bits = 0;
  let value = 0;
  const out: number[] = [];
  for (const ch of s.replace(/=+$/, "").toUpperCase()) {
    const idx = B32.indexOf(ch);
    if (idx < 0) throw new Error("Secret base32 invalide");
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      out.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(out);
}

export function totp(secretBase32: string, timeMs: number = Date.now()): string {
  const counter = Math.floor(timeMs / 1000 / 30);
  const key = base32Decode(secretBase32);
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const hmac = crypto.createHmac("sha1", key).update(msg).digest();
  const offset = hmac[hmac.length - 1] & 0x0f;
  const code = ((hmac[offset] & 0x7f) << 24) | (hmac[offset + 1] << 16) | (hmac[offset + 2] << 8) | hmac[offset + 3];
  return String(code % 1_000_000).padStart(6, "0");
}

/** Fenêtre ±1 pas (30 s) pour tolérer le décalage horloge. */
export function verifierTotp(secretBase32: string, code: string, timeMs: number = Date.now()): boolean {
  if (!/^\d{6}$/.test(code)) return false;
  for (const delta of [-1, 0, 1]) {
    if (totp(secretBase32, timeMs + delta * 30_000) === code) return true;
  }
  return false;
}

export async function initTotp(utilisateurId: number) {
  const secret = genererSecretBase32();
  const u = await prisma.utilisateur.findUniqueOrThrow({ where: { id: utilisateurId } });
  return {
    secret, // à saisir dans l'app authenticator ; NE PAS journaliser
    otpauth: `otpauth://totp/Gestion-Comptable:${encodeURIComponent(u.email)}?secret=${secret}&issuer=Gestion-Comptable&algorithm=SHA1&digits=6&period=30`,
    active: Boolean(u.totpSecret),
  };
}

export async function activerTotp(utilisateurId: number, secret: string, code: string, actorId?: number) {
  if (!verifierTotp(secret, code)) throw Object.assign(new Error("Code TOTP invalide"), { status: 422 });
  await prisma.utilisateur.update({ where: { id: utilisateurId }, data: { totpSecret: secret } });
  await audit(actorId ?? utilisateurId, "ACTIVATION_2FA", `user:${utilisateurId}`);
  return { ok: true };
}

export async function desactiverTotp(utilisateurId: number, code: string, actorId?: number) {
  const u = await prisma.utilisateur.findUniqueOrThrow({ where: { id: utilisateurId } });
  if (!u.totpSecret) throw Object.assign(new Error("2FA non activée"), { status: 422 });
  if (!verifierTotp(u.totpSecret, code)) throw Object.assign(new Error("Code TOTP invalide"), { status: 422 });
  await prisma.utilisateur.update({ where: { id: utilisateurId }, data: { totpSecret: null } });
  await audit(actorId ?? utilisateurId, "DESACTIVATION_2FA", `user:${utilisateurId}`);
  return { ok: true };
}
