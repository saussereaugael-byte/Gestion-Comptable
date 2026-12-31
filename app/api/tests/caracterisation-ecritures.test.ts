import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

/**
 * Tests de caractérisation du domaine Écritures — chantier 4, étape 6
 * (docs/plan-decoupage-server.md). Écrits AVANT le déplacement des 12 routes vers
 * src/routes/ecritures.ts, issues de 3 régions de server.ts :
 * - section « Écritures » : GET /ecritures, POST /ecritures, POST /ecritures/:id/valider,
 *   POST /ecritures/valider-masse, GET /ecritures/:id, PUT /ecritures/:id,
 *   POST /ecritures/:id/devalider, POST /ecritures/:id/annuler ;
 * - routes voisines de la section Pièces : PUT /ecritures/:id/exoneration (JUS-27),
 *   POST /ecritures/justifier-selection (JUS-36) ;
 * - section « Lettrage bancaire (AFF-04) » : POST /ecritures/lettrer, GET /lettrage.
 * Ils figent le comportement observable (URLs, statuts, codes, rôles, contrats de
 * réponse) et doivent passer SANS modification après le déplacement. Ils complètent
 * tests/api.test.ts, tests/justification.test.ts, tests/cas-limites.test.ts,
 * tests/socle-comptable.test.ts, tests/uc-rap.test.ts (qui mutent).
 * Contrats notables figés ici :
 * - routes sans requireRole (création, modification, exoneration, justifier-selection) :
 *   en SAISIE on atteint le handler (400/404/200 métier, pas 403 de rôle) ;
 * - PUT /ecritures/:id et POST /ecritures/:id/valider|devalider|annuler renvoient 403
 *   FORBIDDEN sur écriture introuvable (contrôle societeId de la route), alors que
 *   GET /ecritures/:id et PUT /ecritures/:id/exoneration renvoient 404 NOT_FOUND ;
 * - valider-masse renvoie 200 { valides, erreurs } sans bloquer sur les ids en erreur ;
 * - RG9 : journal OD → EXONEREE ; BQ sans pièce → NON_JUSTIFIEE ; exoneration JUS-27 →
 *   EXONEREE ; validation BQ 512 sans pièce → avertissement JUS-35.
 * Mutations confinées à des écritures dédiées (préfixe carac-ecritures-) et à l'OD
 * inverse d'annulation (libellé dérivé du numero, unique), nettoyées en afterAll
 * (lignes puis écritures) ; le reste est en lecture seule ou en échec avant toute
 * écriture. Seul un user SAISIE dédié est créé (nettoyé en afterAll).
 */

let token = ""; // CLOTURE (loginTest)
let tokenSaisie = ""; // SAISIE
let saisieUserId = 0;
let societeId = 0;
let exerciceId = 0;
let numeroE1 = ""; // numero de l'écriture dedicated du aller-retour (pour l'OD inverse)

const H = () => ({ Authorization: `Bearer ${token}` });
const HS = () => ({ Authorization: `Bearer ${tokenSaisie}` });

const PREFIXE = "carac-ecritures-";

/** Supprime les restes d'un run précédent (lignes + écritures + OD inverse dédiée). */
async function nettoyerEntitesDediees() {
  const filtreEcriture = {
    OR: [
      { libelle: { startsWith: PREFIXE } },
      ...(numeroE1 ? [{ libelle: `Annulation OD inverse de ${numeroE1}` }] : []),
    ],
  };
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: filtreEcriture } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: filtreEcriture }).catch(() => undefined);
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  societeId = socle.societeId;
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId } })).id;
  await nettoyerEntitesDediees();
  const hash = await argon2.hash("saisie1234");
  const u = await prisma.utilisateur.upsert({
    where: { email: "saisie-carac-ecritures@compta.local" },
    update: { role: "SAISIE", statut: "ACTIF", societeId },
    create: { email: "saisie-carac-ecritures@compta.local", passwordHash: hash, role: "SAISIE", statut: "ACTIF", societeId },
  });
  saisieUserId = u.id;
  const ls = await request(app).post("/api/v1/auth/login").send({ email: "saisie-carac-ecritures@compta.local", password: "saisie1234" });
  tokenSaisie = ls.body.token;
});

afterAll(async () => {
  await nettoyerEntitesDediees().catch(() => undefined);
  await prisma.utilisateur.delete({ where: { id: saisieUserId } }).catch(() => undefined);
  await prisma.$disconnect();
});

