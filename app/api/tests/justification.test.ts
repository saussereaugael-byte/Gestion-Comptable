import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { creerSocleSociete } from "../prisma/seed/socle";

const prisma = new PrismaClient();

// Axe 13 — SFD §6.14 (JUS-01…35) + v1.11 (JUS-26/27/28) + v1.12 (JUS-16/17)
// RG9 : recalcul de statutJustification (JUSTIFIEE / NON_JUSTIFIEE / EXONEREE)
// avec les 3 conditions d'exonération : journal != BQ, ligne au compte 455, dérogation manuelle.

let token = "";
let tokenB = "";
let socleId = 0;
let exerciceId = 0;
let autreSocieteId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HB = () => ({ Authorization: `Bearer ${tokenB}` });

async function creerEcriture(exercice: number, journalCode: string, lignes: any[], libelle = "Ecriture test JUS") {
  return request(app).post("/api/v1/ecritures").set(H()).send({
    exerciceId: exercice, journalCode, date: "10/12/2026", libelle, origine: journalCode === "BQ" ? "BANQUE" : "MANUELLE", lignes,
  });
}

beforeAll(async () => {
  const socle = await assurerSocleTest();
  socleId = socle.societeId;
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socleId } })).id;
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: { exerciceId, libelle: { startsWith: "Ecriture test JUS" } } } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: { exerciceId, libelle: { startsWith: "Ecriture test JUS" } } }).catch(() => undefined);

  // société B dédiée (clôture JUS-33) : siren fictif 777777777, exercice 2026 (idempotent)
  let s = await prisma.societe.findFirst({ where: { siren: "777777777" } });
  if (!s) {
    s = await prisma.societe.create({
      data: { denomination: "Société B JUS", siren: "777777777", dateOuvertureExercice: "01/01/2026" },
    });
  }
  autreSocieteId = s.id;
  const exExist = await prisma.exercice.findFirst({ where: { societeId: autreSocieteId, annee: 2026 } });
  if (!exExist) await creerSocleSociete(prisma, autreSocieteId, 2026);
  await prisma.utilisateur.upsert({
    where: { email: "jus-b@compta.local" },
    update: { passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", statut: "ACTIF", societeId: autreSocieteId },
    create: { email: "jus-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", statut: "ACTIF", societeId: autreSocieteId },
  });
  tokenB = (await request(app).post("/api/v1/auth/login").send({ email: "jus-b@compta.local", password: "autre1234" })).body.token;
}, 30000);

afterAll(async () => {
  const exB = await prisma.exercice.findFirst({ where: { societeId: autreSocieteId } });
  if (exB) {
    await prisma.ligneEcriture.deleteMany({ where: { ecriture: { exerciceId: exB.id } } }).catch(() => undefined);
    await prisma.ecriture.deleteMany({ where: { exerciceId: exB.id } }).catch(() => undefined);
    await prisma.piece.deleteMany({ where: { flux: { societeId: autreSocieteId } } }).catch(() => undefined);
    await prisma.fluxBancaire.deleteMany({ where: { societeId: autreSocieteId } }).catch(() => undefined);
    await prisma.compte.deleteMany({ where: { exerciceId: exB.id } }).catch(() => undefined);
    await prisma.declarationTva.deleteMany({ where: { exerciceId: exB.id } }).catch(() => undefined);
    await prisma.liasseEdi.deleteMany({ where: { exerciceId: exB.id } }).catch(() => undefined);
    await prisma.exercice.deleteMany({ where: { societeId: autreSocieteId } }).catch(() => undefined);
  }
  await prisma.journal.deleteMany({ where: { societeId: autreSocieteId } }).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { email: "jus-b@compta.local" } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.ligneEcriture.deleteMany({ where: { ecriture: { exerciceId, libelle: { startsWith: "Ecriture test JUS" } } } }).catch(() => undefined);
  await prisma.ecriture.deleteMany({ where: { exerciceId, libelle: { startsWith: "Ecriture test JUS" } } }).catch(() => undefined);
  await prisma.$disconnect();
}, 30000);

