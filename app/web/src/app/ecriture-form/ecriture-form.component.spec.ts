import { ComponentFixture, TestBed } from "@angular/core/testing";
import { ActivatedRoute, provideRouter } from "@angular/router";
import { of } from "rxjs";

import { ApiService } from "../api.service";
import { EcritureFormComponent } from "./ecriture-form.component";

// Deux écritures "à extourner" (sélection multiple en amont → ?source=1,2)
const ECRITURE_1 = {
  id: 1, numero: "BQ-00038", date: "27/01/2026", libelle: "CCA assurance", journal: { code: "BQ" }, statut: "VALIDEE",
  lignes: [
    { compte: { code: "486", libelle: "Charges constatées d'avance" }, auxiliaire: null, libelle: "CCA assurance", debit: 1200, credit: 0 },
    { compte: { code: "401", libelle: "Fournisseurs" }, auxiliaire: "401ASSUR", libelle: "Fournisseur assurance", debit: 0, credit: 1200 },
  ],
};
const ECRITURE_2 = {
  id: 2, numero: "BQ-00039", date: "27/01/2026", libelle: "CCA loyer", journal: { code: "BQ" }, statut: "VALIDEE",
  lignes: [
    { compte: { code: "486", libelle: "Charges constatées d'avance" }, auxiliaire: null, libelle: "CCA loyer", debit: 800, credit: 0 },
    { compte: { code: "401", libelle: "Fournisseurs" }, auxiliaire: "401LOYER", libelle: "Fournisseur loyer", debit: 0, credit: 800 },
  ],
};

function apiStub(spy?: { creer: any[] }) {
  return {
    exercices: () => of({ exercices: [{ id: 2, annee: 2026 }], anneesEcritures: [2025, 2026] }),
    comptes: () => of({ comptes: [
      { code: "486", libelle: "Charges constatées d'avance" },
      { code: "401", libelle: "Fournisseurs" },
      { code: "616", libelle: "Primes d'assurance" },
    ] }),
    journaux: () => of({ journaux: [{ code: "OD", libelle: "Opérations diverses" }] }),
    profilsRegularisation: () => of({ profils: [] }),
    getEcriture: (id: number) => of({ ecriture: id === 1 ? ECRITURE_1 : ECRITURE_2 }),
    creerEcriture: (body: any) => { spy?.creer.push(body); return of({ ecriture: { id: 999 } }); },
    modifierEcriture: () => of({}),
  };
}

function routeStub(source: string | null) {
  const qp = {
    keys: source ? ["source"] : [],
    get: (k: string) => (k === "source" ? source : null),
  };
  return { snapshot: { paramMap: { get: () => null }, queryParamMap: qp }, queryParamMap: of(qp) };
}