/** Payload de création d'une écriture OD équilibrée dédiée (pattern tests/api.test.ts). */
function payloadOD(libelle: string) {
  return {
    exerciceId,
    journalCode: "OD",
    date: "05/12/2026",
    libelle,
    lignes: [
      { compteCode: "6064", libelle: "Fournitures administratives", debit: 100, credit: 0 },
      { compteCode: "44566", libelle: "TVA sur ABS", debit: 20, credit: 0 },
      { compteCode: "401", auxiliaire: "401FOURN", libelle: "Fournisseur", debit: 0, credit: 120 },
    ],
  };
}

describe("Caractérisation Écritures — authentification (401)", () => {
  it("les 12 routes ecritures/lettrage exigent un token (401 UNAUTHORIZED)", async () => {
    const routes: Array<[string, "get" | "post" | "put"]> = [
      ["/api/v1/ecritures", "get"],
      ["/api/v1/ecritures", "post"],
      ["/api/v1/ecritures/1/valider", "post"],
      ["/api/v1/ecritures/valider-masse", "post"],
      ["/api/v1/ecritures/1", "get"],
      ["/api/v1/ecritures/1", "put"],
      ["/api/v1/ecritures/1/devalider", "post"],
      ["/api/v1/ecritures/1/annuler", "post"],
      ["/api/v1/ecritures/1/exoneration", "put"],
      ["/api/v1/ecritures/justifier-selection", "post"],
      ["/api/v1/ecritures/lettrer", "post"],
      ["/api/v1/lettrage", "get"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url);
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(401);
      expect(r.body.code).toBe("UNAUTHORIZED");
    }
  });
});