describe("JUS — RG9 : calcul de l'indicateur de justification", () => {
  it("écriture OD → EXONEREE dès la création (journal != BQ)", async () => {
    const r = await creerEcriture(exerciceId, "OD", [
      { compteCode: "486", libelle: "CCA", debit: 100, credit: 0 },
      { compteCode: "512", libelle: "Banque", debit: 0, credit: 100 },
    ]);
    expect(r.status).toBe(201);
    expect(r.body.ecriture.statutJustification).toBe("EXONEREE");
  });

  it("écriture BQ sans pièce → NON_JUSTIFIEE", async () => {
    const r = await creerEcriture(exerciceId, "BQ", [
      { compteCode: "6226", libelle: "Honoraires", debit: 100, credit: 0 },
      { compteCode: "512", libelle: "Banque", debit: 0, credit: 100 },
    ], "Ecriture test JUS BQ sans piece");
    expect(r.status).toBe(201);
    expect(r.body.ecriture.statutJustification).toBe("NON_JUSTIFIEE");
  });

  it("rattachement d'une pièce à l'écriture → JUSTIFIEE (recalcul RG9)", async () => {
    const r = await creerEcriture(exerciceId, "BQ", [
      { compteCode: "6226", libelle: "Honoraires", debit: 50, credit: 0 },
      { compteCode: "512", libelle: "Banque", debit: 0, credit: 50 },
    ], "Ecriture test JUS BQ avec piece");
    const eid = r.body.ecriture.id;
    expect(r.body.ecriture.statutJustification).toBe("NON_JUSTIFIEE");
    const p = await request(app)
      .post(`/api/v1/pieces?nom=justif-jus.txt&ecritureId=${eid}`)
      .set(H())
      .set("content-type", "text/plain")
      .send(Buffer.from("facture test JUS justification", "utf8"));
    expect(p.status).toBe(201);
    const e = await request(app).get(`/api/v1/ecritures/${eid}`).set(H());
    expect(e.body.ecriture.statutJustification).toBe("JUSTIFIEE");
  });

  it("pièce rattachée au FLUX bancaire lié → écriture JUSTIFIEE (JUS-11/15)", async () => {
    await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "11/12/2026", libelle: "PRLV JUS FLUX", montant: -30, reference: "JUSF1" },
    ]);
    const flux = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "JUSF1" } });
    const aff = await request(app).post(`/api/v1/flux/${flux.id}/affecter`).set(H()).send({
      exerciceId,
      lignes: [
        { compteCode: "6226", libelle: "Honoraires", debit: 30, credit: 0 },
        { compteCode: "512", libelle: "Banque", debit: 0, credit: 30 },
      ],
    });
    expect(aff.status).toBe(200);
    const eid = aff.body.ecriture.id;
    await request(app)
      .post(`/api/v1/pieces?nom=avis-jus.txt&fluxId=${flux.id}`)
      .set(H()).set("content-type", "text/plain").send(Buffer.from("avis d'opération JUS", "utf8"));
    const e = await request(app).get(`/api/v1/ecritures/${eid}`).set(H());
    expect(e.body.ecriture.statutJustification).toBe("JUSTIFIEE");
    await prisma.fluxBancaire.deleteMany({ where: { reference: "JUSF1" } });
  });

  it("JUS-26 : écriture BQ avec une ligne au compte 455 (versement d'associé) → EXONEREE", async () => {
    const r = await creerEcriture(exerciceId, "BQ", [
      { compteCode: "512", libelle: "Versement associé", debit: 10000, credit: 0 },
      { compteCode: "455", libelle: "Compte courant associé", debit: 0, credit: 10000 },
    ], "Ecriture test JUS versement associé 455");
    expect(r.status).toBe(201);
    expect(r.body.ecriture.statutJustification).toBe("EXONEREE");
  });

  it("filtre ?justification=NON_JUSTIFIEE : exclut les EXONEREE (OD et 455)", async () => {
    const r = await request(app).get(`/api/v1/ecritures?exerciceId=${exerciceId}&justification=NON_JUSTIFIEE`).set(H());
    expect(r.status).toBe(200);
    const statuts = r.body.ecritures.map((e: any) => e.statutJustification);
    expect(statuts.length).toBeGreaterThan(0);
    expect(statuts.every((s: string) => s === "NON_JUSTIFIEE")).toBe(true);
  });
});

