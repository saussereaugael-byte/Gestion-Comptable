import { describe, it, expect, beforeAll, afterAll } from "vitest";
import request from "supertest";
import argon2 from "argon2";
import app from "../src/server";
import { PrismaClient } from "@prisma/client";
import { assurerSocleTest, loginTest } from "./helpers";
import { parserTableauAmortissement, normaliserTiers } from "../src/services/affectation.service";
import { extraireTexte } from "../src/services/pieces.service";

const prisma = new PrismaClient();

// AFF-09/10/12 + UC-RAP-01/02 : sélection « même fournisseur, créancier ou client »,
// « Suggérer l'affectation » depuis un document déposé, ventilation propre par échéance.

let token = "";
let tokenAutre = "";
let exerciceId = 0;
let premierFluxId = 0;
let ids12: number[] = [];
let pieceId = 0;
let autreSocieteId = 0;

const H = () => ({ Authorization: `Bearer ${token}` });
const HA = () => ({ Authorization: `Bearer ${tokenAutre}` });

const MOIS = ["Janvier", "Février", "Mars", "Avril", "Mai", "Juin", "Juillet", "Août", "Septembre", "Octobre", "Novembre", "Décembre"];

beforeAll(async () => {
  const socle = await assurerSocleTest();
  token = await loginTest();
  exerciceId = (await prisma.exercice.findFirstOrThrow({ where: { annee: 2026, societeId: socle.societeId } })).id;

  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TRAP" } } });
  const lignes = MOIS.map((m, i) => ({
    date: `05/${String(i + 1).padStart(2, "0")}/2026`,
    libelle: `PRLV SEPA CREDIT IMMOBILIER ${m.toUpperCase()} TRAP`,
    montant: -1000,
    reference: `TRAP${i + 1}`,
  }));
  lignes.push({ date: "05/01/2026", libelle: "PRLV SEPA FOURNISSEUR Z TRAP", montant: -30, reference: "TRAPZ" });
  const r = await request(app).post("/api/v1/flux/import").set(H()).send(lignes);
  expect(r.status).toBe(201);
  const flux = await prisma.fluxBancaire.findMany({ where: { reference: { startsWith: "TRAP" } } });
  ids12 = flux
    .filter((f) => f.reference !== "TRAPZ")
    .sort((a, b) => Number(a.reference!.slice(4)) - Number(b.reference!.slice(4)))
    .map((f) => f.id);
  premierFluxId = flux.find((f) => f.reference === "TRAP1")!.id;
  expect(ids12.length).toBe(12);

  const s = await prisma.societe.create({
    data: { denomination: "Société B UC-RAP", siren: "333333333", dateOuvertureExercice: "01/01/2026" },
  });
  autreSocieteId = s.id;
  await prisma.utilisateur.create({
    data: { email: "ucrap-b@compta.local", passwordHash: await argon2.hash("autre1234"), role: "CLOTURE", societeId: s.id },
  });
  tokenAutre = (await request(app).post("/api/v1/auth/login").send({ email: "ucrap-b@compta.local", password: "autre1234" })).body.token;
});

afterAll(async () => {
  await prisma.piece.deleteMany({ where: { flux: { reference: { startsWith: "TRAP" } } } }).catch(() => undefined);
  await prisma.fluxBancaire.deleteMany({ where: { reference: { startsWith: "TRAP" } } });
  await prisma.utilisateur.deleteMany({ where: { email: "ucrap-b@compta.local" } }).catch(() => undefined);
  await prisma.societe.delete({ where: { id: autreSocieteId } }).catch(() => undefined);
  await prisma.$disconnect();
});

