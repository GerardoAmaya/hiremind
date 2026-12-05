import { PDFDocument, PDFHexString, PDFName, PDFString, type PDFPage } from 'pdf-lib';

/** Una anotación de enlace de prueba (por defecto /Link con acción /URI). */
export interface PdfLinkSpec {
  uri?: string;
  /** Tipo de acción (por defecto URI). */
  action?: string;
  subtype?: string;
  contents?: string;
  hex?: boolean;
}

/** Agrega anotaciones de enlace a una página, como las que deja "Guardar como PDF" de un editor. */
function addLinks(doc: PDFDocument, page: PDFPage, links: PdfLinkSpec[]): void {
  const refs = links.map((link, index) => {
    const action = doc.context.obj({ Type: 'Action', S: link.action ?? 'URI' });
    if (link.uri !== undefined) {
      action.set(
        PDFName.of('URI'),
        link.hex === true ? PDFHexString.fromText(link.uri) : PDFString.of(link.uri),
      );
    }
    const annot = doc.context.obj({
      Type: 'Annot',
      Subtype: link.subtype ?? 'Link',
      Rect: [50, 700 - index * 20, 200, 715 - index * 20],
      Border: [0, 0, 0],
      A: action,
      ...(link.contents !== undefined ? { Contents: PDFString.of(link.contents) } : {}),
    });
    return doc.context.register(annot);
  });
  page.node.set(PDFName.of('Annots'), doc.context.obj(refs));
}

/**
 * PDF real (pdf-lib) con una página por elemento y sus enlaces; el texto visible solo dice
 * "LinkedIn | GitHub | Portafolio", como un CV con hipervínculos.
 */
export async function pdfWithLinks(pages: PdfLinkSpec[][]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (const links of pages) {
    const page = doc.addPage([612, 792]);
    page.drawText('LinkedIn | GitHub | Portafolio', { x: 50, y: 700, size: 12 });
    if (links.length > 0) addLinks(doc, page, links);
  }
  return doc.save();
}
