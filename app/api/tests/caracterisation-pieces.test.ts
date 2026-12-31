import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import * as fs from "fs";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { cheminAbsolu } from "../src/services/pieces.service";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Pièces & justification — chantier 4, étape 5
 * (docs/plan-decoupage-server.md). Écrits AVANT le déplacement des 12 routes vers
 * src/routes/pieces.ts : les 8 routes de la section « Pièces justificatives
 * (AFF-06/08/11, BAN-08/12) » (POST /pieces — upload binaire express.raw —, GET /pieces,
 * GET /pieces/:id/ecritures, POST /pieces/:id/ecritures, GET /pieces/:id,
 * GET /pieces/:id/fichier, POST /pieces/:id/rattacher, DELETE /pieces/:id) et les
 * 4 routes de la section « Justification des écritures : compteurs et lots de
 * transmission (SFD §6.14) » (GET /justificatifs/compteurs, GET /justificatifs/lots,
 * POST /justificatifs/lots, POST /justificatifs/lots/:id/transmettre). Ils figent le
 * comportement observable (URLs, statuts, codes, rôles, contrats de réponse) et doivent
 * passer SANS modification après le déplacement. Ils complètent tests/pieces.test.ts,
 * tests/justification.test.ts et tests/fec-pieces.test.ts (qui mutent : dépôts réels,
 * rattachements, lots réels). Mutations confinées à des entités dédiées (préfixe
 * carac-pieces-), nettoyées en afterAll (lignes Prisma + fichiers disque) ; le reste
 * est en lecture seule ou en échec avant toute écriture. Le aller-retour de dépôt fige
 * le contrat d'upload binaire : express.raw de route + exonération du parseur JSON
 * global via EST_UPLOAD_BINAIRE ("/api/v1/pieces", chemin complet visible avant
 * routage). PUT /ecritures/:id/exoneration et POST /ecritures/justifier-selection,
 * voisines dans server.ts, restent à l'étape 6 (domaine ecritures) et ne sont pas
 * couvertes ici. Seul un user SAISIE dédié est créé (nettoyé en afterAll).
 */

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let pieceAllerRetourId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

/** Supprime les restes d'un run précédent (lignes + fichiers) du préfixe dédié. */
async function nettoyerEntitesDevies() {
  const restes = await prisma.piece.findMany({ where: { societeId, nom: { startsWith: "carac-pieces-" } } });
  for (const p of restes) {
    const abs = cheminAbsolu(p);
    if (abs && fs.existsSync(abs)) fs.unlinkSync(abs);
  }
  await prisma.piece.deleteMany({ where: { societeId, nom: { startsWith: "carac-pieces-" } } });
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  await nettoyerEntitesDevies();
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-pieces@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-pieces@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-pieces@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await nettoyerEntitesDevies().catch(() => undefined);
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("Caractérisation Pièces — authentification (401)", () => {
  it("les 12 routes pieces/justificatifs exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post" | "delete"]> = [
      ["/api/v1/pieces?nom=carac-pieces-401.txt&categorie=FACTURE", "post"],
      ["/api/v1/pieces", "get"],
      ["/api/v1/pieces/1/ecritures", "get"],
      ["/api/v1/pieces/1/ecritures", "post"],
      ["/api/v1/pieces/1", "get"],
      ["/api/v1/pieces/1/fichier", "get"],
      ["/api/v1/pieces/1/rattacher", "post"],
      ["/api/v1/pieces/1", "delete"],
      ["/api/v1/justificatifs/compteurs", "get"],
      ["/api/v1/justificatifs/lots", "get"],
      ["/api/v1/justificatifs/lots", "post"],
      ["/api/v1/justificatifs/lots/1/transmettre", "post"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Pièces — rôles", () => {
  it("DELETE /pieces/:id réservé VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE (requireRole avant le handler)", async () => {
    const r = await request(app).delete("/api/v1/pieces/999999").set(HS());
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("POST /justificatifs/lots/:id/transmettre réservé VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const r = await request(app).post("/api/v1/justificatifs/lots/999999/transmettre").set(HS()).send({});
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("lectures ouvertes à tout rôle authentifié : 200 en SAISIE sur GET /pieces, /justificatifs/lots, /justificatifs/compteurs", async () => {
    for (const url of ["/api/v1/pieces", "/api/v1/justificatifs/lots", "/api/v1/justificatifs/compteurs"]) {
      const r = await request(app).get(url).set(HS());
      expect(r.status, `GET ${url}`).toBe(200);
    }
  });

  it("POST /pieces sans requireRole : en SAISIE, 400 (pas 403) sur dépôt sans cible — validation avant toute écriture", async () => {
    const r = await request(app)
      .post("/api/v1/pieces?nom=carac-pieces-saisie.txt")
      .set(HS())
      .set("Content-Type", "text/plain")
      .send("contenu-carac-pieces-saisie");
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });
});

describe("Caractérisation Pièces — contrats de lecture", () => {
  it("GET /pieces : 200 { pieces[] } (tableau)", async () => {
    const r = await request(app).get("/api/v1/pieces").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.pieces)).toBe(true);
  });

  it("GET /pieces?tri=exercice,date : 200 { pieces[] } (branchement JUS-16, lecture seule)", async () => {
    const r = await request(app).get("/api/v1/pieces?tri=exercice,date").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.pieces)).toBe(true);
  });

  it("GET /justificatifs/lots : 200 { lots[] } (tableau trié id desc)", async () => {
    const r = await request(app).get("/api/v1/justificatifs/lots").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.lots)).toBe(true);
  });

  it("GET /justificatifs/compteurs : 200 { compteurs: { nonJustifiees, aTransmettre } } (JUS-32)", async () => {
    const r = await request(app).get("/api/v1/justificatifs/compteurs").set(H());
    expect(r.status).toBe(200);
    expect(typeof r.body.compteurs.nonJustifiees).toBe("number");
    expect(typeof r.body.compteurs.aTransmettre).toBe("number");
  });
});

