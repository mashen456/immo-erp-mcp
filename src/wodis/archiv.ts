/**
 * Document archive (DMS) upload into a Mietvertrag's file – rebuilt from captured UI traffic
 * (captures/archiv/, 2026-12-15):
 *
 *   GET  /archivierung/private/dokumente/compact-archivesuchkategorieedit?stammdatenbereich&pageNumber&compactType=Create  -> Akten (e.g. "Mieterakte")
 *   GET  /archivierung/private/dokumente/compact-archiveedit?stammdatenbereich&suchkategorieId&pageNumber&compactType=Create -> Archive (e.g. "MI-Schriftverkehr")
 *   GET  /archivierung/private/archive/{archivId}/dokumente-template?stammdatenbereich&traegerId -> template incl. 21 prefilled index values
 *   POST /archivierung/private/dateien  (multipart, field name = file name)                     -> [{id, name, fileName}]
 *   POST /archivierung/private/dokumente {archivId, bezeichnung, belegdatum, indexSets, dokumentUploadId, …} -> 201, id
 *
 * Index values are taken from the template unchanged (verified against the capture: identical except that
 * empty strings are sent as null).
 */
import { readFile, stat } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import type { WodisYuneoClient } from './client.js';
import { STAMMDATENBEREICH_MIETVERTRAG } from './aktivitaeten.js';

export const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;

const MIME: Record<string, string> = {
  '.pdf': 'application/pdf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.tif': 'image/tiff', '.tiff': 'image/tiff',
  '.txt': 'text/plain', '.csv': 'text/csv', '.doc': 'application/msword', '.xls': 'application/vnd.ms-excel',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.msg': 'application/vnd.ms-outlook', '.eml': 'message/rfc822',
};

interface Compact {
  id: string;
  kennung?: string | null;
  bezeichnung: string;
}

interface TemplateIndexWert {
  id: string;
  index: { id: string; bezeichnung?: string };
  wert: string | null;
  wertNumber: number | null;
  wertDatetime: string | null;
  isManualEntry: boolean;
  isPflichtIndex?: boolean;
}

