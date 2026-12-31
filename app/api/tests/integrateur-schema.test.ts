// P1 lot 1 (STD §9.6, SFD §6.5 BAN-19…22, MCD/MLD/MPD v1.22) : schéma de l'intégrateur
// universel — ConnexionBanque.referenceExterne / sessionIntegrateur (nullables, index)
// et CleApi service BANQUE_INTEGRATEUR (JSON {urlApi, cleApi} chiffré au repos).
// Écrit AVANT la migration : échoue tant que les colonnes n'existent pas dans le
// schéma Prisma (argument inconnu côté client).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { PrismaClient } from "@prisma/client";
import { chiffrer, dechiffrer } from "../src/chiffrement";
import { assurerSocleTest } from "./helpers";

const prisma = new PrismaClient();
let societeId = 0;
let connexionId = 0;
let cleId = 0;

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
});

afterAll(async () => {
  if (connexionId) await prisma.connexionBanque.delete({ where: { id: connexionId } }).catch(() => undefined);
  if (cleId) await prisma.cleApi.delete({ where: { id: cleId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("P1 lot 1 — schéma intégrateur universel (BAN-19…22)", () => {
  it("ConnexionBanque accepte referenceExterne / sessionIntegrateur et se retrouve par referenceExterne (RG10)", async () => {
    const c = await prisma.connexionBanque.create({
      data: {
        societeId,
        banque: "EnableBanking",
        compteIban: "FR76-****-0001",
        consentementDu: "",
        consentementExpireLe: "",
        statut: "EN_ATTENTE_CONSENTEMENT", // BAN-22 : session de consentement en cours
        referenceExterne: "acc_123e4567", // BAN-19/20 : id du compte chez l'intégrateur
        sessionIntegrateur: "sess_abcdef", // BAN-22 : session en cours
      },
    });
    connexionId = c.id;
    expect(c.referenceExterne).toBe("acc_123e4567");
    expect(c.sessionIntegrateur).toBe("sess_abcdef");
    const retrouve = await prisma.connexionBanque.findFirst({ where: { societeId, referenceExterne: "acc_123e4567" } });
    expect(retrouve?.id).toBe(c.id);
  });

  it("les colonnes sont nullables : une connexion native sans intégrateur reste créable", async () => {
    const native = await prisma.connexionBanque.create({
      data: {
        societeId,
        banque: "Qonto",
        compteIban: "FR76-****-0002",
        consentementDu: "01/01/2026",
        consentementExpireLe: "01/04/2026",
      },
    });
    try {
      expect(native.referenceExterne).toBeNull();
      expect(native.sessionIntegrateur).toBeNull();
      expect(native.statut).toBe("ACTIF");
    } finally {
      await prisma.connexionBanque.delete({ where: { id: native.id } });
    }
  });

  it("CleApi accepte le service BANQUE_INTEGRATEUR avec JSON {urlApi, cleApi} chiffré (aller-retour, jamais en clair)", async () => {
    const config = { urlApi: "https://api.integrateur.exemple.fr", cleApi: "cle-secrete-test" };
    const cle = await prisma.cleApi.create({
      data: { societeId, service: "BANQUE_INTEGRATEUR", valeurChiffree: chiffrer(JSON.stringify(config)) },
    });
    cleId = cle.id;
    const lu = await prisma.cleApi.findFirst({ where: { societeId, service: "BANQUE_INTEGRATEUR" } });
    expect(lu).not.toBeNull();
    expect(lu!.valeurChiffree).not.toContain("cle-secrete-test"); // CFG-06 : jamais en clair
    expect(JSON.parse(dechiffrer(lu!.valeurChiffree))).toEqual(config);
  });
});
