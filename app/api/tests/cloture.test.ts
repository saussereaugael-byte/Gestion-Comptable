import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { crComparatif } from "../src/services/cloture.service";

const prisma = new PrismaClient();

// HIS-01…06 : états financiers (compte de résultat, bilan, SIG), comparaison
// d'exercices, clôture guidée (IS + soldation + verrouillage + report à nouveau),
// dérogation tracée, exports CSV/PDF.

let token = "";
let societeId = 0;
let exerciceId = 0; // exercice 2027 de la société de test
let exerciceSuivantId = 0;

beforeAll(async () => {
  const socle = await assurerSocleTest(); // socle autonome (société + exercice 2026 + PCG) même si la base est vide
  // société dédiée pour ne pas clôturer l'exercice 2026 partagé par les autres suites
  const s = await prisma.societe.create({
    data: { denomination: "Société Test Clôture", siren: "555555555", regimeFiscal: "IS", dateOuvertureExercice: "01/01/2027" },
  });
  societeId = s.id;
  const ex = await prisma.exercice.create({
    data: { societeId, annee: 2027, dateOuverture: "01/01/2027", planVersion: "2026" },
  });
  exerciceId = ex.id;
  // plan de comptes copié depuis l'exercice 2026 + journaux
  const ex2026 = await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } });
  const comptes = await prisma.compte.findMany({ where: { exerciceId: ex2026.id } });
  await prisma.compte.createMany({
    data: comptes.map((c) => ({ exerciceId, code: c.code, libelle: c.libelle, classe: c.classe, sensUsuel: c.sensUsuel })),
  });
  for (const code of ["BQ", "CA", "AC", "VE", "OD"]) {
    await prisma.journal.upsert({
      where: { societeId_code: { societeId, code } },
      update: {},
      create: { societeId, code, libelle: code },
    });
  }
  const hash = await argon2.hash("cloture1234");
  await prisma.utilisateur.create({
    data: { email: "cloture@compta.local", passwordHash: hash, role: "CLOTURE", societeId },
  });
  token = (await request(app).post("/api/v1/auth/login").send({ email: "cloture@compta.local", password: "cloture1234" })).body.token;
});

afterAll(async () => {
  // nettoyage dans l'ordre des dépendances
  const exs = await prisma.exercice.findMany({ where: { societeId } });
  for (const ex of exs) {
    const ecr = await prisma.ecriture.findMany({ where: { exerciceId: ex.id } });
    for (const e of ecr) await prisma.ligneEcriture.deleteMany({ where: { ecritureId: e.id } });
    await prisma.ecriture.deleteMany({ where: { exerciceId: ex.id } });
    await prisma.compte.deleteMany({ where: { exerciceId: ex.id } });
  }
  await prisma.exercice.deleteMany({ where: { societeId } });
  await prisma.journal.deleteMany({ where: { societeId } });
  await prisma.utilisateur.deleteMany({ where: { societeId } });
  await prisma.societe.delete({ where: { id: societeId } }).catch(() => undefined);
  await prisma.$disconnect();
});

const H = () => ({ Authorization: `Bearer ${token}` });

let tokenValidateur = "";
beforeAll(async () => {
  const hash = await argon2.hash("valid1234");
  await prisma.utilisateur.upsert({
    where: { email: "validateur-cloture@compta.local" },
    update: { role: "VALIDATION", societeId },
    create: { email: "validateur-cloture@compta.local", passwordHash: hash, role: "VALIDATION", societeId },
  });
  tokenValidateur = (await request(app).post("/api/v1/auth/login").send({ email: "validateur-cloture@compta.local", password: "valid1234" })).body.token;
});
const HV = () => ({ Authorization: `Bearer ${tokenValidateur}` });

async function creerValider(libelle: string, lignes: any[], date = "15/06/2027") {
  const c = await request(app).post("/api/v1/ecritures").set(H()).send({ exerciceId, journalCode: "OD", date, libelle, lignes });
  expect(c.status).toBe(201);
  const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set(HV());
  expect(v.status).toBe(200);
  return c.body.ecriture.id;
}