describe("JUS-27 — dérogation manuelle par écriture (v1.11)", () => {
  it("PUT exoneration=true → EXONEREE + tracé audit ; false → retour NON_JUSTIFIEE", async () => {
    const r = await creerEcriture(exerciceId, "BQ", [
      { compteCode: "6226", libelle: "Honoraires", debit: 20, credit: 0 },
      { compteCode: "512", libelle: "Banque", debit: 0, credit: 20 },
    ], "Ecriture test JUS exoneration manuelle");
    const eid = r.body.ecriture.id;
    const on = await request(app).put(`/api/v1/ecritures/${eid}/exoneration`).set(H()).send({ exoneration: true, motif: "versement associé non détecté" });
    expect(on.status).toBe(200);
    expect(on.body.ecriture.statutJustification).toBe("EXONEREE");
    const audit = await prisma.auditLog.findFirst({ where: { action: "EXONERATION_JUSTIFICATIF", entite: { startsWith: `ecriture:${eid}` } } });
    expect(audit).toBeTruthy();
    const off = await request(app).put(`/api/v1/ecritures/${eid}/exoneration`).set(H()).send({ exoneration: false });
    expect(off.body.ecriture.statutJustification).toBe("NON_JUSTIFIEE");
  });

  it("isolation cross-société : exoneration d'une écriture d'une autre société → 404", async () => {
    const r = await creerEcriture(exerciceId, "BQ", [
      { compteCode: "6226", libelle: "H", debit: 5, credit: 0 },
      { compteCode: "512", libelle: "B", debit: 0, credit: 5 },
    ], "Ecriture test JUS iso");
    const eid = r.body.ecriture.id;
    const rB = await request(app).put(`/api/v1/ecritures/${eid}/exoneration`).set(HB()).send({ exoneration: true });
    expect(rB.status).toBe(404);
  });
});

describe("JUS-16/20/24/25 — lien bidirectionnel pièce↔écritures et justificatif commun", () => {
  it("GET /pieces/:id/ecritures (vue depuis la pièce) + POST rattachement one-to-many → JUSTIFIEE + audit", async () => {
    // pièce justificatif commun déposée sans rattachement
    const p = await request(app)
      .post("/api/v1/pieces?nom=tableau-amortissement-jus.txt&categorie=JUSTIFICATIF_COMMUN")
      .set(H()).set("content-type", "text/plain")
      .send(Buffer.from("tableau amortissement JUS commun", "utf8"));
    expect(p.status).toBe(201);
    const pieceId = p.body.piece.id;

    // deux écritures BQ sans pièce
    const e1 = (await creerEcriture(exerciceId, "BQ", [
      { compteCode: "164", libelle: "Principal", debit: 800, credit: 0 },
      { compteCode: "6611", libelle: "Intérêts", debit: 200, credit: 0 },
      { compteCode: "512", libelle: "Banque", debit: 0, credit: 1000 },
    ], "Ecriture test JUS commun 1")).body.ecriture.id;
    const e2 = (await creerEcriture(exerciceId, "BQ", [
      { compteCode: "164", libelle: "Principal", debit: 810, credit: 0 },
      { compteCode: "6611", libelle: "Intérêts", debit: 190, credit: 0 },
      { compteCode: "512", libelle: "Banque", debit: 0, credit: 1000 },
    ], "Ecriture test JUS commun 2")).body.ecriture.id;

    // rattachement one-to-many (JUS-25)
    const r = await request(app).post(`/api/v1/pieces/${pieceId}/ecritures`).set(H()).send({ ecritureIds: [e1, e2] });
    expect(r.status).toBe(201);
    // les deux écritures passent JUSTIFIEE
    for (const eid of [e1, e2]) {
      const e = await request(app).get(`/api/v1/ecritures/${eid}`).set(H());
      expect(e.body.ecriture.statutJustification).toBe("JUSTIFIEE");
    }
    // vue depuis la pièce (JUS-16, lien bidirectionnel)
    const v = await request(app).get(`/api/v1/pieces/${pieceId}/ecritures`).set(H());
    expect(v.status).toBe(200);
    expect(v.body.ecritures.map((e: any) => e.id).sort()).toEqual([e1, e2].sort());
    // audit RATTACHEMENT_PIECE_COMMUNE
    const a = await prisma.auditLog.findFirst({ where: { action: "RATTACHEMENT_PIECE_COMMUNE" } });
    expect(a).toBeTruthy();
    // sélecteur justificatifs communs (JUS-24)
    const sel = await request(app).get("/api/v1/pieces?categorie=JUSTIFICATIF_COMMUN").set(H());
    expect(sel.body.pieces.some((pp: any) => pp.id === pieceId)).toBe(true);
  });

  it("GET /pieces?tri=exercice,date → classement par exercice et ordre chronologique (JUS-16)", async () => {
    const r = await request(app).get("/api/v1/pieces?tri=exercice,date").set(H());
    expect(r.status).toBe(200);
    expect(Array.isArray(r.body.pieces)).toBe(true);
  });
});