describe("AFF-09 — sélection du même fournisseur / créancier / client", () => {
  it("normalise un tiers depuis un libellé bancaire", () => {
    expect(normaliserTiers("PRLV SEPA CREDIT IMMOBILIER JANVIER TRAP")).toBe("CREDIT IMMOBILIER TRAP");
    expect(normaliserTiers("VIR INST RECU CLIENT DUPONT 123")).toBe("RECU CLIENT DUPONT");
  });

  it("retourne toutes les lignes du même tiers (12 prélèvements crédit), hors autre tiers", async () => {
    const r = await request(app).get(`/api/v1/flux/memes-tiers?fluxId=${premierFluxId}`).set(H());
    expect(r.status).toBe(200);
    const ids = r.body.flux.map((f: any) => f.id);
    expect(ids.length).toBe(12);
    for (const id of ids12) expect(ids).toContain(id);
    expect(r.body.flux.every((f: any) => f.tiers === "CREDIT IMMOBILIER TRAP")).toBe(true);
  });

  it("AFF-03 : aucune suggestion n'est générée automatiquement à l'import", async () => {
    const f = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: premierFluxId } });
    expect(f.suggestion).toBeNull();
  });

  it("refuse la sélection cross-sociétés (422)", async () => {
    const r = await request(app).get(`/api/v1/flux/memes-tiers?fluxId=${premierFluxId}`).set(HA());
    expect(r.status).toBe(422);
  });
});

describe("Parser de tableau d'amortissement (AFF-12)", () => {
  it("parse principal + intérêts par mois, et les formats CSV/keywords", () => {
    const texte = [
      "Tableau d'amortissement prêt",
      "Janvier 800,00 200,00",
      "Février 810,00 190,00",
      "01/03/2026;1000,00;820,00;180,00",
      "Avril principal 830,00 intérêts 170,00",
      "Mai 840,00",
    ].join("\n");
    const v = parserTableauAmortissement(texte);
    expect(v.length).toBe(5);
    expect(v[0]).toMatchObject({ principal: 800, interets: 200, montant: 1000 });
    expect(v[1]).toMatchObject({ principal: 810, interets: 190 });
    expect(v[2]).toMatchObject({ montant: 1000, principal: 820, interets: 180 });
    expect(v[3]).toMatchObject({ principal: 830, interets: 170 });
    expect(v[4]).toMatchObject({ montant: 840, principal: 0, interets: 0 });
  });

  it("parse un tableau d'amortissement HTML (en-têtes mensualité/intérêts/principal) sans inverser principal et intérêts", () => {
    // extrait fidèle du HTML généré (tableau 2025) : en-tête + 2 lignes de données + note avec « assurance non incluse »
    const html = [
      "<table><thead><tr><th>N° échéance</th><th>Mois</th><th class=\"num\">Mensualité</th><th class=\"num\">Intérêts (courants + ICNE 2022 remboursés)</th><th class=\"num\">Principal (capital)</th><th class=\"num\">Capital restant dû</th></tr></thead><tbody>",
      "<tr><td>25</td><td>janvier 2025</td><td class=\"num\">913,37 €</td><td class=\"num\">387,32 €</td><td class=\"num\">526,05 €</td><td class=\"num\">193 133,40 €</td></tr>",
      "<tr><td>26</td><td>février 2025</td><td class=\"num\">913,37 €</td><td class=\"num\">386,27 €</td><td class=\"num\">527,10 €</td><td class=\"num\">192 606,30 €</td></tr>",
      "</tbody></table>",
      "<p>assurance décès-invalidité non incluse — différé avr.–déc. 2022, intérêts capitalisés : 3 324,21 € capitalisés</p>",
    ].join("\n");
    const texte = extraireTexte("tableau-amortissement-2025.html", "text/html", Buffer.from(html, "utf8"))!;
    expect(texte).not.toContain("<td"); // balises supprimées
    const v = parserTableauAmortissement(texte);
    expect(v.length).toBe(2);
    // ordre réel des colonnes : mensualité, intérêts, principal — PAS d'inversion
    expect(v[0]).toMatchObject({ mois: expect.stringMatching(/janv/i), montant: 913.37, interets: 387.32, principal: 526.05 });
    expect(v[1]).toMatchObject({ interets: 386.27, principal: 527.10 });
    // jamais d'échéance à intérêts = 0 ici (sinon bascule à tort sur le compte charge 616)
    expect(v.every((x) => x.interets > 0)).toBe(true);
    // la note parasite « déc. 2022 … 3 324,21 € » (1 seul nombre) n'est pas une échéance
    expect(v.every((x) => Math.abs(x.montant - 3324.21) > 0.01)).toBe(true);
    // février accentué correctement mappé (mois 2)
    expect(v[1].moisNum).toBe(2);
  });
});

