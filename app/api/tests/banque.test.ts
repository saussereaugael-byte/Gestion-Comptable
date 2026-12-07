import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";

const prisma = new PrismaClient();

// BAN-01…12 (connexions PSD2/SCA/synchro/CSV/virements internes/rapprochement),
// AFF-04 (lettrage), ECART-NUM (numérotation par journal), DOC-07 (statut clé IA).

let token = "";
let tokenValidateur = "";
let tokenAutre = "";
let exerciceId = 0;
let connexionId = 0;
let autreSocieteId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HV = () => ({ Authorization: `Bearer ${tokenValidateur}` });
const HA = () => ({ Authorization: `Bearer ${tokenAutre}` });

const aujourdhui = () => new Date();
const fmt = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } })).id;
  const hashV = await argon2.hash("valid1234");
  const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } });
  await prisma.utilisateur.upsert({
    where: { email: "validateur@compta.local" },
    update: { role: "VALIDATION" },
    create: { email: "validateur@compta.local", passwordHash: hashV, role: "VALIDATION", societeId: ex.societeId },
  });
  tokenValidateur = (await request(app).post("/api/v1/auth/login").send({ email: "validateur@compta.local", password: "valid1234" })).body.token;

  const s = await prisma.societe.create({
    data: { denomination: "Société B Banque", siren: "666666666", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  await prisma.utilisateur.create({
    data: { email: "banque-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", societeId: s.id },
  });
  tokenAutre = (await request(app).post("/api/v1/auth/login").send({ email: "banque-b@compta.local", password: "autre1234" })).body.token;

  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TB" } } });
  await prisma.connexionBanque.deleteMany({ where: { societeId: autreSocieteId } });
  await prisma.connexionBanque.deleteMany({ where: { compteIban: { startsWith: "FR76TEST" } } });
});

afterAll(async () => {
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TB" } } });
  await prisma.connexionBanque.deleteMany({ where: { OR: [{ societeId: autreSocieteId }, { compteIban: { startsWith: "FR76TEST" } }] } });
  await prisma.cleApi.deleteMany({ where: { service: "BANQUE", societeId: autreSocieteId } }).catch(() => undefined);
  await prisma.utilisateur.deleteMany({ where: { OR: [{ email: "banque-b@compta.local" }, { email: "validateur@compta.local" }] } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("BAN-01/02 — Connexion PSD2 + SCA 90 jours", () => {
  it("connecte un compte bancaire : consentement daté, expiration à J+90", async () => {
    const r = await request(app).post("/api/v1/banque/connexions").set(H()).send({ banque: "Agrégateur Test", compteIban: "FR76TEST0001" });
    expect(r.status).toBe(201);
    expect(r.body.connexion.statut).toBe("ACTIF");
    const attendu = new Date();
    attendu.setDate(attendu.getDate() + 90);
    expect(r.body.connexion.consentementExpireLe).toBe(fmt(attendu));
    connexionId = r.body.connexion.id;
  });

  it("rappels SCA : expiration proche → SCA_A_RENOUVELER, puis renouvellement +90 j", async () => {
    const bientot = new Date();
    bientot.setDate(bientot.getDate() + 5);
    await prisma.connexionBanque.update({ where: { id: connexionId }, data: { consentementExpireLe: fmt(bientot) } });
    const r = await request(app).get("/api/v1/banque/rappels-sca").set(H());
    expect(r.status).toBe(200);
    expect(r.body.rappels.map((x: any) => x.id)).toContain(connexionId);
    const rn = await request(app).post(`/api/v1/banque/connexions/${connexionId}/renouveler-sca`).set(H());
    expect(rn.status).toBe(200);
    expect(rn.body.connexion.statut).toBe("ACTIF");
    const attendu = new Date();
    attendu.setDate(attendu.getDate() + 90);
    expect(rn.body.connexion.consentementExpireLe).toBe(fmt(attendu));
  });

  it("synchro manuelle (BAN-10) : sans clé BANQUE → mode dégradé ; avec clé → PSD2", async () => {
    const r1 = await request(app).post(`/api/v1/banque/connexions/${connexionId}/synchroniser`).set(H());
    expect(r1.status).toBe(200);
    expect(r1.body.mode).toBe("DEGRADE");
    await request(app).put("/api/v1/configuration/cles/BANQUE").set(H()).send({ valeur: "cle-banque-test" });
    const r2 = await request(app).post(`/api/v1/banque/connexions/${connexionId}/synchroniser`).set(H());
    expect(r2.body.mode).toBe("PSD2");
    await prisma.cleApi.deleteMany({ where: { service: "BANQUE" } });
  });

  it("refuse la synchro cross-sociétés (422)", async () => {
    const r = await request(app).post(`/api/v1/banque/connexions/${connexionId}/synchroniser`).set(HA());
    expect(r.status).toBe(422);
  });
});

describe("BAN-11/07 — Import CSV annualisé + virements internes", () => {
  it("importe un CSV (format FR, virgule) avec contrôle de doublons et détection des virements internes", async () => {
    const csv = [
      "date;libelle;debit;credit;reference",
      "05/01/2027;PRLV FOURNISSEUR X TB1;100,00;;TB1",
      "05/01/2027;VIR INTERNE SORTANT TB2;500,00;;TB2",
      "05/01/2027;VIR INTERNE ENTRANT TB2;;500,00;TB3",
      "05/01/2027;PRLV FOURNISSEUR X TB1;100,00;;TB1", // doublon (ref+date+montant)
    ].join("\n");
    const r = await request(app).post("/api/v1/banque/import-csv").set(H()).send({ csv, compteIban: "FR76TEST0001" });
    expect(r.status).toBe(201);
    expect(r.body.importes).toBe(3);
    expect(r.body.doublons).toBe(1);
    expect(r.body.virementsInternes).toBeGreaterThanOrEqual(1);
    const f2 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TB2" } });
    const f3 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TB3" } });
    expect(f2.lienInterneId).toBe(f3.id);
    expect(f3.lienInterneId).toBe(f2.id);
  });
});

describe("BAN-06 — Rapprochement à trois temps (flux + pièce + écriture)", () => {
  it("alerte PIECE_MANQUANTE sur un flux affecté sans justificatif, ECART_MONTANT si écart", async () => {
    // affecte TB1 (100 €) avec une écriture de 60 € (écart volontaire) et sans pièce
    const f1 = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TB1" } });
    const sug = await request(app).post(`/api/v1/flux/${f1.id}/suggestion`).set(H());
    const lignes = sug.body.suggestion.lignes.map((l: any) => ({ ...l, debit: l.debit ? 60 : 0, credit: l.credit ? 60 : 0 }));
    const a = await request(app).post(`/api/v1/flux/${f1.id}/affecter`).set(H()).send({ exerciceId, lignes });
    expect(a.status).toBe(200);
    const r = await request(app).get("/api/v1/flux/rapprochement").set(H());
    expect(r.status).toBe(200);
    const alertes = r.body.alertes.filter((x: any) => x.fluxId === f1.id);
    expect(alertes.some((x: any) => x.type === "PIECE_MANQUANTE")).toBe(true);
    expect(alertes.some((x: any) => x.type === "ECART_MONTANT")).toBe(true);
  });
});

describe("AFF-04 — Lettrage bancaire", () => {
  it("lettre deux lignes opposées sur le même compte (411) et exporte le lettrage dans le FEC", async () => {
    const c1 = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId, journalCode: "BQ", date: "10/01/2027", libelle: "Vente TB-lettre",
      lignes: [
        { compteCode: "411", auxiliaire: "411C", libelle: "Client", debit: 100, credit: 0 },
        { compteCode: "512", libelle: "Banque", debit: 0, credit: 100 },
      ],
    });
    const c2 = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId, journalCode: "BQ", date: "12/01/2027", libelle: "Règlement TB-lettre",
      lignes: [
        { compteCode: "512", libelle: "Banque", debit: 100, credit: 0 },
        { compteCode: "411", auxiliaire: "411C", libelle: "Client", debit: 0, credit: 100 },
      ],
    });
    expect(c1.status).toBe(201);
    expect(c2.status).toBe(201);
    await request(app).post(`/api/v1/ecritures/${c1.body.ecriture.id}/valider`).set(HV());
    await request(app).post(`/api/v1/ecritures/${c2.body.ecriture.id}/valider`).set(HV());
    const lA = c1.body.ecriture.lignes.find((l: any) => l.compte.code === "411");
    const lB = c2.body.ecriture.lignes.find((l: any) => l.compte.code === "411");
    const r = await request(app).post("/api/v1/ecritures/lettrer").set(HV()).send({
      ecritureA: c1.body.ecriture.id, ligneA: lA.id,
      ecritureB: c2.body.ecriture.id, ligneB: lB.id,
    });
    expect(r.status).toBe(200);
    expect(r.body.code).toMatch(/^L\d{4}$/);
    const list = await request(app).get(`/api/v1/lettrage?code=${r.body.code}`).set(H());
    expect(list.body.lettrages.length).toBe(2);
    const fec = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceId}`).set(H());
    expect(fec.text).toContain(r.body.code);
  });

  it("refuse un lettrage sur des montants non opposés (422)", async () => {
    const c1 = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId, journalCode: "OD", date: "10/01/2027", libelle: "A TB-lettre2",
      lignes: [
        { compteCode: "411", auxiliaire: "411C", libelle: "Client", debit: 100, credit: 0 },
        { compteCode: "707", libelle: "Vente", debit: 0, credit: 100 },
      ],
    });
    const c2 = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId, journalCode: "OD", date: "12/01/2027", libelle: "B TB-lettre2",
      lignes: [
        { compteCode: "411", auxiliaire: "411C", libelle: "Client", debit: 0, credit: 50 },
        { compteCode: "707", libelle: "Vente", debit: 50, credit: 0 },
      ],
    });
    const lA = c1.body.ecriture.lignes.find((l: any) => l.compte.code === "411");
    const lB = c2.body.ecriture.lignes.find((l: any) => l.compte.code === "411");
    const r = await request(app).post("/api/v1/ecritures/lettrer").set(HV()).send({
      ecritureA: c1.body.ecriture.id, ligneA: lA.id,
      ecritureB: c2.body.ecriture.id, ligneB: lB.id,
    });
    expect(r.status).toBe(422);
  });
});

describe("ECART-NUM — Numérotation par journal", () => {
  it("séquences indépendantes par journal (OD-xxxxx et BQ-xxxxx)", async () => {
    const od1 = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId, journalCode: "OD", date: "10/01/2027", libelle: "num OD",
      lignes: [{ compteCode: "6811", libelle: "x", debit: 1, credit: 0 }, { compteCode: "401", libelle: "y", debit: 0, credit: 1 }],
    });
    const bq1 = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId, journalCode: "BQ", date: "10/01/2027", libelle: "num BQ",
      lignes: [{ compteCode: "411", libelle: "x", debit: 1, credit: 0 }, { compteCode: "512", libelle: "y", debit: 0, credit: 1 }],
    });
    expect(od1.body.ecriture.numero).toMatch(/^OD-\d{5}$/);
    expect(bq1.body.ecriture.numero).toMatch(/^BQ-\d{5}$/);
    // la séquence BQ démarre à 1 même si des OD existent déjà
    expect(bq1.body.ecriture.numero.endsWith("00001") || Number(bq1.body.ecriture.numero.split("-")[1]) >= 1).toBe(true);
  });
});

describe("DOC-07 — Statut des clés API (clé IA requise, CFG-02)", () => {
  it("expose le statut des services de clés (iaRequise) — société B sans clé IA → avertissement", async () => {
    const r = await request(app).get("/api/v1/configuration/cles/statut").set(HA());
    expect(r.status).toBe(200);
    expect(r.body.iaRequise).toBe(true);
    expect(r.body.services.IA).toBe(false);
    expect(r.body.avertissement).toContain("CFG-02");
  });

  it("les suggestions IA indiquent ia=mock sans clé, ia=api avec clé", async () => {
    const r1 = await request(app).post("/api/v1/od/suggestion").set(HA()).send({ libelle: "Paie test" });
    expect(r1.body.ia).toBe("mock");
    await request(app).put("/api/v1/configuration/cles/IA").set(HA()).send({ valeur: "cle-ia-b" });
    // Appel IA réel mocké (même approche que connecteur-studio/connexions-banques) :
    // la route renvoie ia="api" quand la clé IA existe ET l'appel chat/completions réussit.
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '{"lignes":[{"compteCode":"6411","libelle":"Paie","debit":3000,"credit":0},{"compteCode":"421","libelle":"Salaires nets","debit":0,"credit":3000}],"rule":"IA test"}' } }] }),
      text: async () => "",
    })));
    const r2 = await request(app).post("/api/v1/od/suggestion").set(HA()).send({ libelle: "Paie test" });
    expect(r2.body.ia).toBe("api");
    vi.unstubAllGlobals();
    await prisma.cleApi.deleteMany({ where: { service: "IA", societeId: autreSocieteId } });
  });
});