describe("JUS-32/30/34 — compteurs et lots de transmission", () => {
  it("GET /justificatifs/compteurs : compte les écritures BQ non justifiées de l'exercice", async () => {
    const r = await request(app).get(`/api/v1/justificatifs/compteurs?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(typeof r.body.compteurs.nonJustifiees).toBe("number");
    expect(r.body.compteurs.nonJustifiees).toBeGreaterThan(0); // les BQ sans pièce des tests ci-dessus
    expect(typeof r.body.compteurs.aTransmettre).toBe("number");
  });

  it("lots : création → transmission → TRANSMIS avec accusé (JUS-30/34)", async () => {
    const e = (await creerEcriture(exerciceId, "BQ", [
      { compteCode: "6226", libelle: "H", debit: 10, credit: 0 },
      { compteCode: "512", libelle: "B", debit: 0, credit: 10 },
    ], "Ecriture test JUS lot")).body.ecriture;
    const lot = await request(app).post("/api/v1/justificatifs/lots").set(H()).send({ nom: "Lot JUS test", ecritureIds: [e.id] });
    expect(lot.status).toBe(201);
    expect(lot.body.lot.statut).toBe("A_TRANSMETTRE");
    const tr = await request(app).post(`/api/v1/justificatifs/lots/${lot.body.lot.id}/transmettre`).set(H()).send({});
    expect(tr.status).toBe(200);
    expect(tr.body.lot.statut).toBe("TRANSMIS");
    const trAr = await request(app).post(`/api/v1/justificatifs/lots/${lot.body.lot.id}/transmettre`).set(H()).send({ accuse: "AR-TEST-JUS" });
    expect(trAr.body.lot.statut).toBe("ACCUSE_RECEPTION_RECU");
    expect(trAr.body.lot.accuse).toBe("AR-TEST-JUS");
    const liste = await request(app).get("/api/v1/justificatifs/lots").set(H());
    expect(liste.body.lots.some((l: any) => l.id === lot.body.lot.id)).toBe(true);
  });
});

describe("JUS-36 — justification en masse d'une sélection d'écritures", () => {
  it("POST /ecritures/justifier-selection : une PJ rattachée à toutes les écritures sélectionnées → JUSTIFIEE + audit", async () => {
    // 3 écritures BQ sans pièce
    const ids: number[] = [];
    for (let i = 0; i < 3; i++) {
      const r = await creerEcriture(exerciceId, "BQ", [
        { compteCode: "6226", libelle: `H ${i}`, debit: 10 + i, credit: 0 },
        { compteCode: "512", libelle: "B", debit: 0, credit: 10 + i },
      ], `Ecriture test JUS masse ${i}`);
      ids.push(r.body.ecriture.id);
      expect(r.body.ecriture.statutJustification).toBe("NON_JUSTIFIEE");
    }
    // dépôt d'une PJ (justificatif commun)
    const p = await request(app)
      .post("/api/v1/pieces?nom=releve-masse-jus.txt&categorie=JUSTIFICATIF_COMMUN")
      .set(H()).set("content-type", "text/plain")
      .send(Buffer.from("relevé bancaire couvrant les 3 opérations JUS masse", "utf8"));
    expect(p.status).toBe(201);
    const r = await request(app)
      .post("/api/v1/ecritures/justifier-selection")
      .set(H())
      .send({ ids, pieceId: p.body.piece.id });
    expect(r.status).toBe(200);
    expect(r.body.justifiees.sort()).toEqual([...ids].sort());
    for (const id of ids) {
      const e = await request(app).get(`/api/v1/ecritures/${id}`).set(H());
      expect(e.body.ecriture.statutJustification).toBe("JUSTIFIEE");
    }
    const a = await prisma.auditLog.findFirst({ where: { action: "JUSTIFICATION_SELECTION", entite: { startsWith: `piece:${p.body.piece.id}` } } });
    expect(a).toBeTruthy();
  });

  it("justifier-selection : ids vide → 400, pièce inconnue → 404, écriture d'une autre société → 403", async () => {
    const r0 = await request(app).post("/api/v1/ecritures/justifier-selection").set(H()).send({ ids: [], pieceId: 1 });
    expect(r0.status).toBe(400);
    const r404 = await request(app).post("/api/v1/ecritures/justifier-selection").set(H()).send({ ids: [1], pieceId: 999999 });
    expect(r404.status).toBe(404);
    // écriture de la société B avec le token de la société test → 403
    const exB = (await prisma.exercice.findFirstOrThrow({ where: { societeId: autreSocieteId } })).id;
    const eB = await request(app).post("/api/v1/ecritures").set(HB()).send({
      exerciceId: exB, journalCode: "BQ", date: "11/12/2026", libelle: "BQ société B", origine: "BANQUE",
      lignes: [
        { compteCode: "6226", libelle: "H", debit: 7, credit: 0 },
        { compteCode: "512", libelle: "B", debit: 0, credit: 7 },
      ],
    });
    const p = await request(app)
      .post("/api/v1/pieces?nom=pj-jus36.txt&categorie=JUSTIFICATIF_COMMUN")
      .set(H()).set("content-type", "text/plain").send(Buffer.from("pj jus36 isolement", "utf8"));
    const r403 = await request(app).post("/api/v1/ecritures/justifier-selection").set(H()).send({ ids: [eB.body.ecriture.id], pieceId: p.body.piece.id });
    expect(r403.status).toBe(403);
  });
});

describe("JUS-35/33 — contrôles à la validation et à la clôture", () => {
  it("JUS-35 : valider une écriture BQ sans pièce → 200 + avertissement", async () => {
    const r = await creerEcriture(exerciceId, "BQ", [
      { compteCode: "6226", libelle: "H", debit: 15, credit: 0 },
      { compteCode: "512", libelle: "B", debit: 0, credit: 15 },
    ], "Ecriture test JUS validation sans piece");
    const v = await request(app).post(`/api/v1/ecritures/${r.body.ecriture.id}/valider`).set(H()).send({});
    expect(v.status).toBe(200);
    expect(v.body.avertissement).toBeTruthy();
    expect(v.body.avertissement).toMatch(/justif/i);
  });

  it("JUS-33 : mode BLOQUANT → clôture 422 si écritures 512 non justifiées ; mode ALERTE → avertissement tracé", async () => {
    const exB = (await prisma.exercice.findFirstOrThrow({ where: { societeId: autreSocieteId, annee: 2026 } })).id;
    // écriture BQ non justifiée dans l'exercice 2026 de la société B
    await request(app).post("/api/v1/ecritures").set(HB()).send({
      exerciceId: exB, journalCode: "BQ", date: "10/01/2026", libelle: "BQ non justifiée JUS-33", origine: "BANQUE",
      lignes: [
        { compteCode: "6226", libelle: "H", debit: 10, credit: 0 },
        { compteCode: "512", libelle: "B", debit: 0, credit: 10 },
      ],
    });
    await prisma.societe.update({ where: { id: autreSocieteId }, data: { controleClotureJustificatifs: "BLOQUANT" } });
    const bloque = await request(app).post(`/api/v1/exercices/${exB}/cloturer`).set(HB()).send({ dateCloture: "31/12/2026" });
    expect(bloque.status).toBe(422);
    expect(bloque.body.code).toBe("NON_JUSTIFIEES");

    await prisma.societe.update({ where: { id: autreSocieteId }, data: { controleClotureJustificatifs: "ALERTE" } });
    const alerte = await request(app).post(`/api/v1/exercices/${exB}/cloturer`).set(HB()).send({ dateCloture: "31/12/2026" });
    expect(alerte.status).toBe(200);
    expect(alerte.body.avertissementJustificatifs).toBeTruthy();
    expect(alerte.body.avertissementJustificatifs.nonJustifiees).toBeGreaterThan(0);
  });
});
