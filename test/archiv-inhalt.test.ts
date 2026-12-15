import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { decodeText, getDokumentInhalt, safeFileName, sniffImage, type InhaltOptionen } from '../src/wodis/archiv-inhalt.js';
import { fileNameFromDisposition, type BinaryResponse, type WodisYuneoClient } from '../src/wodis/client.js';

/** Minimal one-page PDF with the given text (or none, like a scan without text layer). */
function makePdf(text?: string): Uint8Array {
  const stream = text ? `BT /F1 24 Tf 72 720 Td (${text}) Tj ET` : '';
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${i + 1} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(out);
}

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46, 0, 1]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const RECHTE = { rechte: [{ kennung: 'Archivierung.Dokument.Lesen' }, { kennung: 'Archivierung.Dokument.Download' }] };

/** Stub client: records calls, answers like the captured endpoints. */
function stub(opts: { ext: string; original: BinaryResponse; seiten?: number; rechte?: typeof RECHTE }) {
  const calls: string[] = [];
  const c = {
    async get(path: string) {
      calls.push(`GET ${path}`);
      if (path.endsWith('/downloadlink')) return { url: 'TOKEN123' };
      if (path.endsWith('/metadata')) return { anzahlSeiten: opts.seiten ?? 1 };
      return {
        id: 'd1',
        nummer: 4711,
        bezeichnung: 'Test/Protokoll',
        archiv: { id: 'a', bezeichnung: 'MI-Schriftverkehr' },
        suchkategorien: [{ id: 'k', bezeichnung: 'Mieterakte' }],
        dateiNamenErweiterung: opts.ext,
        vorschauVerfuegbar: true,
        rechteSet: opts.rechte ?? RECHTE,
      };
    },
    async getDirectDownload(path: string) {
      calls.push(`DIRECT ${path}`);
      return opts.original;
    },
    async getBinary(path: string) {
      calls.push(`BIN ${path}`);
      return { data: JPEG, contentType: 'application/octet-stream', fileName: 'Page_1.JPEG' };
    },
  };
  return { c: c as unknown as WodisYuneoClient, calls };
}

const opts = (o: Partial<InhaltOptionen> = {}): InhaltOptionen => ({
  modus: 'auto',
  speichern: false,
  downloadDir: mkdtempSync(join(tmpdir(), 'wodis-dl-')),
  vonSeite: 1,
  maxSeiten: 3,
  maxZeichen: 20_000,
  ...o,
});

test('fileNameFromDisposition: captured header, quoted, RFC 5987', () => {
  assert.equal(fileNameFromDisposition('attachment; name=file; filename=Page_1.JPEG'), 'Page_1.JPEG');
  assert.equal(fileNameFromDisposition('attachment; filename="Übergabe 1.pdf"'), 'Übergabe 1.pdf');
  assert.equal(fileNameFromDisposition(`attachment; filename=x.pdf; filename*=UTF-8''%C3%9Cbergabe%201.pdf`), 'Übergabe 1.pdf');
  assert.equal(fileNameFromDisposition(null), undefined);
});

test('safeFileName strips path parts, sniffImage and decodeText', () => {
  assert.equal(safeFileName('../a/b:c?.pdf'), '_a_b_c_.pdf');
  assert.ok(safeFileName('x'.repeat(300) + '.pdf').endsWith('.pdf'));
  assert.ok(safeFileName('x'.repeat(300) + '.pdf').length <= 120);
  assert.equal(sniffImage(JPEG), 'image/jpeg');
  assert.equal(sniffImage(PNG), 'image/png');
  assert.equal(sniffImage(makePdf('x')), undefined);
  assert.equal(decodeText(new Uint8Array([0x47, 0xc3, 0xa4, 0x73, 0x74])), 'Gäst');
  assert.equal(decodeText(new Uint8Array([0x47, 0xe4, 0x73, 0x74])), 'Gäst'); // windows-1252 fallback
});