describe("UC-RAP-01 — ventilation propre par échéance depuis le document déposé", () => {
  it("dépose le tableau d'amortissement (12 échéances) en pièce du premier flux", async () => {
    const lignes = MOIS.map((m, i) => {
      const principal = 800 + i * 10; // 800 → 910
      const interets = 200 - i * 10; // 200 → 90
      return `${m} ${principal.toFixed(2).replace(".", ",")} ${(interets).toFixed(2).replace(".", ",")}`;
    });
    const contenu = Buffer.from("Tableau d'amortissement\n" + lignes.join("\n") + "\n", "utf8");
    const r = await request(app)
      .post(`/api/v1/pieces?nom=tableau_amortissement.txt&fluxId=${premierFluxId}`)
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(r.status).toBe(201);
    pieceId = r.body.piece.id;
  });

  it("« Suggérer l'affectation » propose une ventilation DISTINCTE par ligne (12 mois = 12 paires 164/6611)", async () => {
    const r = await request(app)
      .post("/api/v1/flux/suggestion-document")
      .set(H())
      .send({ fluxIds: ids12, pieceIds: [pieceId] });
    expect(r.status).toBe(200);
    expect(r.body.suggestions.length).toBe(12);
    const s0 = r.body.suggestions[0];
    const s11 = r.body.suggestions[11];
    expect(s0.suggestion.source).toBe("IA_DOCUMENT");
    expect(s0.suggestion.ventilation).toMatchObject({ principal: 800, interets: 200 });
    expect(s11.suggestion.ventilation).toMatchObject({ principal: 910, interets: 90 });
    // lignes proposées : D 164 principal / D 6611 intérêts / C 512 banque
    const lignes0 = s0.suggestion.lignes;
    expect(lignes0[0]).toMatchObject({ compteCode: "164", debit: 800 });
    expect(lignes0[1]).toMatchObject({ compteCode: "6611", debit: 200 });
    expect(lignes0[2]).toMatchObject({ compteCode: "512", credit: 1000 });
    // la suggestion est enregistrée sur chaque flux, sans appliquer d'écriture (AFF-03)
    const f = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: ids12[0] } });
    expect(f.suggestion).toContain("IA_DOCUMENT");
    expect(f.statut).toBe("A_AFFECTER");
    expect(f.ecritureId).toBeNull();
  });

  it("suggestion individuelle (bouton IA) : lit le tableau d'amortissement déposé sur le flux et prend la ventilation du mois du flux", async () => {
    // flux de février 2025 + pièce = extrait du tableau d'amortissement HTML (avec en-tête mensualité)
    await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "05/02/2025", libelle: "PRLV CREDIT IMMO FEVRIER 2025 TRAPDOC", montant: -913.37, reference: "TRAPDOC1" },
    ]);
    const f = await prisma.fluxBancaire.findFirstOrThrow({ where: { reference: "TRAPDOC1" } });
    const html = [
      "<table><thead><tr><th>N° échéance</th><th>Mois</th><th class=\"num\">Mensualité</th><th class=\"num\">Intérêts</th><th class=\"num\">Principal</th><th class=\"num\">Capital restant dû</th></tr></thead><tbody>",
      "<tr><td>28</td><td>février 2025</td><td class=\"num\">913,37 €</td><td class=\"num\">385,46 €</td><td class=\"num\">527,91 €</td><td class=\"num\">191 539,52 €</td></tr>",
      "<tr><td>29</td><td>mars 2025</td><td class=\"num\">913,37 €</td><td class=\"num\">384,14 €</td><td class=\"num\">529,23 €</td><td class=\"num\">191 010,29 €</td></tr>",
      "</tbody></table>",
    ].join("\n");
    const p = await request(app).post(`/api/v1/pieces?nom=tableau.html&fluxId=${f.id}`).set(H()).set("Content-Type", "text/html").send(Buffer.from(html, "utf8"));
    expect(p.status).toBe(201);
    const r = await request(app).post(`/api/v1/flux/${f.id}/suggestion`).set(H());
    expect(r.status).toBe(200);
    expect(r.body.suggestion.source).toBe("IA_DOCUMENT");
    expect(r.body.suggestion.rule).toContain("févr");
    const lignes = r.body.suggestion.lignes;
    expect(lignes[0]).toMatchObject({ compteCode: "164", debit: 527.91 });
    expect(lignes[1]).toMatchObject({ compteCode: "6611", debit: 385.46 });
    expect(lignes[2].compteCode).toBe("512");
    expect(lignes[2].credit).toBeCloseTo(913.37, 2);
  });

  it("repli sans pieceIds : les pièces rattachées aux flux sélectionnés sont lues automatiquement", async () => {
    const r = await request(app)
      .post("/api/v1/flux/suggestion-document")
      .set(H())
      .send({ fluxIds: ids12 }); // aucun pieceIds : la pièce déposée sur premierFluxId doit être trouvée via fluxId
    expect(r.status).toBe(200);
    expect(r.body.suggestions.length).toBe(12);
  });

  it("mapping par DATE : chaque flux bancaire reçoit l'échéance de son mois/année, pas par ordre d'index", async () => {
    // deux flux volontairement dans l'ordre inverse du document
    await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "05/03/2026", libelle: "PRLV CREDIT IMMOBILIER MARS TRAPDATE", montant: -1000, reference: "TRAPDATE-MARS" },
      { date: "05/01/2026", libelle: "PRLV CREDIT IMMOBILIER JANVIER TRAPDATE", montant: -1000, reference: "TRAPDATE-JANV" },
    ]);
    const flux = await prisma.fluxBancaire.findMany({ where: { reference: { startsWith: "TRAPDATE" } } });
    const idMars = flux.find((f) => f.reference === "TRAPDATE-MARS")!.id;
    const idJanv = flux.find((f) => f.reference === "TRAPDATE-JANV")!.id;
    // document avec années explicites, lignes dans l'ordre janvier puis mars
    const contenu = Buffer.from("Tableau d'amortissement\nJanvier 2026 800,00 200,00\nMars 2026 700,00 300,00\n", "utf8");
    const p = await request(app).post(`/api/v1/pieces?nom=tableau_dates.txt&fluxId=${idMars}`).set(H()).set("Content-Type", "text/plain").send(contenu);
    expect(p.status).toBe(201);
    const r = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({ fluxIds: [idMars, idJanv], pieceIds: [p.body.piece.id] });
    expect(r.status).toBe(200);
    const parId = Object.fromEntries(r.body.suggestions.map((s: any) => [s.fluxId, s.suggestion.ventilation]));
    // le flux de MARS 2026 reçoit l'échéance de mars (700/300), pas celle de janvier
    expect(parId[idMars]).toMatchObject({ moisNum: 3, annee: 2026, principal: 700, interets: 300 });
    expect(parId[idJanv]).toMatchObject({ moisNum: 1, annee: 2026, principal: 800, interets: 200 });
  });

  it("validation groupée applique les 12 ventilations propres en un seul acte", async () => {
    const r = await request(app).post("/api/v1/flux/valider-selection").set(H()).send({ exerciceId, ids: ids12 });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(12);
    // la 1ère écriture (janvier) : 164=800 / 6611=200 ; la 12e (décembre) : 164=910 / 6611=90
    const e1 = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: ids12[0] }, include: { } });
    const ecriture1 = await prisma.ecriture.findUniqueOrThrow({ where: { id: e1.ecritureId! }, include: { lignes: { include: { compte: true } } } });
    const d164 = ecriture1.lignes.find((l) => l.compte.code === "164")!;
    const d6611 = ecriture1.lignes.find((l) => l.compte.code === "6611")!;
    expect(d164.debit).toBeCloseTo(800, 2);
    expect(d6611.debit).toBeCloseTo(200, 2);
    const e12 = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: ids12[11] } });
    const ecriture12 = await prisma.ecriture.findUniqueOrThrow({ where: { id: e12.ecritureId! }, include: { lignes: { include: { compte: true } } } });
    expect(ecriture12.lignes.find((l) => l.compte.code === "164")!.debit).toBeCloseTo(910, 2);
    expect(ecriture12.lignes.find((l) => l.compte.code === "6611")!.debit).toBeCloseTo(90, 2);
  });

  it("AFF-12 : ventilation modifiable mois par mois avant validation (lignesParFlux)", async () => {
    // deux nouveaux flux + un échéancier de 2 lignes
    await request(app).post("/api/v1/flux/import").set(H()).send([
      { date: "05/01/2027", libelle: "PRLV SEPA ASSURANCE TRAP2", montant: -50, reference: "TRAP13" },
      { date: "05/02/2027", libelle: "PRLV SEPA ASSURANCE TRAP2", montant: -60, reference: "TRAP14" },
    ]);
    const flux = await prisma.fluxBancaire.findMany({ where: { reference: { in: ["TRAP13", "TRAP14"] } } });
    const ids = flux.map((f) => f.id);
    const contenu = Buffer.from("Échéancier primes\nJanvier 50,00\nFévrier 60,00\n", "utf8");
    const p = await request(app)
      .post(`/api/v1/pieces?nom=echeancier.txt&fluxId=${ids[0]}`)
      .set(H())
      .set("Content-Type", "text/plain")
      .send(contenu);
    expect(p.status).toBe(201);
    const sug = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({ fluxIds: ids, pieceIds: [p.body.piece.id] });
    expect(sug.status).toBe(200);
    expect(sug.body.suggestions[0].suggestion.lignes[0].compteCode).toBe("616"); // échéancier simple → charge
    // l'utilisateur modifie la ventilation du 1er flux avant validation
    const r = await request(app).post("/api/v1/flux/valider-selection").set(H()).send({
      exerciceId,
      ids,
      lignesParFlux: {
        [ids[0]]: [
          { compteCode: "6226", libelle: "modifié manuellement", debit: 50, credit: 0 },
          { compteCode: "512", libelle: "Banque", debit: 0, credit: 50 },
        ],
      },
    });
    expect(r.status).toBe(200);
    expect(r.body.valides).toBe(2);
    const f0 = await prisma.fluxBancaire.findUniqueOrThrow({ where: { id: ids[0] } });
    const e0 = await prisma.ecriture.findUniqueOrThrow({ where: { id: f0.ecritureId! }, include: { lignes: { include: { compte: true } } } });
    expect(e0.lignes.find((l) => l.compte.code === "6226")).toBeTruthy();
    expect(e0.lignes.find((l) => l.compte.code === "6226")!.libelle).toBe("modifié manuellement");
  });

  it("422 si aucun document déposé, 400 si fluxIds vide", async () => {
    const r1 = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({ fluxIds: [999999] });
    expect([404, 422]).toContain(r1.status);
    const r2 = await request(app).post("/api/v1/flux/suggestion-document").set(H()).send({ fluxIds: [] });
    expect(r2.status).toBe(400);
  });
});