describe("Caractérisation Pièces — pièce inexistante (id 999999), sans mutation", () => {
  it("GET /pieces/:id → 404 NOT_FOUND", async () => {
    const r = await request(app).get("/api/v1/pieces/999999").set(H());
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("GET /pieces/:id/ecritures → 404 NOT_FOUND", async () => {
    const r = await request(app).get("/api/v1/pieces/999999/ecritures").set(H());
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("GET /pieces/:id/fichier → 404 NOT_FOUND", async () => {
    const r = await request(app).get("/api/v1/pieces/999999/fichier").set(H());
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("POST /pieces/:id/rattacher → 422 UNPROCESSABLE (Pièce introuvable)", async () => {
    const r = await request(app).post("/api/v1/pieces/999999/rattacher").set(H()).send({ fluxId: 999999 });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("DELETE /pieces/:id en CLOTURE → 422 UNPROCESSABLE (Pièce introuvable)", async () => {
    const r = await request(app).delete("/api/v1/pieces/999999").set(H());
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /pieces/:id/ecritures avec ecritureIds → 404 NOT_FOUND (pièce introuvable, avant toute liaison)", async () => {
    const r = await request(app).post("/api/v1/pieces/999999/ecritures").set(H()).send({ ecritureIds: [999999] });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });
});

describe("Caractérisation Pièces — validations sans mutation", () => {
  it("POST /pieces sans fluxId/ecritureId/categorie → 400 BAD_REQUEST", async () => {
    const r = await request(app)
      .post("/api/v1/pieces?nom=carac-pieces-sans-cible.txt")
      .set(H())
      .set("Content-Type", "text/plain")
      .send("contenu-carac-pieces-sans-cible");
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /pieces avec datePiece au mauvais format → 400 BAD_REQUEST (JJ/MM/AAAA requis, contrôle avant dépôt)", async () => {
    const r = await request(app)
      .post("/api/v1/pieces?nom=carac-pieces-date.txt&categorie=FACTURE&datePiece=2026-01-01")
      .set(H())
      .set("Content-Type", "text/plain")
      .send("contenu-carac-pieces-date");
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /pieces à corps vide → 400 BAD_REQUEST « contenu vide »", async () => {
    const r = await request(app)
      .post("/api/v1/pieces?nom=carac-pieces-vide.txt&categorie=FACTURE")
      .set(H())
      .set("Content-Type", "application/octet-stream")
      .send(Buffer.alloc(0));
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /pieces sur un flux inexistant → 422 UNPROCESSABLE (contrôle du flux dans deposerPiece, avant toute écriture disque/DB)", async () => {
    const r = await request(app)
      .post("/api/v1/pieces?nom=carac-pieces-flux.txt&fluxId=999999")
      .set(H())
      .set("Content-Type", "text/plain")
      .send("contenu-carac-pieces-flux-inexistant");
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("UNPROCESSABLE");
  });

  it("POST /pieces/:id/ecritures sans ecritureIds → 400 BAD_REQUEST (avant toute recherche)", async () => {
    const r = await request(app).post("/api/v1/pieces/999999/ecritures").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /justificatifs/lots sans nom → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/justificatifs/lots").set(H()).send({ nom: "" });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /justificatifs/lots/:id/transmettre inexistant en CLOTURE → 404 NOT_FOUND", async () => {
    const r = await request(app).post("/api/v1/justificatifs/lots/999999/transmettre").set(H()).send({});
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("GET /justificatifs/compteurs?exerciceId inexistant → 403 FORBIDDEN (exercice d'une autre société)", async () => {
    const r = await request(app).get("/api/v1/justificatifs/compteurs?exerciceId=999999").set(H());
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });
});

describe("Caractérisation Pièces — aller-retour de dépôt binaire (contrat upload)", () => {
  it("POST /pieces (categorie=FACTURE) → 201 { piece } avec empreinte SHA-256 et metaPiece ; GET :id → texteExtrait ; GET :id/fichier → contenu identique ; DELETE → 200 { ok: true } puis 404", async () => {
    const contenu = Buffer.from("CARAC-PIECES-ALLER-RETOUR-7f3a9c\nLigne de caractérisation du dépôt binaire.\n", "utf8");
    const depot = await request(app)
      .post("/api/v1/pieces?nom=carac-pieces-aller-retour.txt&categorie=FACTURE")
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(depot.status).toBe(201);
    expect(depot.body.piece.empreinte).toMatch(/^[0-9a-f]{64}$/);
    expect(depot.body.piece.nom).toBe("carac-pieces-aller-retour.txt");
    expect(depot.body.piece.categorie).toBe("FACTURE");
    expect(depot.body.piece.stockage).toBe("LOCAL");
    pieceAllerRetourId = depot.body.piece.id;

    const meta = await request(app).get(`/api/v1/pieces/${pieceAllerRetourId}`).set(H());
    expect(meta.status).toBe(200);
    expect(meta.body.piece.texteExtrait).toContain("CARAC-PIECES-ALLER-RETOUR-7f3a9c");

    const fichier = await request(app).get(`/api/v1/pieces/${pieceAllerRetourId}/fichier`).set(H());
    expect(fichier.status).toBe(200);
    expect(fichier.text).toContain("CARAC-PIECES-ALLER-RETOUR-7f3a9c");

    const suppression = await request(app).delete(`/api/v1/pieces/${pieceAllerRetourId}`).set(H());
    expect(suppression.status).toBe(200);
    expect(suppression.body.ok).toBe(true);

    const apres = await request(app).get(`/api/v1/pieces/${pieceAllerRetourId}`).set(H());
    expect(apres.status).toBe(404);
  });

  it("redépôt du même contenu → 409 DOUBLON avec la pièce existante (anti-doublon par empreinte)", async () => {
    const contenu = Buffer.from("CARAC-PIECES-DOUBLON-2b8e41\nContenu unique de caractérisation.\n", "utf8");
    const premier = await request(app)
      .post("/api/v1/pieces?nom=carac-pieces-doublon-a.txt&categorie=FACTURE")
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(premier.status).toBe(201);
    const second = await request(app)
      .post("/api/v1/pieces?nom=carac-pieces-doublon-b.txt&categorie=FACTURE")
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(second.status).toBe(409);
    expect(second.body.code).toBe("DOUBLON");
    expect(second.body.piece.id).toBe(premier.body.piece.id);
    // Nettoyage immédiat du dépôt (la seconde requête n'a rien créé)
    await request(app).delete(`/api/v1/pieces/${premier.body.piece.id}`).set(H());
  });
});