describe("Caractérisation Écritures — rôles", () => {
  it("valider, valider-masse, devalider, annuler, lettrer réservés VALIDATION|CLOTURE : 403 FORBIDDEN en SAISIE", async () => {
    const routes: Array<[string, "post"]> = [
      ["/api/v1/ecritures/999999/valider", "post"],
      ["/api/v1/ecritures/valider-masse", "post"],
      ["/api/v1/ecritures/999999/devalider", "post"],
      ["/api/v1/ecritures/999999/annuler", "post"],
      ["/api/v1/ecritures/lettrer", "post"],
    ];
    for (const [url, methode] of routes) {
      const r = await request(app)[methode](url).set(HS()).send({});
      expect(r.status, `${methode.toUpperCase()} ${url}`).toBe(403);
      expect(r.body.code).toBe("FORBIDDEN");
    }
  });

  it("POST /ecritures sans requireRole : en SAISIE, 400 (pas 403) sur exerciceId non numérique", async () => {
    const r = await request(app).post("/api/v1/ecritures").set(HS()).send({ exerciceId: "abc" });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("PUT /ecritures/:id/exoneration sans requireRole : en SAISIE, 404 (pas 403) sur écriture inexistante", async () => {
    const r = await request(app).put("/api/v1/ecritures/999999/exoneration").set(HS()).send({ exoneration: true });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("POST /ecritures/justifier-selection sans requireRole : en SAISIE, 400 (pas 403) sur ids vide", async () => {
    const r = await request(app).post("/api/v1/ecritures/justifier-selection").set(HS()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("lectures ouvertes à tout rôle authentifié : 200 en SAISIE sur GET /ecritures et GET /lettrage, 404 sur GET /ecritures/:id inexistant", async () => {
    for (const url of ["/api/v1/ecritures", "/api/v1/lettrage"]) {
      const r = await request(app).get(url).set(HS());
      expect(r.status, `GET ${url}`).toBe(200);
    }
    const g = await request(app).get("/api/v1/ecritures/999999").set(HS());
    expect(g.status).toBe(404);
    expect(g.body.code).toBe("NOT_FOUND");
  });
});

describe("Caractérisation Écritures — contrats de lecture", () => {
  it("GET /ecritures : 200 { ecritures[] } (tableau)", async () => {
    const r = await request(app).get("/api/v1/ecritures").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.ecritures)).toBe(true);
  });

  it("GET /ecritures?justification=NON_JUSTIFIEE : 200 tableau (filtre JUS-13)", async () => {
    const r = await request(app).get("/api/v1/ecritures?justification=NON_JUSTIFIEE").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.ecritures)).toBe(true);
  });

  it("GET /lettrage : 200 { lettrages[] } (tableau), filtre ?code= accepté", async () => {
    const r = await request(app).get("/api/v1/lettrage").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.lettrages)).toBe(true);
    const f = await request(app).get("/api/v1/lettrage?code=L0001").set(H());
    expect(f.status).toBe(200);
  });
});

describe("Caractérisation Écritures — validations et erreurs sans mutation", () => {
  it("POST /ecritures avec exerciceId inexistant → 404 NOT_FOUND (contrôle avant création)", async () => {
    const r = await request(app).post("/api/v1/ecritures").set(H()).send({ ...payloadOD(`${PREFIXE}inexistante`), exerciceId: 999999 });
    expect(r.status).toBe(404);
    expect(r.body.code).toBe("NOT_FOUND");
  });

  it("POST /ecritures/valider-masse sans ids → 400 BAD_REQUEST", async () => {
    const r = await request(app).post("/api/v1/ecritures/valider-masse").set(H()).send({});
    expect(r.status).toBe(400);
    expect(r.body.code).toBe("BAD_REQUEST");
  });

  it("POST /ecritures/valider-masse avec id inexistant → 200 { valides: [], erreurs: [...] } (erreurs non bloquantes, aucune mutation)", async () => {
    const r = await request(app).post("/api/v1/ecritures/valider-masse").set(H()).send({ ids: [999999] });
    expect(r.status).toBe(200);
    expect(r.body.valides).toEqual([]);
    expect(r.body.erreurs).toHaveLength(1);
    expect(r.body.erreurs[0].id).toBe(999999);
  });

  it("POST /ecritures/:id/valider|devalider|annuler sur id inexistant → 403 FORBIDDEN (contrat de ces routes : introuvable = 403)", async () => {
    for (const action of ["valider", "devalider", "annuler"]) {
      const r = await request(app).post(`/api/v1/ecritures/999999/${action}`).set(H()).send({});
      expect(r.status, `POST /ecritures/999999/${action}`).toBe(403);
      expect(r.body.code).toBe("FORBIDDEN");
    }
  });

  it("PUT /ecritures/:id sur id inexistant → 403 FORBIDDEN (contrat distinct du GET : 404)", async () => {
    const r = await request(app).put("/api/v1/ecritures/999999").set(H()).send(payloadOD(`${PREFIXE}put-inexistant`));
    expect(r.status).toBe(403);
    expect(r.body.code).toBe("FORBIDDEN");
  });

  it("POST /ecritures/justifier-selection : pieceId absent → 400 ; pièce inexistante → 404 NOT_FOUND", async () => {
    const r1 = await request(app).post("/api/v1/ecritures/justifier-selection").set(H()).send({ ids: [1] });
    expect(r1.status).toBe(400);
    expect(r1.body.code).toBe("BAD_REQUEST");
    const r2 = await request(app).post("/api/v1/ecritures/justifier-selection").set(H()).send({ ids: [999999], pieceId: 999999 });
    expect(r2.status).toBe(404);
    expect(r2.body.code).toBe("NOT_FOUND");
  });

  it("POST /ecritures/lettrer : paramètres absents → 400 ; écritures inexistantes → 422 UNPROCESSABLE", async () => {
    const r1 = await request(app).post("/api/v1/ecritures/lettrer").set(H()).send({});
    expect(r1.status).toBe(400);
    expect(r1.body.code).toBe("BAD_REQUEST");
    const r2 = await request(app).post("/api/v1/ecritures/lettrer").set(H()).send({ ecritureA: 999999, ecritureB: 999998 });
    expect(r2.status).toBe(422);
    expect(r2.body.code).toBe("UNPROCESSABLE");
  });
});

describe("Caractérisation Écritures — aller-retour métier (entités dédiées)", () => {
  it("cycle de vie complet d'une écriture OD dédiée : création 201 (BROUILLARD, RG9 EXONEREE) → GET :id → PUT modification → valider-masse → devalider → valider (avertissement null hors BQ) → annuler (ANNULEE + OD inverse) → liste filtrée", async () => {
    // Création
    const create = await request(app).post("/api/v1/ecritures").set(H()).send(payloadOD(`${PREFIXE}aller-retour`));
    expect(create.status).toBe(201);
    expect(create.body.ecriture.statut).toBe("BROUILLARD");
    expect(create.body.ecriture.statutJustification).toBe("EXONEREE"); // RG9 : journal OD (JUS-02)
    expect(create.body.ecriture.lignes).toHaveLength(3);
    const e1 = create.body.ecriture.id;
    numeroE1 = create.body.ecriture.numero;
    expect(numeroE1).toBeTruthy();

    // Lecture détaillée
    const get = await request(app).get(`/api/v1/ecritures/${e1}`).set(H());
    expect(get.status).toBe(200);
    expect(get.body.ecriture.id).toBe(e1);

    // Modification (brouillard uniquement)
    const put = await request(app).put(`/api/v1/ecritures/${e1}`).set(H()).send(payloadOD(`${PREFIXE}aller-retour-modifie`));
    expect(put.status).toBe(200);
    expect(put.body.ecriture.libelle).toBe(`${PREFIXE}aller-retour-modifie`);

    // Validation en masse
    const masse = await request(app).post("/api/v1/ecritures/valider-masse").set(H()).send({ ids: [e1] });
    expect(masse.status).toBe(200);
    expect(masse.body.erreurs).toEqual([]);
    expect(masse.body.valides.map((v: any) => v.id)).toContain(e1);

    // Dévalidation puis validation unitaire (contrat avertissement JUS-35 : null hors journal BQ)
    const devol = await request(app).post(`/api/v1/ecritures/${e1}/devalider`).set(H()).send({});
    expect(devol.status).toBe(200);
    expect(devol.body.ecriture.statut).toBe("BROUILLARD");
    const val = await request(app).post(`/api/v1/ecritures/${e1}/valider`).set(H()).send({});
    expect(val.status).toBe(200);
    expect(val.body.ecriture.statut).toBe("VALIDEE");
    expect(val.body.avertissement).toBeNull();

    // Annulation (OD inverse créée, libellé dérivé du numero unique)
    const ann = await request(app).post(`/api/v1/ecritures/${e1}/annuler`).set(H()).send({});
    expect(ann.status).toBe(200);
    expect(ann.body.ecriture.statut).toBe("ANNULEE");
    const inverse = await prisma.ecriture.findFirst({ where: { libelle: `Annulation OD inverse de ${numeroE1}` } });
    expect(inverse).toBeTruthy();

    // Liste filtrée par exercice
    const liste = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}`).set(H());
    expect(liste.status).toBe(200);
    expect(liste.body.ecritures.map((e: any) => e.id)).toContain(e1);
  });

  it("écriture BQ dédiée : RG9 NON_JUSTIFIEE → exoneration JUS-27 (EXONEREE puis retour) → annuler sur brouillard 422 → valider avec avertissement JUS-35", async () => {
    const create = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId,
      journalCode: "BQ",
      date: "10/12/2026",
      libelle: `${PREFIXE}exoneration`,
      origine: "BANQUE",
      lignes: [
        { compteCode: "6226", libelle: "Honoraires", debit: 7, credit: 0 },
        { compteCode: "512", libelle: "Banque", debit: 0, credit: 7 },
      ],
    });
    expect(create.status).toBe(201);
    expect(create.body.ecriture.statutJustification).toBe("NON_JUSTIFIEE"); // RG9 : BQ sans pièce
    const e2 = create.body.ecriture.id;

    const exoOn = await request(app).put(`/api/v1/ecritures/${e2}/exoneration`).set(H()).send({ exoneration: true, motif: "carac" });
    expect(exoOn.status).toBe(200);
    expect(exoOn.body.ecriture.exonerationJustificatif).toBe(true);
    expect(exoOn.body.statutJustification).toBe("EXONEREE"); // JUS-27

    const exoOff = await request(app).put(`/api/v1/ecritures/${e2}/exoneration`).set(H()).send({ exoneration: false });
    expect(exoOff.status).toBe(200);
    expect(exoOff.body.statutJustification).toBe("NON_JUSTIFIEE");

    const ann = await request(app).post(`/api/v1/ecritures/${e2}/annuler`).set(H()).send({});
    expect(ann.status).toBe(422); // seule une écriture VALIDEE s'annule — aucune mutation
    expect(ann.body.code).toBe("UNPROCESSABLE");

    const val = await request(app).post(`/api/v1/ecritures/${e2}/valider`).set(H()).send({});
    expect(val.status).toBe(200);
    expect(val.body.ecriture.statut).toBe("VALIDEE");
    expect(val.body.avertissement).toContain("JUS-35"); // BQ 512 validée sans pièce
  });

  it("PUT /ecritures/:id sans requireRole : un SAISIE modifie un brouillard dédié (200)", async () => {
    const create = await request(app).post("/api/v1/ecritures").set(H()).send(payloadOD(`${PREFIXE}saisie-put`));
    expect(create.status).toBe(201);
    const e3 = create.body.ecriture.id;
    const put = await request(app).put(`/api/v1/ecritures/${e3}`).set(HS()).send(payloadOD(`${PREFIXE}saisie-put-modifie`));
    expect(put.status).toBe(200);
    expect(put.body.ecriture.libelle).toBe(`${PREFIXE}saisie-put-modifie`);
  });
});
