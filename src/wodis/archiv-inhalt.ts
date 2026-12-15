/**
 * Read archive document content (read-only), modelled on the UI:
 *  - original file: GET /archivierung/private/dokumente/{id}/downloadlink -> {url}
 *                   then GET /archivierung/private/direktdownload/{url} (UI: window.open, no bearer)
 *  - page images:   GET /archivierung/private/dokumente/{id}/metadata -> {anzahlSeiten}
 *                   GET /archivierung/private/dokumente/{id}/preview/{seite} -> JPEG (server-rendered, any file type)
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { BinaryResponse, WodisYuneoClient } from './client.js';
import { getDokument, type DokumentSummary } from './archiv.js';

export const MAX_DOWNLOAD_BYTES = 50 * 1024 * 1024;
const MAX_PREVIEW_BYTES = 15 * 1024 * 1024;
/** Larger originals are shown via the (smaller) server-rendered preview pages instead. */
const MAX_INLINE_IMAGE_BYTES = 3.5 * 1024 * 1024;
const TEXT_EXT = new Set(['txt', 'csv', 'eml', 'xml', 'json', 'htm', 'html', 'md']);

export type InhaltModus = 'auto' | 'text' | 'bilder' | 'datei';

export interface InhaltOptionen {
  modus: InhaltModus;
  speichern: boolean;
  downloadDir: string;
  vonSeite: number;
  maxSeiten: number;
  maxZeichen: number;
}

export interface DokumentInhalt {
  info: Record<string, unknown>;
  text?: string;
  bilder: { data: string; mimeType: string }[];
}

export const hatRecht = (d: DokumentSummary, kennung: string) => (d.rechteSet?.rechte ?? []).some((r) => r.kennung === kennung);

/** Image type by magic bytes (preview pages come as application/octet-stream). */
export function sniffImage(b: Uint8Array): string | undefined {
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'image/png';
  if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return 'image/gif';
  if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  return undefined;
}

const isPdf = (b: Uint8Array) => b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46; // %PDF

