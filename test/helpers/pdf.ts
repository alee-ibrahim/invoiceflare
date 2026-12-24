import { PDFArray, PDFDocument, PDFRawStream, decodePDFRawStream } from "pdf-lib"

/** Every string drawn on each page (the standard fonts are written as WinAnsi hex). */
export async function pdfPages(bytes: Uint8Array): Promise<Array<string>> {
  const pdf = await PDFDocument.load(bytes)
  return pdf.getPages().map((page) => {
    const out: Array<string> = []
    const contents = page.node.Contents()
    const streams = contents instanceof PDFArray ? contents.asArray() : [contents]
    for (const ref of streams) {
      const stream = ref instanceof PDFRawStream ? ref : pdf.context.lookup(ref)
      if (!(stream instanceof PDFRawStream)) continue
      const code = new TextDecoder("latin1").decode(decodePDFRawStream(stream).decode())
      for (const [, hex] of code.matchAll(/<([0-9A-Fa-f]+)> Tj/g)) {
        out.push(hex!.replace(/../g, (h) => String.fromCharCode(parseInt(h, 16))))
      }
    }
    return out.join("\n")
  })
}

/** The title and every string of a PDF. */
export async function pdfText(bytes: Uint8Array): Promise<string> {
  const title = (await PDFDocument.load(bytes)).getTitle() ?? ""
  return [title, ...(await pdfPages(bytes))].join("\n")
}
