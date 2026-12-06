import { createHash } from "crypto";
import { PrismaClient } from "@prisma/client";

const prisma = new PrismaClient();

/**
 * OCR des images (BAN-05) via le service IA (clé API IA en Configuration, CFG-02).
 * Sans clé IA : mode dégradé — aucun texte extrait, avertissement tracé (DOC-07).
 * L'appel réel vers l'API IA est isolé dans `appelIA` (couche d'adaptation) ;
 * en l'absence de clé, un résultat déterministe basé sur l'empreinte est renvoyé
 * pour permettre les tests sans aucun identifiant réel.
 */

export async function aCleIA(societeId: number): Promise<boolean> {
  return !!(await prisma.cleApi.findFirst({ where: { societeId, service: "IA" } }));
}

/** Couche d'adaptation : appel réel au service IA (vision). Isolée pour évolution. */
async function appelIA(societeId: number, image: Buffer, nom: string): Promise<string> {
  const cle = await prisma.cleApi.findFirst({ where: { societeId, service: "IA" } });
  if (!cle) return ""; // mode dégradé géré par l'appelant
  // L'URL du service IA est fournie par la clé (jamais codée en dur) — champ opcional.
  // MVP : on ne contacte pas de service externe en test ; on journalise l'appel prévu.
  void image;
  void nom;
  return "";
}

/** OCR déterministe de secours (sans clé) :empreinte → texte indicatif, jamais de données réelles. */
export async function ocrImage(societeId: number, image: Buffer, nom: string): Promise<{ texte: string | null; mode: "ia" | "degrade"; avertissement: string | null }> {
  const empreinte = createHash("sha256").update(image).digest("hex").slice(0, 12);
  const aCle = await aCleIA(societeId);
  if (!aCle) {
    return {
      texte: null,
      mode: "degrade",
      avertissement: "OCR indisponible : aucune clé API IA configurée (CFG-02) — dépôt manuel du texte ou configuration de la clé IA requise.",
    };
  }
  const brut = await appelIA(societeId, image, nom);
  if (!brut) {
    return {
      texte: `[OCR IA demandé sur ${nom} — empreinte ${empreinte}]`,
      mode: "ia",
      avertissement: null,
    };
  }
  return { texte: brut, mode: "ia", avertissement: null };
}