test('auto + PDF with text: text only, two-step download, saved with mode 0600', async () => {
  const { c, calls } = stub({ ext: 'PDF', original: { data: makePdf('Testdokument mit genug Text auf der Seite'), contentType: 'application/pdf', fileName: 'Test.pdf' } });
  const o = opts({ speichern: true });
  const r = await getDokumentInhalt(c, 'd1', o);
  assert.match(r.text ?? '', /Seite 1 ---\nTestdokument mit genug Text/);
  assert.equal(r.bilder.length, 0);
  assert.deepEqual(calls.slice(1, 3), ['GET /archivierung/private/dokumente/d1/downloadlink', 'DIRECT /archivierung/private/direktdownload/TOKEN123']);
  const path = r.info.gespeichertUnter as string;
  assert.equal(path, join(o.downloadDir, '4711_Test.pdf'));
  assert.equal(statSync(path).mode & 0o777, 0o600);
  assert.equal(readFileSync(path).subarray(0, 4).toString(), '%PDF');
});

test('auto + scanned PDF (no text): falls back to preview pages', async () => {
  const { c, calls } = stub({ ext: 'PDF', original: { data: makePdf(), contentType: 'application/pdf' }, seiten: 5 });
  const r = await getDokumentInhalt(c, 'd1', opts());
  assert.equal(r.text, undefined);
  assert.equal(r.bilder.length, 3);
  assert.equal(r.bilder[0].mimeType, 'image/jpeg');
  assert.ok(calls.includes('BIN /archivierung/private/dokumente/d1/preview/3'));
  assert.ok(!calls.includes('BIN /archivierung/private/dokumente/d1/preview/4'));
  assert.ok((r.info.hinweise as string[]).some((h) => h.includes('vonSeite=4')));
});

test('auto + PDF with very little text: text and page images', async () => {
  const { c } = stub({ ext: 'PDF', original: { data: makePdf('S. 1'), contentType: 'application/pdf' } });
  const r = await getDokumentInhalt(c, 'd1', opts());
  assert.match(r.text ?? '', /S\. 1/);
  assert.equal(r.bilder.length, 1);
});

test('auto + image file: original inline, no preview call', async () => {
  const { c, calls } = stub({ ext: 'png', original: { data: PNG, contentType: 'image/png' } });
  const r = await getDokumentInhalt(c, 'd1', opts());
  assert.deepEqual(r.bilder.map((b) => b.mimeType), ['image/png']);
  assert.ok(!calls.some((x) => x.startsWith('BIN ')));
});

test('bilder without speichern on a PDF: no original download at all', async () => {
  const { c, calls } = stub({ ext: 'PDF', original: { data: makePdf('x'), contentType: 'application/pdf' }, seiten: 2 });
  const r = await getDokumentInhalt(c, 'd1', opts({ modus: 'bilder', vonSeite: 2 }));
  assert.equal(r.bilder.length, 1);
  assert.ok(!calls.some((x) => x.includes('downloadlink')));
  assert.ok(calls.includes('BIN /archivierung/private/dokumente/d1/preview/2'));
});

test('text is cut at maxZeichen; no download right -> only page images', async () => {
  const long = { data: new TextEncoder().encode('a'.repeat(2000)), contentType: 'text/plain' };
  const r1 = await getDokumentInhalt(stub({ ext: 'txt', original: long }).c, 'd1', opts({ maxZeichen: 500 }));
  assert.equal(r1.text?.length, 500);
  assert.equal(r1.info.textGekuerzt, true);

  const { c, calls } = stub({ ext: 'PDF', original: long, rechte: { rechte: [{ kennung: 'Archivierung.Dokument.Lesen' }] } });
  const r2 = await getDokumentInhalt(c, 'd1', opts());
  assert.ok(!calls.some((x) => x.includes('downloadlink')));
  assert.equal(r2.bilder.length, 1);
  assert.ok((r2.info.hinweise as string[])[0].includes('Kein Recht'));
});
