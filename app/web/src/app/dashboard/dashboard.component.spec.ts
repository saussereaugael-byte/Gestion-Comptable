import { DashboardComponent } from "./dashboard.component";

// Graphique « Trésorerie mensuelle » : la courbe démarre du solde reporté de l'année passée
// (dernier solde du 512 avant le 01/01/N) et non de 0, et la ligne est lissée (Bézier).

function composant(): DashboardComponent {
  return new DashboardComponent({} as any);
}

describe("DashboardComponent — courbe trésorerie mensuelle", () => {
  it("démarre du solde reporté de l'année N-1 (et non de 0) quand l'année n'a pas encore d'écriture en janvier", () => {
    const c = composant();
    c.anneeSelectionnee = 2026;
    (c as any).calculerCourbeTresorerie([
      { date: "15/12/2025", solde: 500 }, // solde au 31/12/2025 = solde reporté
      { date: "15/03/2026", solde: 700 }, // première écriture de 2026 en mars
      { date: "15/06/2026", solde: 650 },
    ]);
    expect(c.courbe[0].solde).toBe(500); // janvier = solde d'ouverture
    expect(c.courbe[1].solde).toBe(500); // février idem (report)
    expect(c.courbe[2].solde).toBe(700); // mars
    expect(c.courbe[11].solde).toBe(650); // décembre = dernier solde connu
  });

  it("sans écriture antérieure, le solde d'ouverture est 0", () => {
    const c = composant();
    c.anneeSelectionnee = 2026;
    (c as any).calculerCourbeTresorerie([{ date: "15/03/2026", solde: 700 }]);
    expect(c.courbe[0].solde).toBe(0);
    expect(c.courbe[2].solde).toBe(700);
  });

  it("la ligne est lissée : chemin en courbes de Bézier (C…), pas des segments droits (L… entre les points)", () => {
    const c = composant();
    c.anneeSelectionnee = 2026;
    (c as any).calculerCourbeTresorerie([
      { date: "15/01/2026", solde: 100 },
      { date: "15/02/2026", solde: 300 },
      { date: "15/03/2026", solde: 200 },
    ]);
    expect(c.lignePath.startsWith("M")).toBe(true);
    expect(c.lignePath).toContain(" C"); // segments lissés en Bézier
    expect(c.lignePath).not.toMatch(/ L\d/); // plus de segments droits entre les points
    expect(c.airePath.endsWith("Z")).toBe(true); // aire refermée sous la courbe
  });
});
