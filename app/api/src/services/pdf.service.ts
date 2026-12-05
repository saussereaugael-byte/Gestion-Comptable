/**
 * Générateur PDF minimal sans dépendance (PDF 1.4, police Helvetica, texte simple).
 * Utilisé pour les exports d'états (HIS-05) en mode dégradé.
 */

function echappe(s: string): string {
  return s.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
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
  objets[2] = "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>";
  pages.forEach((pageLignes, i) => {
    const contenu = [
      "BT /F1 14 Tf 40 800 Td (" + echappe(titre) + ") Tj ET",
      ...pageLignes.map((l, j) => `BT /F1 9 Tf 40 ${770 - j * 14} Td (${echappe(l)}) Tj ET`),
    ].join("\n");
    objets[3 + 2 * i] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${4 + 2 * i} 0 R >>`;
    objets[4 + 2 * i] = `<< /Length ${Buffer.byteLength(contenu)} >>\nstream\n${contenu}\nendstream`;
  });

  let pdf = "%PDF-1.4\n";
  const offsets: number[] = [];
  for (let i = 0; i < objets.length; i++) {
    offsets[i] = Buffer.byteLength(pdf);
    pdf += `${i + 1} 0 obj\n${objets[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(pdf);
  pdf += `xref\n0 ${objets.length + 1}\n0000000000 65535 f \n`;
  for (const o of offsets) pdf += `${String(o).padStart(10, "0")} 00000 n \n`;
  pdf += `trailer\n<< /Size ${objets.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`;
  return Buffer.from(pdf, "latin1");
}
