/**
 * Générateur PDF minimal sans dépendance (PDF 1.4, police Helvetica, texte simple).
 * Utilisé pour les exports d'états (HIS-05) en mode dégradé.
 */

function echappe(s: string): string {
  return s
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

/* ---------- Rendu tableau (export CR comparatif N/N-1, maquette 16) ---------- */

export interface LignePdfTableau {
  niveau: 0 | 1 | 2 | 3; // 0 = bloc, 1 = sous-poste (groupe), 2 = compte détaillé (n° affiché), 3 = total/résultat
  libelle: string;
  compte?: string; // affiché uniquement au niveau 2
  pct?: string;
  n?: string;  // montant N formaté
  n1?: string; // montant N-1 formaté
}

export interface PdfTableauOpts {
  titre: string;
  societe: { nom: string; siren?: string; tva?: string; adresse?: string };
  periode: string;
  colonnes: [string, string, string]; // ex. ["%", "Balance 2026 (EUR)", "Balance 2025 (EUR)"]
  lignes: LignePdfTableau[];
}

/** PDF tableau A4 : encart société en haut à gauche, titre centré, colonnes chiffrées alignées
 *  à droite, niveaux indentés (le n° de compte n'est rendu qu'au niveau 2), pied de page. */
export function genererPdfTableau(opts: PdfTableauOpts): Buffer {
  const parPage = 48;
  const pages: LignePdfTableau[][] = [];
  for (let i = 0; i < Math.max(1, opts.lignes.length); i += parPage) pages.push(opts.lignes.slice(i, i + parPage));

  const X_LIB = 40, X_PCT = 432, X_N = 500, X_N1 = 562;
  const larg = (s: string, size: number) => s.length * size * 0.5;
  const droite = (x: number, s: string, size: number) => Math.max(X_LIB, x - larg(s, size));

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

  pages.forEach((lignes, i) => {
    const c: string[] = [];
    let y = 812;
    if (i === 0) {
      const s = opts.societe;
      c.push(`BT /F2 11 Tf ${X_LIB} ${y} Td (${echappe(s.nom)}) Tj ET`); y -= 13;
      if (s.siren) { c.push(`BT /F1 8 Tf ${X_LIB} ${y} Td (SIREN ${echappe(s.siren)}) Tj ET`); y -= 11; }
      if (s.adresse) { c.push(`BT /F1 8 Tf ${X_LIB} ${y} Td (Adresse : ${echappe(s.adresse)}) Tj ET`); y -= 11; }
      if (s.tva) { c.push(`BT /F1 8 Tf ${X_LIB} ${y} Td (TVA : ${echappe(s.tva)}) Tj ET`); y -= 11; }
      const t = opts.titre.toUpperCase();
      c.push(`BT /F2 15 Tf ${droite(555, t, 15)} ${y - 4} Td (${echappe(t)}) Tj ET`);
      c.push(`BT /F1 9 Tf ${droite(555, opts.periode, 9)} ${y - 18} Td (${echappe(opts.periode)}) Tj ET`);
      y = 742;
    } else {
      c.push(`BT /F2 11 Tf ${X_LIB} ${y} Td (${echappe(opts.titre)}) Tj ET`);
      y -= 16;
    }
    c.push(`BT /F2 8 Tf ${droite(X_PCT, opts.colonnes[0], 8)} ${y} Td (${echappe(opts.colonnes[0])}) Tj ET`);
    c.push(`BT /F2 8 Tf ${droite(X_N, opts.colonnes[1], 8)} ${y} Td (${echappe(opts.colonnes[1])}) Tj ET`);
    c.push(`BT /F2 8 Tf ${droite(X_N1, opts.colonnes[2], 8)} ${y} Td (${echappe(opts.colonnes[2])}) Tj ET`);
    y -= 6;
    c.push(`0.8 w ${X_LIB} ${y} m 562 ${y} l S`);
    y -= 12;
    for (const l of lignes) {
      const gras = l.niveau === 0 || l.niveau === 3;
      const font = gras ? "/F2" : "/F1";
      const size = l.niveau === 2 ? 7.5 : 9;
      const x = X_LIB + l.niveau * 14;
      const lib = (l.niveau === 2 && l.compte ? l.compte + " " : "") + l.libelle;
      c.push(`BT ${font} ${size} Tf ${x} ${y} Td (${echappe(lib)}) Tj ET`);
      if (l.pct !== undefined) c.push(`BT ${font} ${size} Tf ${droite(X_PCT, l.pct, size)} ${y} Td (${echappe(l.pct)}) Tj ET`);
      if (l.n !== undefined) c.push(`BT ${font} ${size} Tf ${droite(X_N, l.n, size)} ${y} Td (${echappe(l.n)}) Tj ET`);
      if (l.n1 !== undefined) c.push(`BT ${font} ${size} Tf ${droite(X_N1, l.n1, size)} ${y} Td (${echappe(l.n1)}) Tj ET`);
      y -= 12.5;
    }
    c.push(`0.5 w ${X_LIB} 40 m 562 40 l S`);
    c.push(`BT /F1 8 Tf ${X_LIB} 30 Td (${echappe(`${dateStr}   ${opts.societe.nom}   ${i + 1} / ${pages.length}`)}) Tj ET`);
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