async function mount(source: string | null, spy?: { creer: any[] }): Promise<ComponentFixture<EcritureFormComponent>> {
  await TestBed.configureTestingModule({
    imports: [EcritureFormComponent],
    providers: [
      provideRouter([]), // avant le stub ActivatedRoute : provideRouter fournit une route racine qui écraserait le stub sinon
      { provide: ApiService, useValue: apiStub(spy) },
      { provide: ActivatedRoute, useValue: routeStub(source) },
    ],
  }).compileComponents();
  const fixture = TestBed.createComponent(EcritureFormComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  fixture.detectChanges();
  return fixture;
}

describe("EcritureFormComponent — OD multi-extourne : structure et non-chevauchement", () => {

  it("sans source : aucun panneau latéral, layout sans classe avec-source", async () => {
    const fixture = await mount(null);
    const el: HTMLElement = fixture.nativeElement;
    expect(el.querySelector(".col-source")).toBeNull();
    expect(el.querySelector(".layout")!.classList.contains("avec-source")).toBeFalse();
  });

  it("multi-source : un seul .col-source, tous les panneaux latéraux dedans, le <form> reste hors de .col-source", async () => {
    const fixture = await mount("1,2");
    const el: HTMLElement = fixture.nativeElement;
    const layout = el.querySelector(".layout")!;
    expect(layout.classList.contains("avec-source")).toBeTrue();
    // Un seul conteneur de colonne de droite : c'est lui qui garantit que les panneaux
    // ne retombent pas sous le formulaire (grid à 2 colonnes, placement auto sinon).
    expect(el.querySelectorAll(".col-source").length).toBe(1);
    const colSource = el.querySelector(".col-source")!;
    const form = el.querySelector("form")!;
    expect(layout.contains(form)).toBeTrue();
    expect(colSource.contains(form)).toBeFalse();
    // consolidé + 2 écritures + note explicative
    const panneaux = el.querySelectorAll(".panneau-source");
    expect(panneaux.length).toBe(4);
    panneaux.forEach((p) => expect(colSource.contains(p)).toBeTrue());
  });

  it("multi-source : le formulaire et la colonne de droite ne se chevauchent pas (rects disjointes)", async () => {
    const fixture = await mount("1,2");
    const el: HTMLElement = fixture.nativeElement;
    const form = el.querySelector("form")!.getBoundingClientRect();
    const col = el.querySelector(".col-source")!.getBoundingClientRect();
    // fenêtre Karma 1280px > 900px → layout 2 colonnes : disjonction horizontale attendue
    const chevauche =
      !(col.left >= form.right - 1 || col.right <= form.left + 1 || col.top >= form.bottom - 1 || col.bottom <= form.top + 1);
    expect(chevauche).toBeFalse();
    if (window.innerWidth >= 900) {
      expect(col.left).toBeGreaterThanOrEqual(form.right - 1);
    }
  });

  it("les tableaux des panneaux sont contenus : pas de débordement horizontal (overflow-x auto + min-width 0)", async () => {
    const fixture = await mount("1,2");
    const el: HTMLElement = fixture.nativeElement;
    const panneaux = el.querySelectorAll<HTMLElement>(".panneau-source");
    expect(panneaux.length).toBeGreaterThan(0);
    panneaux.forEach((p) => {
      const style = getComputedStyle(p);
      expect(style.overflowX).toBe("auto");
      expect(p.scrollWidth).toBeLessThanOrEqual(p.clientWidth + 1);
      // les tableaux internes ne dépassent pas leur panneau
      p.querySelectorAll("table").forEach((t) => {
        expect(t.getBoundingClientRect().right).toBeLessThanOrEqual(p.getBoundingClientRect().right + 1);
      });
    });
  });

  it("multi-source : l'OD est pré-remplie avec l'inverse de la vision consolidée → Enregistrer (brouillard) opérant", async () => {
    const fixture = await mount("1,2");
    const inst = fixture.componentInstance;
    // lignes pré-remplies : inverse du consolidé (486 au crédit 2000, 401ASSUR au débit 1200, 401LOYER au débit 800)
    expect(inst.lignes.length).toBe(3);
    const l486 = inst.lignes.find((l) => l.compteCode === "486")!;
    expect(l486).toBeTruthy();
    expect(l486.credit).toBe(2000);
    expect(l486.debit).toBe(0);
    // libellé proposé automatiquement
    expect(inst.libelle).toContain("BQ-00038");
    expect(inst.libelle).toContain("BQ-00039");
    // le bouton d'enregistrement est opérant : écriture équilibrée + libellé renseigné
    expect(inst.equilibre()).toBeTrue();
    expect(!!inst.libelle).toBeTrue();
    const bouton = fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;
    expect(bouton.disabled).toBeFalse();
  });

  it("submit() appelle bien POST /ecritures (création brouillard) avec les lignes pré-remplies", async () => {
    const spy = { creer: [] as any[] };
    const fixture = await mount("1,2", spy);
    const inst = fixture.componentInstance;
    expect(inst.equilibre()).toBeTrue();
    inst.submit();
    await fixture.whenStable();
    expect(spy.creer.length).toBe(1);
    const body = spy.creer[0];
    expect(body.journalCode).toBe("OD");
    expect(body.exerciceId).toBe(2);
    expect(body.lignes.length).toBe(3);
    const d = body.lignes.reduce((s: number, l: any) => s + l.debit, 0);
    const c = body.lignes.reduce((s: number, l: any) => s + l.credit, 0);
    expect(d).toBeCloseTo(c, 2);
    expect(d).toBeGreaterThan(0);
  });

  it("champs obligatoires manquants : aucun appel API, pop-up listant les champs manquants", async () => {
    const spy = { creer: [] as any[] };
    const fixture = await mount(null, spy); // pas de source : libellé vide, lignes sans compte
    const inst = fixture.componentInstance;
    inst.submit();
    await fixture.whenStable();
    fixture.detectChanges();
    expect(spy.creer.length).toBe(0); // l'appel API n'est PAS parti
    expect(inst.erreursValidation.length).toBeGreaterThan(0);
    expect(inst.erreursValidation.some((e) => e.includes("Libellé"))).toBeTrue();
    expect(inst.erreursValidation.some((e) => e.includes("compte"))).toBeTrue();
    // la pop-up est bien rendue dans le DOM
    const modale = fixture.nativeElement.querySelector('[role="alertdialog"]');
    expect(modale).toBeTruthy();
    expect(modale.textContent).toContain("Libellé");
    // la pop-up se ferme au clic OK
    (modale.querySelector("button") as HTMLButtonElement).click();
    fixture.detectChanges();
    expect(inst.erreursValidation.length).toBe(0);
    expect(fixture.nativeElement.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("consolideSource agrège par compte + auxiliaire sur toutes les écritures sources", async () => {
    const fixture = await mount("1,2");
    const c = fixture.componentInstance.consolideSource();
    const c486 = c.find((x: any) => x.compteCode === "486");
    const c401assur = c.find((x: any) => x.compteCode === "401" && x.auxiliaire === "401ASSUR");
    const c401loyer = c.find((x: any) => x.compteCode === "401" && x.auxiliaire === "401LOYER");
    expect(c486.debit).toBe(2000); // 1200 + 800
    expect(c486.credit).toBe(0);
    expect(c401assur.credit).toBe(1200);
    expect(c401loyer.credit).toBe(800);
    expect(c.length).toBe(3); // 486, 401ASSUR, 401LOYER — pas de doublon de compte
  });
});
