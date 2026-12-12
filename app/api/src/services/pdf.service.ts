/**
 * Générateur PDF minimal sans dépendance (PDF 1.4, police Helvetica, texte simple).
 * Utilisé pour les exports d'états (HIS-05) en mode dégradé.
 */

function echappe(s: string): string {
  return s
    .replace(/\u20AC/g, "\x80") // € → 0x80 (WinAnsiEncoding)
    .replace(/[^\x00-\xFF]/g, "-") // caractères hors latin1 (ex. « — ») → « - » : le PDF est écrit en latin1
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)");
}

export function genererPdf(titre: string, lignes: string[]): Buffer {
  const parPage = 45;
  const pages: string[][] = [];
  for (let i = 0; i < Math.max(1, lignes.length); i += parPage) pages.push(lignes.slice(i, i + parPage));

  const objets: string[] = [];
  // 1: catalog, 2: pages, 3: font, puis par page: (4+2i) page, (5+2i) content
  const kids = pages.map((_, i) => `${4 + 2 * i} 0 R`).join(" ");
  objets[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objets[1] = `<< /Type /Pages /Kids [${kids}] /Count ${pages.length} >>`;
  objets[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  pages.forEach((pageLignes, i) => {
    const contenu = [
      "BT /F1 14 Tf 40 800 Td (" + echappe(titre) + ") Tj ET",
      ...pageLignes.map((l, j) => `BT /F1 9 Tf 40 ${770 - j * 14} Td (${echappe(l)}) Tj ET`),
    ].join("\n");
    objets[3 + 2 * i] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${5 + 2 * i} 0 R >>`;
    objets[4 + 2 * i] = `<< /Length ${Buffer.byteLength(contenu, "latin1")} >>\nstream\n${contenu}\nendstream`;
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 0; i < objets.length; i++) {
    offsets[i] = Buffer.byteLength(pdf, "latin1");
    pdf += `${i + 1} 0 obj\n${objets[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}

/* ---------- Rendu tableau (export CR comparatif N/N-1, maquette 16 thème Iceberg) ---------- */

export type ClasseLigne = "bloc" | "poste" | "sous" | "compte" | "total" | "resultat";

export interface LignePdfTableau {
  classe: ClasseLigne; // bloc (fond gris-bleu, gras) / poste (grand poste liasse) / sous (groupe 2 chiffres, indenté, gris) / compte (n° en accent, indenté) / total (gras, fond bleu clair) / resultat (fond sombre, texte blanc)
  libelle: string;
  compte?: string; // affiché uniquement pour classe "compte"
  pct?: string;
  n?: string;  // montant N formaté
  n1?: string; // montant N-1 formaté
}

export interface PdfTableauOpts {
  titre: string;
  societe: { nom: string; siren?: string; tva?: string; adresse?: string };
  periode: string;
  colonnes: [string, string, string]; // ex. ["%", "Balance 2026 (€)", "Balance 2025 (€)"]
  lignes: LignePdfTableau[];
}

// Palette thème Iceberg (maquettes/assets/iceberg.css)
const C = {
  ink: "0.071 0.192 0.306",      // #12314E
  muted: "0.310 0.431 0.522",    // #4F6E85
  accent: "0.078 0.392 0.541",   // #14648A
  line: "0.839 0.902 0.933",     // #D6E6EE
  noteBg: "0.918 0.957 0.984",   // #EAF4FB
  white: "1 1 1",
};

/** PDF tableau A4 façon maquette 16 : encart société encadré en haut à gauche, titre centré,
 *  colonnes chiffrées alignées à droite, niveaux indentés avec fonds (bloc/total/resultat),
 *  n° de compte uniquement au niveau détaillé, pied de page date + société + pagination. */
export function genererPdfTableau(opts: PdfTableauOpts): Buffer {
  const parPage = 46;
  const pages: LignePdfTableau[][] = [];
  for (let i = 0; i < Math.max(1, opts.lignes.length); i += parPage) pages.push(opts.lignes.slice(i, i + parPage));

  const X_LIB = 40, X_PCT = 430, X_N = 500, X_N1 = 562;
  const DROITE = 562;
  const larg = (s: string, size: number) => s.length * size * 0.5;
  const droite = (x: number, s: string, size: number) => Math.max(X_LIB, x - larg(s, size));
  const INDENT: Record<ClasseLigne, number> = { bloc: 0, poste: 0, sous: 16, compte: 33, total: 0, resultat: 0 };
  const HAUTEUR = 13;

  const NB_OBJ = 4 + 2 * pages.length; // 1 catalog, 2 pages, 3 F1, 4 F2, puis page/contenu
  const pageObj = (i: number) => 5 + 2 * i;
  const contentObj = (i: number) => 6 + 2 * i;
  const objets: string[] = new Array(NB_OBJ).fill(undefined as unknown as string);
  objets[0] = "<< /Type /Catalog /Pages 2 0 R >>";
  objets[1] = `<< /Type /Pages /Kids [${pages.map((_, i) => `${pageObj(i)} 0 R`).join(" ")}] /Count ${pages.length} >>`;
  objets[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>";
  objets[3] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>";

  const dateGen = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  const dateStr = `${pad(dateGen.getDate())}/${pad(dateGen.getMonth() + 1)}/${dateGen.getFullYear()} ${pad(dateGen.getHours())}:${pad(dateGen.getMinutes())}`;

  // texte avec couleur de remplissage donnée
  const txt = (font: string, size: number, x: number, y: number, s: string, couleur: string) =>
    `${couleur} rg BT ${font} ${size} Tf ${x} ${y} Td (${echappe(s)}) Tj ET`;

  pages.forEach((lignes, i) => {
    const c: string[] = [];
    let y = 812;
    if (i === 0) {
      // --- encart société encadré (haut gauche) ---
      const s = opts.societe;
      const lignesEncart: string[] = [];
      if (s.siren) lignesEncart.push(`SIREN  ${s.siren}`);
      if (s.adresse) lignesEncart.push(`Adresse  ${s.adresse}`);
      if (s.tva) lignesEncart.push(`TVA  ${s.tva}`);
      const h = 20 + lignesEncart.length * 11 + 8;
      const w = 220;
      c.push(`${C.noteBg} rg ${X_LIB} ${y - h + 6} ${w} ${h} re f`);
      c.push(`${C.line} RG 0.8 w ${X_LIB} ${y - h + 6} ${w} ${h} re S`);
      c.push(`${C.accent} rg ${X_LIB} ${y - h + 6} 3 ${h} re f`);
      c.push(txt("/F2", 12, X_LIB + 10, y - 8, s.nom, C.ink));
      lignesEncart.forEach((l, j) => c.push(txt("/F1", 7.5, X_LIB + 10, y - 22 - j * 11, l, C.muted)));
      // --- titre centré à droite de l'encart ---
      const cx = X_LIB + w + (DROITE - (X_LIB + w)) / 2;
      const t = opts.titre.toUpperCase();
      c.push(txt("/F2", 14, droite(cx + larg(t, 14) / 2 + 0, t, 14) + larg(t, 14) / 2 - larg(t, 14) / 2, y - 8, t, C.ink));
      c.push(txt("/F1", 9, cx - larg(opts.periode, 9) / 2, y - 24, opts.periode, C.muted));
      y = 812 - h - 14;
    } else {
      c.push(txt("/F2", 11, X_LIB, y, opts.titre, C.ink));
      y -= 18;
    }
    // --- en-tête de colonnes ---
    c.push(txt("/F2", 8, droite(X_PCT, opts.colonnes[0], 8), y, opts.colonnes[0], C.ink));
    c.push(txt("/F2", 8, droite(X_N, opts.colonnes[1], 8), y, opts.colonnes[1], C.ink));
    c.push(txt("/F2", 8, droite(X_N1, opts.colonnes[2], 8), y, opts.colonnes[2], C.ink));
    y -= 5;
    c.push(`${C.ink} RG 1 w ${X_LIB} ${y} m ${DROITE} ${y} l S`);
    y -= 10;
    // --- lignes ---
    for (const l of lignes) {
      const x = X_LIB + INDENT[l.classe];
      const size = l.classe === "compte" ? 8 : l.classe === "sous" ? 8.5 : 9;
      const gras = l.classe === "bloc" || l.classe === "total" || l.classe === "resultat";
      const font = gras ? "/F2" : "/F1";
      const couleurTexte = l.classe === "resultat" ? C.white : l.classe === "sous" || l.classe === "compte" ? C.muted : C.ink;
      // fonds de ligne
      if (l.classe === "bloc" || l.classe === "total") {
        c.push(`${C.noteBg} rg ${X_LIB - 4} ${y - 3.5} ${DROITE - X_LIB + 8} ${HAUTEUR} re f`);
        c.push(`${l.classe === "bloc" ? C.ink : C.accent} RG ${l.classe === "bloc" ? 1.6 : 1.2} w ${X_LIB - 4} ${y + HAUTEUR - 3.5} m ${DROITE + 4} ${y + HAUTEUR - 3.5} l S`);
      } else if (l.classe === "resultat") {
        c.push(`${C.ink} rg ${X_LIB - 4} ${y - 3.5} ${DROITE - X_LIB + 8} ${HAUTEUR} re f`);
      }
      if (l.classe === "compte" && l.compte) {
        c.push(txt("/F2", size, x, y, l.compte, C.accent));
        c.push(txt(font, size, x + larg(l.compte, size) + 5, y, l.libelle, couleurTexte));
      } else {
        c.push(txt(font, size, x, y, l.libelle, couleurTexte));
      }
      if (l.pct !== undefined) c.push(txt(font, size, droite(X_PCT, l.pct, size), y, l.pct, couleurTexte));
      if (l.n !== undefined) c.push(txt(font, size, droite(X_N, l.n, size), y, l.n, couleurTexte));
      if (l.n1 !== undefined) c.push(txt(font, size, droite(X_N1, l.n1, size), y, l.n1, couleurTexte));
      y -= HAUTEUR;
    }
    // --- pied de page ---
    c.push(`${C.line} RG 0.5 w ${X_LIB} 40 m ${DROITE} 40 l S`);
    c.push(txt("/F1", 8, X_LIB, 30, dateStr, C.muted));
    c.push(txt("/F1", 8, DROITE / 2 - larg(opts.societe.nom, 8) / 2, 30, opts.societe.nom, C.muted));
    const pag = `${i + 1} / ${pages.length}`;
    c.push(txt("/F1", 8, droite(DROITE, pag, 8), 30, pag, C.muted));
    const contenu = c.join("\n");
    objets[pageObj(i) - 1] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${contentObj(i)} 0 R >>`;
    objets[contentObj(i) - 1] = `<< /Length ${Buffer.byteLength(contenu, "latin1")} >>\nstream\n${contenu}\nendstream`;
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 0; i < NB_OBJ; i++) {
    offsets[i] = Buffer.byteLength(pdf, "latin1");
    pdf += `${i + 1} 0 obj\n${objets[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf, "latin1");
  pdf += `xref\n0 ${NB_OBJ + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i < NB_OBJ; i++) pdf += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${NB_OBJ + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}
