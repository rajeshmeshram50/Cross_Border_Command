import { saveAs } from 'file-saver';
import type { WorkBook } from 'xlsx';

/**
 * Excel files built in the browser with bold, highlighted headings.
 *
 * The free SheetJS build ignores cell styles when it writes a file, so the
 * workbook is written as usual and then row 1 of every sheet is given one
 * extra style (bold white text on teal, as in the server-made exports) and
 * frozen, by editing the file's XML with JSZip. If that step fails for any
 * reason the plain file is downloaded, so an export never breaks.
 */

type XlsxWriter = { write: (wb: WorkBook, opts: { bookType: 'xlsx'; type: 'array' }) => ArrayBuffer };

const HEAD_FONT = '<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>';
const HEAD_FILL = '<fill><patternFill patternType="solid"><fgColor rgb="FF0E7490"/><bgColor indexed="64"/></patternFill></fill>';

/** Adds `item` at the end of <tag count="n">…</tag>; returns the new XML and the item's index, or null when the tag is missing. */
function append(xml: string, tag: string, item: string): [string, number] | null {
  const m = xml.match(new RegExp(`<${tag} count="(\\d+)"[^>]*>`));
  if (!m || !xml.includes(`</${tag}>`)) return null;
  const n = Number(m[1]);
  return [xml.replace(m[0], m[0].replace(`count="${n}"`, `count="${n + 1}"`)).replace(`</${tag}>`, `${item}</${tag}>`), n];
}

/** The workbook as .xlsx bytes with a styled, frozen header row on every sheet. */
export async function xlsxWithBoldHeaders(raw: ArrayBuffer): Promise<Blob> {
  const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(raw);
    const stylesFile = zip.file('xl/styles.xml');
    if (!stylesFile) return new Blob([raw], { type });

    let styles = await stylesFile.async('string');
    const font = append(styles, 'fonts', HEAD_FONT);
    if (!font) return new Blob([raw], { type });
    styles = font[0];
    const fill = append(styles, 'fills', HEAD_FILL);
    if (!fill) return new Blob([raw], { type });
    styles = fill[0];
    const xf = append(styles, 'cellXfs',
      `<xf numFmtId="0" fontId="${font[1]}" fillId="${fill[1]}" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center"/></xf>`);
    if (!xf) return new Blob([raw], { type });
    zip.file('xl/styles.xml', xf[0]);
    const s = xf[1];

    const sheets = Object.keys(zip.files).filter(p => /^xl\/worksheets\/sheet\d+\.xml$/.test(p));
    for (const path of sheets) {
      const xml = await zip.file(path)!.async('string');
      const styled = xml
        // Every cell of row 1 gets the header style (any number format it had is replaced; headings are text).
        .replace(/<row r="1"([^>]*)>([\s\S]*?)<\/row>/, (_m, attrs: string, cells: string) =>
          `<row r="1"${attrs}>${cells.replace(/<c\b([^>]*?)(\/?)>/g, (_c, a: string, close: string) => `<c${a.replace(/\s+s="\d+"/, '')} s="${s}"${close}>`)}</row>`)
        // The heading stays in view while scrolling.
        .replace('<sheetView workbookViewId="0"/>',
          '<sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView>');
      zip.file(path, styled);
    }
    return await zip.generateAsync({ type: 'blob', mimeType: type, compression: 'DEFLATE' });
  } catch {
    return new Blob([raw], { type });
  }
}

/**
 * In place of XLSX.writeFile(wb, fileName). The workbook is written at once, so an error there
 * still reaches the caller's try / catch; the styling and the download follow.
 */
export function saveXlsx(XLSX: XlsxWriter, wb: WorkBook, fileName: string): Promise<void> {
  const raw = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  return xlsxWithBoldHeaders(raw).then(blob => saveAs(blob, fileName));
}
