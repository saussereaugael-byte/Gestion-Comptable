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
  /** Montants formatés, un par colonne d'année (dans l'ordre des colonnes, hors colonne %). */
  valeurs?: string[];
}

export interface PdfSection {
  titre: string;
  periode: string;
  /** En-tête des colonnes : 1ʳᵉ = colonne « % », suivantes = une par année (ex. ["%", "2026 (€)", "2025 (€)"]). */
  colonnes: string[];
  lignes: LignePdfTableau[];
}

export interface PdfTableauOpts extends PdfSection {
  societe: { nom: string; siren?: string; tva?: string; adresse?: string };
  /** Visuel saisonnier de l'utilisateur (hiver|printemps|ete|automne) reproduit sur le PDF — défaut hiver. */
  theme?: string;
}

// Palettes des 4 visuels saisonniers (maquettes/assets/*.css), converties en triplets RGB 0-1 pour `rg`/`RG`.
export type SaisonPdf = "hiver" | "printemps" | "ete" | "automne";

const hex2rgb = (h: string) => {
  const r = parseInt(h.slice(1, 3), 16) / 255;
  const g = parseInt(h.slice(3, 5), 16) / 255;
  const b = parseInt(h.slice(5, 7), 16) / 255;
  return `${r.toFixed(3)} ${g.toFixed(3)} ${b.toFixed(3)}`;
};

export const PALETTES: Record<SaisonPdf, { ink: string; muted: string; accent: string; line: string; noteBg: string; white: string }> = {
  hiver: {
    ink: hex2rgb("#12314E"), muted: hex2rgb("#4F6E85"), accent: hex2rgb("#14648A"),
    line: hex2rgb("#D6E6EE"), noteBg: hex2rgb("#EAF4FB"), white: "1 1 1",
  },
  printemps: {
    ink: hex2rgb("#1E3A24"), muted: hex2rgb("#4C6B57"), accent: hex2rgb("#2E6B3C"),
    line: hex2rgb("#D8E8DC"), noteBg: hex2rgb("#EAF6EC"), white: "1 1 1",
  },
  ete: {
    ink: hex2rgb("#3A2E1A"), muted: hex2rgb("#6B5B45"), accent: hex2rgb("#92610E"),
    line: hex2rgb("#EFE3CC"), noteBg: hex2rgb("#FBF3DF"), white: "1 1 1",
  },
  automne: {
    ink: hex2rgb("#3E2417"), muted: hex2rgb("#7A5C48"), accent: hex2rgb("#9A3412"),
    line: hex2rgb("#EDDCD0"), noteBg: hex2rgb("#F9ECE2"), white: "1 1 1",
  },
};

export const SAISONS_PDF: SaisonPdf[] = ["hiver", "printemps", "ete", "automne"];

/** Palette du thème demandé (défaut : hiver / Iceberg, le thème de base). */
export function palettePour(theme?: string) {
  return PALETTES[SAISONS_PDF.includes(theme as SaisonPdf) ? (theme as SaisonPdf) : "hiver"];
}

// Palette thème Iceberg (maquettes/assets/iceberg.css) — conservée pour compatibilité
const C = PALETTES.hiver;

/** PDF tableau A4 façon maquette 16 : encart société encadré en haut à gauche (1ʳᵉ page), titre centré,
 *  colonnes chiffrées alignées à droite, niveaux indentés avec fonds (bloc/total/resultat),
 *  n° de compte uniquement au niveau détaillé, pied de page date + société + pagination.
 *  `theme` reproduit le visuel saisonnier de l'utilisateur (palette hiver/printemps/été/automne). */
export function genererPdfTableau(opts: PdfTableauOpts): Buffer {
  return genererPdfSections(opts.societe, opts.theme, [opts]);
}

/** PDF multi-sections (ex. « Bilan + Résultat » en un seul export) : chaque section démarre
 *  sur une nouvelle page avec son titre ; pagination continue, palette de la saison demandée. */
