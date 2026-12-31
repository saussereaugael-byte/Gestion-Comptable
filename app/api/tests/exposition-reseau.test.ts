// F7 (STD §9.7, docs/mise-en-production-mvp-local.md §3) : l'API ne doit écouter
// QUE sur le loopback par défaut — jamais sur toutes les interfaces (0.0.0.0),
// qui la rendrait joignable depuis le LAN sans passer par le tunnel ni le portail.
// Écrit AVANT le correctif : échoue tant que `hoteEcoute` n'existe pas / écoute sur 0.0.0.0.
import { describe, it, expect, afterEach } from "vitest";
import type { Server } from "http";
import app, { hoteEcoute } from "../src/server";

describe("F7 — hôte d'écoute de l'API", () => {
  const hostInitial = process.env.HOST;

  afterEach(() => {
    if (hostInitial === undefined) delete process.env.HOST;
    else process.env.HOST = hostInitial;
  });

  it("par défaut, l'hôte d'écoute est le loopback 127.0.0.1 (pas 0.0.0.0)", () => {
    delete process.env.HOST;
    expect(hoteEcoute()).toBe("127.0.0.1");
  });

  it("un HOST vide ou blanc retombe sur le loopback", () => {
    process.env.HOST = "   ";
    expect(hoteEcoute()).toBe("127.0.0.1");
  });

  it("un HOST explicite est respecté (0.0.0.0 reste possible pour un déploiement SaaS)", () => {
    process.env.HOST = "0.0.0.0";
    expect(hoteEcoute()).toBe("0.0.0.0");
  });

  it("le serveur démarré avec hoteEcoute() écoute réellement sur le loopback", async () => {
    delete process.env.HOST;
    const serveur: Server = app.listen(0, hoteEcoute());
    await new Promise<void>((resolve) => serveur.on("listening", () => resolve()));
    try {
      const adresse = serveur.address();
      expect(adresse).not.toBeNull();
      if (adresse !== null && typeof adresse === "object") {
        expect(adresse.address).toBe("127.0.0.1");
      }
    } finally {
      await new Promise<void>((resolve) => serveur.close(() => resolve()));
    }
  });
});