interface DokumentTemplate {
  archiv?: Compact;
  indexSets?: { nummer: number; subsets: { nummer: number; indexWerte: TemplateIndexWert[] }[] }[];
  [k: string]: unknown;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

async function compactAll(c: WodisYuneoClient, path: string, params: Record<string, string>): Promise<Compact[]> {
  const out: Compact[] = [];
  for (let p = 1; p <= 20; p++) {
    const r = await c.get<{ page: { items: Compact[]; size?: number } }>(path, { ...params, pageNumber: p, compactType: 'Create' });
    const items = r?.page?.items ?? [];
    out.push(...items);
    if (items.length === 0 || items.length < (r.page.size ?? 20)) break;
  }
  return out;
}

export function listAkten(c: WodisYuneoClient): Promise<Compact[]> {
  return compactAll(c, '/archivierung/private/dokumente/compact-archivesuchkategorieedit', { stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG });
}

export function listArchive(c: WodisYuneoClient, akteId: string): Promise<Compact[]> {
  return compactAll(c, '/archivierung/private/dokumente/compact-archiveedit', { stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG, suchkategorieId: akteId });
}

/** All Akten with their Archive (read-only), for agents to pick from. */
export async function listAktenMitArchiven(c: WodisYuneoClient) {
  const akten = await listAkten(c);
  return Promise.all(akten.map(async (a) => ({ akte: a.bezeichnung, archive: (await listArchive(c, a.id)).map((x) => x.bezeichnung) })));
}

function pick(list: Compact[], wanted: string, what: string): Compact {
  const hit = list.find((x) => x.id === wanted) ?? list.find((x) => norm(x.bezeichnung) === norm(wanted)) ?? list.find((x) => norm(x.kennung ?? '') === norm(wanted));
  if (!hit) throw new Error(`Unbekannte ${what} "${wanted}". Möglich: ${list.map((x) => x.bezeichnung).join(', ')}`);
  return hit;
}

export function getDokumentTemplate(c: WodisYuneoClient, archivId: string, mietvertragId: string): Promise<DokumentTemplate> {
  return c.get(`/archivierung/private/archive/${encodeURIComponent(archivId)}/dokumente-template`, {
    stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG,
    traegerId: mietvertragId,
  });
}

/** Template index sets -> request index sets (captured mapping; "" becomes null). */
export function indexSetsFromTemplate(tpl: DokumentTemplate) {
  return (tpl.indexSets ?? []).map((set) => ({
    nummer: set.nummer,
    subsets: set.subsets.map((sub) => ({
      nummer: sub.nummer,
      indexWerte: sub.indexWerte.map((w) => ({
        id: w.id,
        indexId: w.index.id,
        wert: w.wert === '' ? null : w.wert,
        isManualEntry: w.isManualEntry,
        wertNumber: typeof w.wertNumber === 'number' && Number.isInteger(w.wertNumber) ? Math.trunc(w.wertNumber) : w.wertNumber,
        wertDatetime: w.wertDatetime,
      })),
    })),
  }));
}

export function buildDokumentBody(archivId: string, bezeichnung: string, belegdatum: Date, uploadId: string, tpl: DokumentTemplate) {
  return {
    anCrmSenden: false,
    archivId,
    belegdatum: belegdatum.toISOString(),
    bezeichnung,
    indexSets: indexSetsFromTemplate(tpl),
    notizen: [],
    verknuepfteAktivitaeten: [],
    verknuepfteDokumente: [],
    anhaenge: [],
    dokumentUploadId: uploadId,
    vererbenWieVe: false,
    vererbenObjektVe: false,
    postkorbId: null,
    vererben: null,
  };
}

export interface ArchivUploadInput {
  mietvertragId: string;
  akte: string; // e.g. "Mieterakte"
  archiv: string; // e.g. "MI-Schriftverkehr"
  bezeichnung: string;
  belegdatum?: string; // YYYY-MM-DD, default today
  datei: { pfad: string } | { name: string; base64: string };
}

async function loadFile(d: ArchivUploadInput['datei']): Promise<{ name: string; data: Uint8Array }> {
  if ('pfad' in d) {
    const st = await stat(d.pfad);
    if (!st.isFile()) throw new Error(`${d.pfad} ist keine Datei.`);
    if (st.size > MAX_UPLOAD_BYTES) throw new Error(`Datei zu groß (${st.size} Bytes, max. ${MAX_UPLOAD_BYTES}).`);
    return { name: basename(d.pfad), data: new Uint8Array(await readFile(d.pfad)) };
  }
  const data = new Uint8Array(Buffer.from(d.base64, 'base64'));
  if (data.byteLength > MAX_UPLOAD_BYTES) throw new Error(`Datei zu groß (${data.byteLength} Bytes, max. ${MAX_UPLOAD_BYTES}).`);
  return { name: basename(d.name), data };
}

/** Resolve Akte/Archiv, load template and file – everything that can fail BEFORE writing. */
export async function prepareArchivUpload(c: WodisYuneoClient, input: ArchivUploadInput) {
  const akte = pick(await listAkten(c), input.akte, 'Akte');
  const archiv = pick(await listArchive(c, akte.id), input.archiv, 'Archiv');
  const tpl = await getDokumentTemplate(c, archiv.id, input.mietvertragId);
  if (!tpl.indexSets?.length) throw new Error(`Vorlage für Archiv "${archiv.bezeichnung}" enthält keine Indizes – Abbruch.`);
  const file = await loadFile(input.datei);
  if (file.data.byteLength === 0) throw new Error('Datei ist leer.');
  const ext = extname(file.name).toLowerCase();
  const contentType = MIME[ext];
  if (!contentType) throw new Error(`Dateityp "${ext || '(ohne Endung)'}" nicht unterstützt. Erlaubt: ${Object.keys(MIME).join(', ')}`);
  const belegdatum = input.belegdatum ? new Date(`${input.belegdatum}T12:00:00Z`) : new Date();
  if (Number.isNaN(belegdatum.getTime())) throw new Error(`Ungültiges Belegdatum "${input.belegdatum}" (YYYY-MM-DD).`);
  return { akte, archiv, tpl, file, contentType, belegdatum };
}

// ---- list / read / delete (captured 2026-12-15) --------------------------------------------

export interface DokumentSummary {
  id: string;
  nummer: number;
  bezeichnung: string;
  archiv?: Compact;
  erfassungsdatum?: string;
  suchkategorien?: Compact[];
  archivierungStatus?: string;
  rechteSet?: { rechte?: { kennung: string }[] };
  [k: string]: unknown;
}

interface Page<T> {
  page: { items: T[]; currentNumber?: number; totalCount?: number; totalItemsCount?: number };
}

/** Pages until page.totalCount (= number of pages in the captured responses). */
async function allPages<T>(c: WodisYuneoClient, path: string, params: Record<string, string | number>): Promise<T[]> {
  const out: T[] = [];
  for (let p = 1; p <= 50; p++) {
    const r = await c.get<Page<T>>(path, { ...params, pageNumber: p });
    const items = r?.page?.items ?? [];
    out.push(...items);
    if (items.length === 0 || p >= (r.page.totalCount ?? 1)) break;
  }
  return out;
}

/** Akten that hold documents of this Mietvertrag, with counts (UI: GET …/dokumente/compact-suchkategorien). */
export function listTraegerAkten(c: WodisYuneoClient, mietvertragId: string) {
  return allPages<Compact & { anzahlDokumente?: number }>(c, '/archivierung/private/dokumente/compact-suchkategorien', {
    traegerId: mietvertragId,
    stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG,
  });
}

/** Documents of a Mietvertrag per Akte (UI: GET /archivierung/private/dokumente?traegerId&stammdatenbereich&suchkategorieId&$top). */
export async function listDokumente(c: WodisYuneoClient, mietvertragId: string, akte?: string) {
  let akten = await listTraegerAkten(c, mietvertragId);
  if (akte) akten = [pick(akten, akte, 'Akte (mit Dokumenten an diesem Vertrag)')];
  const result: { akte: string; anzahl?: number; dokumente: DokumentSummary[] }[] = [];
  for (const a of akten) {
    // OData paging here: pageNumber is rejected (400), $skip works; totalCount is null after page 1.
    const dokumente: DokumentSummary[] = [];
    const top = 50;
    for (let skip = 0; skip < 5000; skip += top) {
      const r = await c.get<Page<DokumentSummary>>('/archivierung/private/dokumente', {
        traegerId: mietvertragId,
        stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG,
        suchkategorieId: a.id,
        $top: top,
        ...(skip ? { $skip: skip } : {}),
      });
      const items = r?.page?.items ?? [];
      dokumente.push(...items);
      if (items.length < top) break;
    }
    result.push({ akte: a.bezeichnung, anzahl: a.anzahlDokumente, dokumente });
  }
  return result;
}

export function getDokument(c: WodisYuneoClient, id: string): Promise<DokumentSummary & { belegdatum?: string; aufbewahrungBis?: string }> {
  return c.get(`/archivierung/private/dokumente/${encodeURIComponent(id)}`);
}

export const darfLoeschen = (d: DokumentSummary) => (d.rechteSet?.rechte ?? []).some((r) => r.kennung === 'Archivierung.Dokument.Loeschen');

/** Captured: a single DELETE /archivierung/private/dokumente/{id} → 204, no If-Match, no body. */
export function deleteDokument(c: WodisYuneoClient, id: string): Promise<number> {
  return c.deleteResource(`/archivierung/private/dokumente/${encodeURIComponent(id)}`);
}

/** Upload + create the archive document (2 writes). */
export async function archivUpload(c: WodisYuneoClient, input: ArchivUploadInput) {
  const p = await prepareArchivUpload(c, input);
  const up = await c.postMultipart<{ id: string; name: string; fileName: string }[]>('/archivierung/private/dateien', p.file.name, p.contentType, p.file.data);
  const uploadId = up?.[0]?.id;
  if (!uploadId) throw new Error('Upload lieferte keine ID – Dokument wurde nicht angelegt.');
  const r = await c.postCreate<string>('/archivierung/private/dokumente', buildDokumentBody(p.archiv.id, input.bezeichnung, p.belegdatum, uploadId, p.tpl));
  if (!r.data) throw new Error(`Anlegen meldet ${r.status}, aber keine Dokument-ID.`);
  return { dokumentId: r.data, akte: p.akte.bezeichnung, archiv: p.archiv.bezeichnung, datei: p.file.name, bytes: p.file.data.byteLength };
}