export function genererPdfSections(
  societe: { nom: string; siren?: string; tva?: string; adresse?: string },
  theme: string | undefined,
  sections: PdfSection[]
): Buffer {
  const C = palettePour(theme);
  const X_LIB = 40, DROITE = 562;
  const X_PCT = 400; // colonne « % » ; les colonnes d'années se répartissent entre 440 et DROITE
  const nbAnnees = Math.max(1, ...sections.map((s) => Math.max(1, s.colonnes.length - 1)));
  const largeurAnnee = (DROITE - 440) / nbAnnees;
  const xAnnee = (k: number) => 440 + largeurAnnee * (k + 1); // abscisse de droite de la k-ième colonne d'année
  const larg = (s: string, size: number) => s.length * size * 0.5;
  const droite = (x: number, s: string, size: number) => Math.max(X_LIB, x - larg(s, size));
  const INDENT: Record<ClasseLigne, number> = { bloc: 0, poste: 0, sous: 16, compte: 33, total: 0, resultat: 0 };
  const HAUTEUR = 13;
  const sizeOf = (l: LignePdfTableau) => (l.classe === "compte" ? 8 : l.classe === "sous" ? 8.5 : 9);
  const xLibOf = (l: LignePdfTableau) => {
    const x = X_LIB + INDENT[l.classe];
    return l.classe === "compte" && l.compte ? x + larg(l.compte, sizeOf(l)) + 5 : x;
  };
  // Repli du libellé sur 2 lignes max quand il dépasserait la colonne « % » (évite le chevauchement)
  const wrapLibelle = (s: string, size: number, maxW: number): string[] => {
    if (larg(s, size) <= maxW) return [s];
    const mots = s.split(/\s+/).filter(Boolean);
    const lignes: string[] = [];
    let cur = "";
    for (const m of mots) {
      const t = cur ? `${cur} ${m}` : m;
      if (larg(t, size) <= maxW) cur = t;
      else { if (cur) lignes.push(cur); cur = m; }
    }
    if (cur) lignes.push(cur);
    if (lignes.length <= 2) return lignes.length ? lignes : [s];
    let l2 = lignes[1];
    while (l2.length > 1 && larg(`${l2}…`, size) > maxW) l2 = l2.slice(0, -1);
    return [lignes[0], `${l2}…`];
  };
  const lignesAffichees = (l: LignePdfTableau) => wrapLibelle(l.libelle, sizeOf(l), X_PCT - 8 - xLibOf(l));

  const parPage = 46; // lignes par page (un libellé replié sur 2 lignes occupe 2 lignes)
  // aplatit les sections en pages typées — chaque section commence sur une nouvelle page
  const pages: { section: PdfSection; lignes: LignePdfTableau[] }[] = [];
  const premierePageSection = new Set<number>(); // 1ʳᵉ page de chaque section (titre affiché)
  for (const s of sections) {
    premierePageSection.add(pages.length);
    if (s.lignes.length === 0) { pages.push({ section: s, lignes: [] }); continue; }
    let courante: LignePdfTableau[] = [];
    let rows = 0;
    for (const l of s.lignes) {
      const r = lignesAffichees(l).length;
      if (courante.length && rows + r > parPage) {
        pages.push({ section: s, lignes: courante });
        courante = [];
        rows = 0;
      }
      courante.push(l);
      rows += r;
    }
    pages.push({ section: s, lignes: courante });
  }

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

  pages.forEach((p, i) => {
    const section = p.section;
    const c: string[] = [];
    let y = 812;
    if (i === 0) {
      // --- encart société encadré (haut gauche, 1ʳᵉ page du document) ---
      const lignesEncart: string[] = [];
      if (societe.siren) lignesEncart.push(`SIREN  ${societe.siren}`);
      if (societe.adresse) lignesEncart.push(`Adresse  ${societe.adresse}`);
      if (societe.tva) lignesEncart.push(`TVA  ${societe.tva}`);
      const h = 20 + lignesEncart.length * 11 + 8;
      const w = 220;
      c.push(`${C.noteBg} rg ${X_LIB} ${y - h + 6} ${w} ${h} re f`);
      c.push(`${C.line} RG 0.8 w ${X_LIB} ${y - h + 6} ${w} ${h} re S`);
      c.push(`${C.accent} rg ${X_LIB} ${y - h + 6} 3 ${h} re f`);
      c.push(txt("/F2", 12, X_LIB + 10, y - 8, societe.nom, C.ink));
      lignesEncart.forEach((l, j) => c.push(txt("/F1", 7.5, X_LIB + 10, y - 22 - j * 11, l, C.muted)));
      // --- titre de la 1ʳᵉ section centré à droite de l'encart ---
      const cx = X_LIB + w + (DROITE - (X_LIB + w)) / 2;
      const t = section.titre.toUpperCase();
      c.push(txt("/F2", 14, cx - larg(t, 14) / 2, y - 8, t, C.ink));
      c.push(txt("/F1", 9, cx - larg(section.periode, 9) / 2, y - 24, section.periode, C.muted));
      y = 812 - h - 14;
    } else if (premierePageSection.has(i)) {
      // --- nouvelle section : titre pleine largeur ---
      c.push(txt("/F2", 12, X_LIB, y, section.titre.toUpperCase(), C.ink));
      c.push(txt("/F1", 8.5, droite(DROITE, section.periode, 8.5), y, section.periode, C.muted));
      y -= 18;
    } else {
      // page de continuation : titre discret
      c.push(txt("/F2", 10, X_LIB, y, section.titre, C.ink));
      y -= 16;
    }
    // --- en-tête de colonnes (1 colonne % + 1 colonne par année) ---
    c.push(txt("/F2", 8, droite(X_PCT, section.colonnes[0], 8), y, section.colonnes[0], C.ink));
    for (let k = 0; k < nbAnnees; k++) {
      const col = section.colonnes[k + 1] ?? "";
      c.push(txt("/F2", 8, droite(xAnnee(k), col, 8), y, col, C.ink));
    }
    y -= 5;
    c.push(`${C.ink} RG 1 w ${X_LIB} ${y} m ${DROITE} ${y} l S`);
    y -= 10;
    // --- lignes ---
    for (const l of p.lignes) {
      const x = X_LIB + INDENT[l.classe];
      const size = sizeOf(l);
      const gras = l.classe === "bloc" || l.classe === "total" || l.classe === "resultat";
      const font = gras ? "/F2" : "/F1";
      const couleurTexte = l.classe === "resultat" ? C.white : l.classe === "sous" || l.classe === "compte" ? C.muted : C.ink;
      // libellé replié sur 2 lignes max s'il risquait de chevaucher la colonne « % »
      const libX = xLibOf(l);
      const parts = lignesAffichees(l);
      const hLigne = HAUTEUR * parts.length;
      // fonds de ligne (sur toute la hauteur si le libellé est replié)
      if (l.classe === "bloc" || l.classe === "total") {
        c.push(`${C.noteBg} rg ${X_LIB - 4} ${y - 3.5} ${DROITE - X_LIB + 8} ${hLigne} re f`);
        c.push(`${l.classe === "bloc" ? C.ink : C.accent} RG ${l.classe === "bloc" ? 1.6 : 1.2} w ${X_LIB - 4} ${y + hLigne - 3.5} m ${DROITE + 4} ${y + hLigne - 3.5} l S`);
      } else if (l.classe === "resultat") {
        c.push(`${C.ink} rg ${X_LIB - 4} ${y - 3.5} ${DROITE - X_LIB + 8} ${hLigne} re f`);
      }
      if (l.classe === "compte" && l.compte) {
        c.push(txt("/F2", size, x, y, l.compte, C.accent));
      }
      parts.forEach((part, j) => c.push(txt(font, size, libX, y - j * HAUTEUR, part, couleurTexte)));
      if (l.pct !== undefined) c.push(txt(font, size, droite(X_PCT, l.pct, size), y, l.pct, couleurTexte));
      (l.valeurs ?? []).forEach((v, k) => {
        if (v !== undefined) c.push(txt(font, size, droite(xAnnee(k), v, size), y, v, couleurTexte));
      });
      y -= hLigne;
    }
    // --- pied de page ---
    c.push(`${C.line} RG 0.5 w ${X_LIB} 40 m ${DROITE} 40 l S`);
    c.push(txt("/F1", 8, X_LIB, 30, dateStr, C.muted));
    c.push(txt("/F1", 8, DROITE / 2 - larg(societe.nom, 8) / 2, 30, societe.nom, C.muted));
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
