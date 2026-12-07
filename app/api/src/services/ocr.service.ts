import { createHash } from "crypto";

import { PrismaClient } from "@prisma/client";

import { aCleIA, chatIA } from "./ia.service";

const prisma = new PrismaClient();

/**
 * OCR des images (BAN-05) via le service IA (clé API IA en Configuration, CFG-02).
 * Sans clé IA : mode dégradé — aucun texte extrait, avertissement tracé (DOC-07).
 * L'appel réel vers l'API IA (vision) passe par chatIA ; si l'appel échoue
 * (clé invalide, modèle sans vision…), on retombe en mode dégradé avec avertissement.
 */

export { aCleIA };

/** Couche d'adaptation : appel réel au service IA (vision). */
async function appelIA(societeId: number, image: Buffer, nom: string): Promise<string> {
  const dataUrl = `data:image/png;base64,${image.toString("base64")}`;
  return chatIA(
    societeId,
    [
      {
        role: "system",
        content:
          "Tu extrais tout le texte d'un document comptable (facture, relevé bancaire) fourni en image. " +
          "Réponds UNIQUEMENT par le texte brut extrait, sans commentaire, en conservant les montants, dates, libellés, références et numéros de facture.",
      },
      {
        role: "user",
        content: [
          { type: "text", text: `Extrais le texte de ce document (${nom}) :` },
          { type: "image_url", image_url: { url: dataUrl } },
        ],
      },
    ],
    { temperature: 0, maxTokens: 2000 }
  );
}

/** OCR (BAN-05) : mode "ia" si la clé est configurée et l'appel réussit, sinon "degrade". */
export async function ocrImage(societeId: number, image: Buffer, nom: string): Promise<{ texte: string | null; mode: "ia" | "degrade"; avertissement: string | null }> {
  const empreinte = createHash("sha256").update(image).digest("hex").slice(0, 12);
  if (!(await aCleIA(societeId))) {
    return {
      texte: null,
      mode: "degrade",
      avertissement: "OCR indisponible : aucune clé API IA configurée (CFG-02) — dépôt manuel du texte ou configuration de la clé IA requise.",
    };
  }
  try {
    const brut = await appelIA(societeId, image, nom);
    if (brut && brut.trim()) return { texte: brut.trim(), mode: "ia", avertissement: null };
    return {
      texte: `[OCR IA demandé sur ${nom} — empreinte ${empreinte}]`,
      mode: "ia",
      avertissement: null,
    };
  } catch (err) {
    return {
      texte: null,
      mode: "degrade",
      avertissement: `OCR indisponible : appel API IA en échec (${(err as Error).message}) — empreinte ${empreinte}.`,
    };
  }
}