describe("HIS-01 — États financiers", () => {
  it("crée des écritures validées (vente + achat) sur l'exercice de test", async () => {
    await creerValider("Vente juin", [
      { compteCode: "411", auxiliaire: "411CLIENT", libelle: "Client", debit: 1200, credit: 0 },
      { compteCode: "707", libelle: "Vente de marchandises", debit: 0, credit: 1200 },
    ]);
    await creerValider("Achat juin", [
      { compteCode: "607", libelle: "Achats de marchandises", debit: 500, credit: 0 },
      { compteCode: "401", auxiliaire: "401FOURN", libelle: "Fournisseur", debit: 0, credit: 500 },
    ]);
  });

  it("compte de résultat par nature : produits 1200, charges 500, résultat 700", async () => {
    const r = await request(app).get(`/api/v1/etats/compte-de-resultat?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.compteDeResultat.totalProduits).toBeCloseTo(1200, 2);
    expect(r.body.compteDeResultat.totalCharges).toBeCloseTo(500, 2);
    expect(r.body.compteDeResultat.resultat).toBeCloseTo(700, 2);
    expect(r.body.compteDeResultat.lignes.find((l: any) => l.code === "70")).toBeTruthy();
    expect(r.body.compteDeResultat.lignes.find((l: any) => l.code === "60")).toBeTruthy();
  });

  it("SIG : marge commerciale 700, résultat net 700", async () => {
    const r = await request(app).get(`/api/v1/etats/sig?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    const rn = r.body.sig.find((x: any) => x.code === "RN");
    const marge = r.body.sig.find((x: any) => x.code === "MARGE");
    expect(rn.montant).toBeCloseTo(700, 2);
    expect(marge.montant).toBeCloseTo(700, 2);
  });

  it("bilan : actif = passif (411 client 1200 au débit ; 401 fourn. 500 + résultat 700 au passif)", async () => {
    const r = await request(app).get(`/api/v1/etats/bilan?exerciceId=${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.bilan.actif.total).toBeCloseTo(1200, 2);
    expect(r.body.bilan.passif.total).toBeCloseTo(1200, 2);
  });

  it("refuse les états d'un exercice d'une autre société (403)", async () => {
    const tokenTest = await loginTest();
    const r = await request(app).get(`/api/v1/etats/compte-de-resultat?exerciceId=${exerciceId}`).set("Authorization", `Bearer ${tokenTest}`);
    expect(r.status).toBe(403);
  });
});

describe("HIS-05 — Exports par exercice", () => {
  it("export CSV (tableur) du compte de résultat", async () => {
    const r = await request(app).get(`/api/v1/exports/compte-de-resultat?exerciceId=${exerciceId}&format=csv`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toMatch(/text\/csv/);
    expect(r.text).toContain("RESULTAT;;700,00");
  });

  it("export PDF du compte de résultat (PDF valide)", async () => {
    const r = await request(app).get(`/api/v1/exports/compte-de-resultat?exerciceId=${exerciceId}&format=pdf`).set(H());
    expect(r.status).toBe(200);
    expect(r.headers["content-type"]).toMatch(/application\/pdf/);
    expect(r.body.toString("latin1").slice(0, 5)).toBe("%PDF-");
  });
});

describe("HIS-06/03/04 — Clôture guidée, report à nouveau, dérogation", () => {
  it("garde-fou : dateCloture hors année de l'exercice → 422, exercice non verrouillé (ex. filtre 2022 actif côté front)", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer`).set(H()).send({ dateCloture: "31/12/2022" });
    expect(r.status).toBe(422);
    expect(r.body.code).toBe("DATE_CLOTURE_HORS_EXERCICE");
    const ex = await prisma.exercice.findUniqueOrThrow({ where: { id: exerciceId } });
    expect(ex.verrouille).toBe(false);
    expect(ex.dateCloture).toBeNull();
  });

  it("clôture l'exercice : IS 15 % (105 € car CA < 10 695 000 €), soldation 6/7 contre 120, verrouillage, exercice 2028 + report à nouveau", async () => {
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer`).set(H()).send({ dateCloture: "31/12/2027" });
    expect(r.status).toBe(200);
    expect(r.body.exercice.verrouille).toBe(true);
    expect(r.body.resultat).toBeCloseTo(595, 2); // 700 - 105 d'IS (taux réduit 15 %)
    expect(r.body.exerciceSuivant).toBeTruthy();
    exerciceSuivantId = r.body.exerciceSuivant.id;

    // un exercice passé déjà clôturé ne peut pas être re-clôturé (mécanique réservée à l'exercice en cours)
    const r2 = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer`).set(H()).send({ dateCloture: "31/12/2027" });
    expect(r2.status).toBe(422);
    expect(r2.body.message).toMatch(/déjà clôturé/i);

    // écriture d'IS 695/444 validée
    const ecritures = await prisma.ecriture.findMany({
      where: { exerciceId, statut: "VALIDEE", libelle: { contains: "impôt" } },
      include: { lignes: { include: { compte: true } } },
    });
    expect(ecritures.length).toBe(1);
    expect(ecritures[0].lignes.find((l) => l.compte.code === "695")?.debit).toBeCloseTo(105, 2);
    expect(ecritures[0].lignes.find((l) => l.compte.code === "444")?.credit).toBeCloseTo(105, 2);

    // report à nouveau sur 2028 : compte 411 au débit 1200, contrepartie 119
    const ran = await prisma.ecriture.findMany({
      where: { exerciceId: exerciceSuivantId, libelle: { contains: "Report à nouveau" } },
      include: { lignes: { include: { compte: true } } },
    });
    expect(ran.length).toBe(1);
    const l411 = ran[0].lignes.find((l) => l.compte.code === "411");
    const l119 = ran[0].lignes.find((l) => l.compte.code === "119");
    expect(l411?.debit).toBeCloseTo(1200, 2);
    expect(l119).toBeTruthy();

    // exercice verrouillé : plus de saisie possible (422)
    const c = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId, journalCode: "OD", date: "31/12/2027", libelle: "x",
      lignes: [{ compteCode: "707", libelle: "x", debit: 1, credit: 0 }, { compteCode: "411", libelle: "y", debit: 0, credit: 1 }],
    });
    expect(c.status).toBe(422);
  });

  it("HIS-05 : CR comparatif N/N-1 (export PDF) restitue les montants de N-1 même après clôture (soldation exclue)", async () => {
    const comp = await crComparatif(exerciceSuivantId);
    expect(comp.anneeN).toBe(2028);
    expect(comp.anneeN1).toBe(2027);
    // comptes 6/7 de 2027 soldés contre 120 à la clôture : restitués en colonne N-1
    const l707 = comp.lignes.find((l) => l.compte === "707");
    expect(l707).toBeTruthy();
    expect(l707!.n1).toBeCloseTo(1200, 2); // vente 2027
    const l607 = comp.lignes.find((l) => l.compte === "607");
    expect(l607!.n1).toBeCloseTo(500, 2); // achat 2027
    const l695 = comp.lignes.find((l) => l.compte === "695");
    expect(l695!.n1).toBeCloseTo(105, 2); // IS 2027 constaté à la clôture (taux réduit 15 %, hors soldation)
    // résultat N-1 reconstitué : 1200 - 500 - 105 = 595
    const benef = comp.lignes.find((l) => l.libelle === "Bénéfice ou perte");
    expect(benef!.n1).toBeCloseTo(595, 2);
  });

  it("HIS-02 : comparaison N (2028) / N-1 (2027) avec variations", async () => {
    const r = await request(app).get(`/api/v1/etats/comparaison?exerciceIds=${exerciceSuivantId},${exerciceId}`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.exerciceReference).toBe(2028);
    expect(r.body.etats.length).toBe(2);
    expect(r.body.variations.length).toBe(1);
    expect(r.body.variations[0].annee).toBe(2027);
    expect(r.body.variations[0].resultat).toHaveProperty("valeur");
  });

  it("HIS-02 : comparaison incluant une année passée sans exercice formel (paramètre annees, ex. 2022)", async () => {
    // écriture datée de 2022 dans l'exercice suivant (ouvert) — support du filtre par année
    const c = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId: exerciceSuivantId,
      journalCode: "OD",
      date: "15/03/2022",
      libelle: "Écriture datée de 2022",
      lignes: [
        { compteCode: "411", libelle: "client", debit: 100, credit: 0 },
        { compteCode: "707", libelle: "vente 2022", debit: 0, credit: 100 },
      ],
    });
    expect(c.status).toBe(201);
    const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set(HV());
    expect(v.status).toBe(200);
    const r = await request(app)
      .get(`/api/v1/etats/comparaison?exerciceIds=${exerciceSuivantId}&annees=2022,2021`)
      .set(H());
    expect(r.status).toBe(200);
    const annee2022 = r.body.etats.find((e: any) => e.annee === 2022);
    expect(annee2022).toBeTruthy();
    expect(annee2022.anneeEcritures).toBe(true);
    expect(annee2022.totalProduits).toBeCloseTo(100, 2); // CR filtré sur les écritures de 2022
    // nettoyage
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: c.body.ecriture.id } });
    await prisma.ecriture.delete({ where: { id: c.body.ecriture.id } });
  });

  it("HIS-01 : une écriture d'une année passée (ex. 2022) n'est PAS comptabilisée dans l'exercice par défaut, seulement via annee=2022", async () => {
    // CR de l'exercice ouvert (2028) avant ajout
    const crAvant = await request(app).get(`/api/v1/etats/compte-de-resultat?exerciceId=${exerciceSuivantId}`).set(H());
    expect(crAvant.status).toBe(200);
    const produitsAvant = crAvant.body.compteDeResultat.totalProduits;
    const balAvant = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceSuivantId}`).set(H());
    const credit707Avant = balAvant.body.balance.find((x: any) => x.code === "707")?.credit ?? 0;

    // écriture validée datée de 2022 dans l'exercice 2028
    const c = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId: exerciceSuivantId,
      journalCode: "OD",
      date: "15/03/2022",
      libelle: "Écriture datée de 2022 (hors exercice)",
      lignes: [
        { compteCode: "411", libelle: "client", debit: 100, credit: 0 },
        { compteCode: "707", libelle: "vente 2022", debit: 0, credit: 100 },
      ],
    });
    expect(c.status).toBe(201);
    const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set(HV());
    expect(v.status).toBe(200);

    // par défaut (sans annee) : la balance et le CR de l'exercice 2028 excluent l'écriture de 2022
    const balDef = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceSuivantId}`).set(H());
    expect(balDef.status).toBe(200);
    const c707def = balDef.body.balance.find((x: any) => x.code === "707");
    expect(c707def?.credit ?? 0).toBeCloseTo(credit707Avant, 2); // montant 2022 non inclus par défaut
    const crApres = await request(app).get(`/api/v1/etats/compte-de-resultat?exerciceId=${exerciceSuivantId}`).set(H());
    expect(crApres.body.compteDeResultat.totalProduits).toBeCloseTo(produitsAvant, 2);

    // avec annee=2022 : l'écriture de 2022 est bien comptabilisée
    const cr2022 = await request(app).get(`/api/v1/etats/compte-de-resultat?exerciceId=${exerciceSuivantId}&annee=2022`).set(H());
    expect(cr2022.body.compteDeResultat.totalProduits).toBeCloseTo(100, 2);
    const bal2022 = await request(app).get(`/api/v1/etats/balance?exerciceId=${exerciceSuivantId}&annee=2022`).set(H());
    const c7072022 = bal2022.body.balance.find((x: any) => x.code === "707");
    expect(c7072022?.credit).toBeCloseTo(100, 2);

    // nettoyage
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: c.body.ecriture.id } });
    await prisma.ecriture.delete({ where: { id: c.body.ecriture.id } });
  });

  it("HIS-04 : dérogation tracée au verrouillage (motif requis + audit)", async () => {
    const r1 = await request(app).post(`/api/v1/exercices/${exerciceId}/deverrouiller`).set(H()).send({ motif: "" });
    expect(r1.status).toBe(422);
    const r2 = await request(app).post(`/api/v1/exercices/${exerciceId}/deverrouiller`).set(H()).send({ motif: "Correction de clôture demandée par l'expert-comptable" });
    expect(r2.status).toBe(200);
    expect(r2.body.verrouille).toBe(false);
    const log = await prisma.auditLog.findFirst({ where: { action: "DEVERROUILLAGE_EXERCICE" }, orderBy: { id: "desc" } });
    expect(log?.entite).toContain("Correction de clôture");
    // on reverrouille pour l'état final propre
    await prisma.exercice.update({ where: { id: exerciceId }, data: { verrouille: true } });
  });

  it("refuse la clôture d'un exercice d'une autre société (403) et la double clôture (422)", async () => {
    const tokenTest = await loginTest();
    const r = await request(app).post(`/api/v1/exercices/${exerciceId}/cloturer`).set("Authorization", `Bearer ${tokenTest}`).send({});
    expect(r.status).toBe(403);
  });

  it("HIS-05 : les exports (FEC, CR CSV, CR PDF) suivent le filtre année de la page États (annee=2022)", async () => {
    // écriture datée de 2022 dans l'exercice 2028 (support du filtre par année)
    const c = await request(app).post("/api/v1/ecritures").set(H()).send({
      exerciceId: exerciceSuivantId,
      journalCode: "OD",
      date: "15/03/2022",
      libelle: "Vente 2022 export",
      lignes: [
        { compteCode: "411", libelle: "client", debit: 100, credit: 0 },
        { compteCode: "707", libelle: "vente 2022 export", debit: 0, credit: 100 },
      ],
    });
    expect(c.status).toBe(201);
    const v = await request(app).post(`/api/v1/ecritures/${c.body.ecriture.id}/valider`).set(HV());
    expect(v.status).toBe(200);

    // FEC filtré sur 2022 : contient l'écriture 2022, pas le report à nouveau de 2028
    const fec = await request(app).get(`/api/v1/exports/fec?exerciceId=${exerciceSuivantId}&annee=2022`).set(H());
    expect(fec.status).toBe(200);
    expect(fec.text).toContain("vente 2022 export"); // libellé de ligne de l'écriture 2022
    expect(fec.text).not.toContain("Report à nouveau");

    // CR CSV filtré sur 2022 : résultat = 100 (seule la vente de 2022)
    const csv = await request(app).get(`/api/v1/exports/compte-de-resultat?exerciceId=${exerciceSuivantId}&format=csv&annee=2022`).set(H());
    expect(csv.status).toBe(200);
    expect(csv.text).toContain("RESULTAT;;100,00");

    // CR PDF filtré sur 2022 : colonne N « Balance 2022 », colonne N-1 toujours libellée « Balance N-1 (€) »
    // (l'année N-1 effective, 2021, figure dans la période « comparatif avec 2021 »)
    const pdf = await request(app)
      .get(`/api/v1/exports/compte-de-resultat?exerciceId=${exerciceSuivantId}&format=pdf&annee=2022`)
      .set(H())
      .buffer(true)
      .parse((res: any, cb: any) => {
        const chunks: Buffer[] = [];
        res.on("data", (ch: Buffer) => chunks.push(ch));
        res.on("end", () => cb(null, Buffer.concat(chunks)));
      });
    expect(pdf.status).toBe(200);
    const { texteDepuisPdf } = await import("../src/services/pieces.service");
    const texte = texteDepuisPdf(pdf.body)!;
    expect(texte).toContain("Balance 2022");
    expect(texte).toContain("Balance N-1");
    expect(texte).toContain("comparatif avec 2021");
    expect(texte).toContain("100,00");

    // nettoyage
    await prisma.ligneEcriture.deleteMany({ where: { ecritureId: c.body.ecriture.id } });
    await prisma.ecriture.delete({ where: { id: c.body.ecriture.id } });
  });
});