/** Safe local file name: no path separators/control chars, limited length, keeps the extension. */
export function safeFileName(name: string): string {
  const cleaned = name
    .normalize('NFC')
    .replace(/[\u0000-\u001f\u007f/\\:*?"<>|]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^[.\s]+/, '')
    .trim();
  if (cleaned.length <= 120) return cleaned || 'dokument';
  const dot = cleaned.lastIndexOf('.');
  const ext = dot > 0 && cleaned.length - dot <= 8 ? cleaned.slice(dot) : '';
  return cleaned.slice(0, 120 - ext.length) + ext;
}

export function decodeText(b: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(b).replace(/^﻿/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(b);
  }
}

async function pdfPages(b: Uint8Array): Promise<string[]> {
  const { getDocumentProxy, extractText } = await import('unpdf');
  const pdf = await getDocumentProxy(new Uint8Array(b));
  const r = await extractText(pdf, { mergePages: false });
  return (r.text as string[]).map((t) => t.replace(/[ \t]+\n/g, '\n').trim());
}

export async function downloadOriginal(c: WodisYuneoClient, id: string): Promise<BinaryResponse> {
  const link = await c.get<{ url?: string }>(`/archivierung/private/dokumente/${encodeURIComponent(id)}/downloadlink`);
  if (!link?.url) throw new Error('Wodis hat keinen Download-Link geliefert.');
  return c.getDirectDownload(`/archivierung/private/direktdownload/${link.url}`, MAX_DOWNLOAD_BYTES);
}

export async function previewPages(c: WodisYuneoClient, id: string, von: number, max: number) {
  const meta = await c.get<{ anzahlSeiten?: number }>(`/archivierung/private/dokumente/${encodeURIComponent(id)}/metadata`);
  const anzahl = meta?.anzahlSeiten ?? 0;
  const bilder: { data: string; mimeType: string; seite: number }[] = [];
  for (let s = von; s <= anzahl && bilder.length < max; s++) {
    const r = await c.getBinary(`/archivierung/private/dokumente/${encodeURIComponent(id)}/preview/${s}`, MAX_PREVIEW_BYTES);
    bilder.push({ data: Buffer.from(r.data).toString('base64'), mimeType: sniffImage(r.data) ?? 'image/jpeg', seite: s });
  }
  return { anzahlSeiten: anzahl, bilder };
}

/**
 * Document content for an agent. modus:
 *  - auto:   text for PDFs/text files; page images if there is (almost) no text (scans), Office files and images
 *  - text:   text only
 *  - bilder: page images (image files: the original, if small enough)
 *  - datei:  only save the original, no content
 * speichern=true stores the original (0600) in downloadDir.
 */
export async function getDokumentInhalt(c: WodisYuneoClient, id: string, o: InhaltOptionen): Promise<DokumentInhalt> {
  const d = (await getDokument(c, id)) as DokumentSummary & {
    belegdatum?: string;
    dateiNamenErweiterung?: string;
    vorschauVerfuegbar?: boolean;
  };
  const ext = (d.dateiNamenErweiterung ?? '').replace(/^\./, '').toLowerCase();
  const info: Record<string, unknown> = {
    id,
    nummer: d.nummer,
    bezeichnung: d.bezeichnung,
    archiv: d.archiv?.bezeichnung,
    akten: d.suchkategorien?.map((s) => s.bezeichnung),
    belegdatum: d.belegdatum,
    erfasst: d.erfassungsdatum,
    dateityp: ext || undefined,
  };
  const hinweise: string[] = [];
  const bilder: { data: string; mimeType: string }[] = [];
  let text: string | undefined;
  let wenigText = false;

  const darfDownload = hatRecht(d, 'Archivierung.Dokument.Download');
  const isImageExt = ['jpg', 'jpeg', 'png', 'gif', 'webp'].includes(ext);
  const wantOriginal = o.speichern || o.modus === 'auto' || o.modus === 'text' || (o.modus === 'bilder' && isImageExt);

  let original: BinaryResponse | undefined;
  if (wantOriginal) {
    if (!darfDownload) hinweise.push('Kein Recht Archivierung.Dokument.Download: Originaldatei nicht verfügbar, nur Seitenbilder.');
    else {
      original = await downloadOriginal(c, id);
      const fileName = safeFileName(original.fileName ?? `${d.bezeichnung}${ext ? `.${ext}` : ''}`);
      info.dateiname = fileName;
      info.groesseBytes = original.data.byteLength;
      if (o.speichern) {
        await mkdir(o.downloadDir, { recursive: true, mode: 0o700 });
        const path = join(o.downloadDir, `${d.nummer}_${fileName}`);
        await writeFile(path, original.data, { mode: 0o600 });
        info.gespeichertUnter = path;
      }
    }
  }

  // ---- text
  if (original && (o.modus === 'auto' || o.modus === 'text')) {
    if (isPdf(original.data)) {
      const pages = await pdfPages(original.data);
      info.seiten = pages.length;
      const chosen = pages.slice(o.vonSeite - 1);
      const joined = chosen.map((t, i) => `--- Seite ${o.vonSeite + i} ---\n${t}`).join('\n\n');
      const nonWs = chosen.join('').replace(/\s/g, '').length;
      if (nonWs > 0) text = joined;
      else hinweise.push('Das PDF enthält keinen Text, vermutlich ein Scan.' + (o.modus === 'text' ? ' Mit inhalt="bilder" die Seitenbilder abrufen.' : ''));
      // a few characters per page (stamps, page numbers on a scan): also send the page images in auto mode
      wenigText = nonWs > 0 && nonWs < 10 * Math.max(1, chosen.length);
    } else if (TEXT_EXT.has(ext) || original.contentType.startsWith('text/')) {
      text = decodeText(original.data);
    } else if (o.modus === 'text') {
      hinweise.push(`Für Dateityp "${ext || original.contentType}" gibt es keine Textausgabe. Mit inhalt="bilder" die Seitenbilder abrufen.`);
    }
    if (text !== undefined && text.length > o.maxZeichen) {
      text = text.slice(0, o.maxZeichen);
      info.textGekuerzt = true;
      hinweise.push(`Text nach ${o.maxZeichen} Zeichen gekürzt. Mehr mit maxZeichen oder vonSeite.`);
    }
  }

  // ---- images
  const wantImages = o.modus === 'bilder' || (o.modus === 'auto' && (text === undefined || wenigText));
  if (wantImages) {
    const mime = original ? sniffImage(original.data) : undefined;
    if (original && mime && original.data.byteLength <= MAX_INLINE_IMAGE_BYTES && o.vonSeite === 1) {
      bilder.push({ data: Buffer.from(original.data).toString('base64'), mimeType: mime });
      info.bilder = ['Originalbild'];
    } else if (d.vorschauVerfuegbar === false) {
      hinweise.push('Für dieses Dokument gibt es keine Seitenvorschau.');
    } else {
      const p = await previewPages(c, id, o.vonSeite, o.maxSeiten);
      info.seiten ??= p.anzahlSeiten;
      bilder.push(...p.bilder.map(({ data, mimeType }) => ({ data, mimeType })));
      info.bilder = p.bilder.map((b) => `Seite ${b.seite}`);
      const last = p.bilder.at(-1)?.seite ?? o.vonSeite - 1;
      if (last < p.anzahlSeiten) hinweise.push(`Seitenbilder ${o.vonSeite}–${last} von ${p.anzahlSeiten}. Weitere mit vonSeite=${last + 1}.`);
    }
  }

  if (o.modus === 'auto' && text !== undefined && !wantImages) hinweise.push('Seitenbilder bei Bedarf mit inhalt="bilder".');
  if (hinweise.length) info.hinweise = hinweise;
  return { info, text, bilder };
}
