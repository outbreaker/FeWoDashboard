import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';

export type WorkbookValue = string | number | null;
export interface WorkbookSheet { name: string; rows: WorkbookValue[][]; columnWidths?: number[]; numericFormat?: 'money' }

const xmlEscape = (value: string) => value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');
const columnName = (index: number) => {
  let value = index + 1;
  let name = '';
  while (value > 0) { const remainder = (value - 1) % 26; name = String.fromCharCode(65 + remainder) + name; value = Math.floor((value - 1) / 26); }
  return name;
};

function worksheetXml(sheet: WorkbookSheet): string {
  const body = sheet.rows.map((row, rowIndex) => {
    const cells = row.map((value, columnIndex) => {
      if (value === null || value === undefined || value === '') return '';
      const ref = `${columnName(columnIndex)}${rowIndex + 1}`;
      const style = rowIndex === 0 ? ' s="1"' : typeof value === 'number' && sheet.numericFormat === 'money' ? ' s="2"' : '';
      if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${style}><v>${value}</v></c>`;
      return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${xmlEscape(String(value))}</t></is></c>`;
    }).join('');
    return `<row r="${rowIndex + 1}">${cells}</row>`;
  }).join('');
  const columns = sheet.columnWidths?.map((width, index) => `<col min="${index + 1}" max="${index + 1}" width="${Math.max(1, Math.min(255, width))}" customWidth="1"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${columns ? `<cols>${columns}</cols>` : ''}<sheetData>${body}</sheetData></worksheet>`;
}

export async function downloadWorkbook(fileName: string, sheets: WorkbookSheet[]): Promise<void> {
  const usedNames = new Set<string>();
  const safeSheets = (sheets.length ? sheets : [{ name: 'Tabelle 1', rows: [] }]).slice(0, 20).map((sheet, index) => {
    const baseName = (sheet.name.replace(/[\\/?*:[\]]/g, ' ').trim() || `Tabelle ${index + 1}`).slice(0, 31);
    let name = baseName;
    let suffix = 2;
    while (usedNames.has(name.toLocaleLowerCase())) {
      const ending = ` (${suffix++})`;
      name = `${baseName.slice(0, 31 - ending.length)}${ending}`;
    }
    usedNames.add(name.toLocaleLowerCase());
    return { ...sheet, name, rows: sheet.rows.slice(0, 100001).map((row) => row.slice(0, 16384)) };
  });
  const contentOverrides = safeSheets.map((_, index) => `<Override PartName="/xl/worksheets/sheet${index + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  const sheetEntries = safeSheets.map((sheet, index) => `<sheet name="${xmlEscape(sheet.name)}" sheetId="${index + 1}" r:id="rId${index + 1}"/>`).join('');
  const sheetRelationships = safeSheets.map((_, index) => `<Relationship Id="rId${index + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${index + 1}.xml"/>`).join('');
  const files: Record<string, Uint8Array> = {
    '[Content_Types].xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${contentOverrides}</Types>`),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>'),
    'xl/workbook.xml': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheetEntries}</sheets></workbook>`),
    'xl/_rels/workbook.xml.rels': strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRelationships}<Relationship Id="rId${safeSheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`),
    'xl/styles.xml': strToU8('<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF315D49"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>'),
  };
  safeSheets.forEach((sheet, index) => { files[`xl/worksheets/sheet${index + 1}.xml`] = strToU8(worksheetXml(sheet)); });
  const blob = new Blob([zipSync(files, { level: 6 })], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function parseFirstWorksheet(file: File): Promise<string[][]> {
  const archive = unzipSync(new Uint8Array(await file.arrayBuffer()));
  const workbookText = archive['xl/workbook.xml'] ? strFromU8(archive['xl/workbook.xml']) : '';
  const relationId = /<sheet\b[^>]*(?:r:id|id)="([^"]+)"/.exec(workbookText)?.[1];
  const relationsText = archive['xl/_rels/workbook.xml.rels'] ? strFromU8(archive['xl/_rels/workbook.xml.rels']) : '';
  const relationship = relationId && [...relationsText.matchAll(/<Relationship\b[^>]*\/?>/g)].map((match) => match[0]).find((entry) => new RegExp(`\\bId="${relationId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}"`).test(entry));
  const target = relationship ? /\bTarget="([^"]+)"/.exec(relationship)?.[1] : 'worksheets/sheet1.xml';
  const path = target?.startsWith('/') ? target.slice(1) : target?.startsWith('xl/') ? target : `xl/${target ?? 'worksheets/sheet1.xml'}`;
  const sheetBytes = archive[path] ?? archive['xl/worksheets/sheet1.xml'];
  if (!sheetBytes) throw new Error('Die XLSX-Datei enthält kein lesbares erstes Tabellenblatt.');
  const document = new DOMParser().parseFromString(strFromU8(sheetBytes), 'application/xml');
  if (document.querySelector('parsererror')) throw new Error('Die XLSX-Datei enthält ungültige Tabellen-XML.');
  const sharedDocument = archive['xl/sharedStrings.xml'] ? new DOMParser().parseFromString(strFromU8(archive['xl/sharedStrings.xml']), 'application/xml') : null;
  const sharedStrings = sharedDocument ? [...sharedDocument.getElementsByTagName('si')].map((item) => item.textContent ?? '') : [];
  const dateStyles = new Set<number>();
  const stylesDocument = archive['xl/styles.xml'] ? new DOMParser().parseFromString(strFromU8(archive['xl/styles.xml']), 'application/xml') : null;
  const customFormats = new Map<number, string>();
  if (stylesDocument) {
    [...stylesDocument.getElementsByTagName('numFmt')].forEach((item) => customFormats.set(Number(item.getAttribute('numFmtId')), item.getAttribute('formatCode') ?? ''));
    const xfs = [...stylesDocument.getElementsByTagName('cellXfs')][0];
    if (xfs) [...xfs.children].forEach((item, index) => {
      const formatId = Number(item.getAttribute('numFmtId'));
      const customDate = customFormats.get(formatId) ?? '';
      if ([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47].includes(formatId) || /[dy]/i.test(customDate)) dateStyles.add(index);
    });
  }
  const rows = [...document.getElementsByTagName('row')].map((row) => {
    const values: string[] = [];
    [...row.getElementsByTagName('c')].forEach((cell) => {
      const reference = cell.getAttribute('r') ?? 'A1';
      const column = /^[A-Z]+/i.exec(reference)?.[0].toUpperCase() ?? 'A';
      let columnIndex = 0;
      for (const char of column) columnIndex = columnIndex * 26 + char.charCodeAt(0) - 64;
      columnIndex--;
      const value = cell.getElementsByTagName('v')[0]?.textContent ?? cell.getElementsByTagName('t')[0]?.textContent ?? '';
      const type = cell.getAttribute('t');
      let output = type === 's' ? sharedStrings[Number(value)] ?? '' : value;
      if (dateStyles.has(Number(cell.getAttribute('s'))) && /^\d+(?:\.\d+)?$/.test(output)) {
        const serial = Number(output);
        const date = new Date(Date.UTC(1899, 11, 30) + Math.floor(serial) * 86400000);
        output = date.toISOString().slice(0, 10);
      }
      values[columnIndex] = output;
    });
    return values.map((value) => value ?? '');
  });
  return rows;
}
