/**
 * Wiederkehrende Zahlungen (recurring payments, UI: Verträge > Wiederkehrende Zahlungen) and their
 * Schriftverkehr (e.g. SEPA mandate letter), modelled on captured UI traffic:
 *  - list/search: GET /integriertebankenschnittstelle/private/wiederkehrendezahlungen?$filter&$top&$skip
 *                 (search box = substringof(toupper(bezeichnung), TEXT))
 *  - detail:      GET /integriertebankenschnittstelle/private/wiederkehrendezahlungen-finanzbuchhaltung/{id}
 *  - bank link:   GET /integriertebankenschnittstelle/private/zahlungsverkehrtraegerzuordnungen/{traegerkennung.id}
 *  - letter categories: GET /office/private/vorlagen-serienbriefe/compact-anschreibenkategorien?transaktionId
 *  - letter templates:  GET /office/private/vorlagen/compact-vorlagen?transaktionId&vorlageArt=Serienbrief&anschreibenkategorieId
 *  - template detail:   GET /office/private/vorlagen-serienbriefe/{id}
 *  - create letter:     POST /integriertebankenschnittstelle/private/wiederkehrendezahlungen-schriftverkehre -> 202, process id
 *  - result:      GET /office/private/schriftverkehr/{prozessId} (steps), GET /querschnitt/private/prozesse/{id}/prozessdateien
 *  - file:        GET /office/private/schriftverkehr-dokumente/{dateiId}/downloadlink -> {url}, then
 *                 GET /office/private/schriftverkehr-dokumente-direktdownload/{url} (no bearer, path taken from the SPA)
 * Live-checked (read-only): $skip paging, $orderby, mandantNummern and `status eq 'Aktiv'` work; `nummer eq 942` gives a 500.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { safeFileName } from './archiv-inhalt.js';
import { odataAnd, odataContains, odataEq, type BinaryResponse, type WodisYuneoClient } from './client.js';

const BASE = '/integriertebankenschnittstelle/private';
export const TRANSAKTION_WIEDERKEHRENDE_ZAHLUNG = 'INBA-ZAHLUNGSVORGANGFINANZBUCHHALTUNG';
export const KATEGORIE_WIEDERKEHRENDE_ZAHLUNGEN = 'WiederkehrendeZahlungen';
export const RECHT_SCHRIFTVERKEHR = 'IntegrierteBankenschnittstelle.WiederkehrendeZahlung.Schriftverkehr';
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const PAGE = 50;

interface Ref {
  id: string;
  kennung: string | null;
  bezeichnung: string | null;
}
interface Paged<T> {
  page: { items: T[]; totalItemsCount?: number; totalCount?: number };
}

export interface ZahlungSummary {
  id: string;
  nummer: number;
  bezeichnung: string;
  status: string;
  mandant?: Ref;
  sachkonto?: Ref | null;
  personenkonto?: Ref | null;
  personenkontenart?: string | null;
  traegerkennung?: Ref | null;
  [k: string]: unknown;
}

export interface ZahlungSuche {
  text?: string;
  wirtschaftseinheitNummer?: number;
  status?: string;
  top: number;
  skip: number;
}

/** True if `nummer` occurs in the text as a whole number ("10120" matches "10121, 10120 - …" but not "210120" or "101200"). */
export function nenntNummer(text: string, nummer: number): boolean {
  return new RegExp(`(?<!\\d)${nummer}(?!\\d)`).test(text);
}

const kurz = (z: ZahlungSummary) => ({
  id: z.id,
  nummer: z.nummer,
  bezeichnung: z.bezeichnung,
  status: z.status,
  mandant: z.mandant ? `${z.mandant.kennung} ${z.mandant.bezeichnung ?? ''}`.trim() : undefined,
  sachkonto: z.sachkonto ? `${z.sachkonto.kennung} ${z.sachkonto.bezeichnung ?? ''}`.trim() : undefined,
  personenkonto: z.personenkonto ? `${z.personenkonto.kennung} ${z.personenkonto.bezeichnung ?? ''}`.trim() : undefined,
  personenkontenart: z.personenkontenart ?? undefined,
});

/**
 * Search recurring payments. The WE number is not a field of the list (always null there); it is only part of
 * the Bezeichnung ("10120 - Grundsteuer - Stadt Beispiel", collective payments: "10121, 10120, 10122 - …").
 * So a WE filter loads all text matches and keeps those naming the number as a whole number.
 */
export async function searchWiederkehrendeZahlungen(c: WodisYuneoClient, s: ZahlungSuche) {
  const needle = s.text ?? (s.wirtschaftseinheitNummer !== undefined ? String(s.wirtschaftseinheitNummer) : undefined);
  const filter = odataAnd(needle ? odataContains('bezeichnung', needle) : undefined, s.status ? odataEq('status', s.status) : undefined);
  if (s.wirtschaftseinheitNummer === undefined) {
    const r = await c.get<Paged<ZahlungSummary>>(`${BASE}/wiederkehrendezahlungen`, { $filter: filter, $top: s.top, $skip: s.skip || undefined });
    return { totalItems: r.page.totalItemsCount ?? undefined, returned: r.page.items.length, skip: s.skip, items: r.page.items.map(kurz) };
  }
  const we = s.wirtschaftseinheitNummer;
  const all: ZahlungSummary[] = [];
  let total: number | undefined;
  let mehr = false;
  for (let skip = 0; ; skip += PAGE) {
    const r = await c.get<Paged<ZahlungSummary>>(`${BASE}/wiederkehrendezahlungen`, { $filter: filter, $top: PAGE, $skip: skip || undefined });
    all.push(...r.page.items);
    total ??= r.page.totalItemsCount ?? undefined; // only the first page reports the total
    if (r.page.items.length < PAGE) break;
    if (all.length >= 1000) {
      mehr = true;
      break;
    }
  }
  const hits = all.filter((z) => nenntNummer(z.bezeichnung ?? '', we));
  const items = hits.slice(s.skip, s.skip + s.top);
  return {
    totalItems: hits.length,
    returned: items.length,
    skip: s.skip,
    ...(mehr ? { hinweis: `Nur die ersten ${all.length} von ${total ?? 'vielen'} Texttreffern geprüft; Suche mit text eingrenzen.` } : {}),
    items: items.map(kurz),
  };
}

export interface ZahlungDetail extends ZahlungSummary {
  kundenNummer?: string | null;
  buchungstext?: string | null;
  glaeubigerId?: string | null;
  mandatsreferenz?: string | null;
}

export async function getWiederkehrendeZahlung(c: WodisYuneoClient, id: string) {
  const z = await c.get<ZahlungDetail>(`${BASE}/wiederkehrendezahlungen-finanzbuchhaltung/${encodeURIComponent(id)}`);
  let bank: Record<string, unknown> | undefined;
  if (z.traegerkennung?.id) {
    try {
      const b = await c.get<{ viban?: string; riban?: string; endToEndId?: string }>(
        `${BASE}/zahlungsverkehrtraegerzuordnungen/${encodeURIComponent(z.traegerkennung.id)}`,
      );
      bank = { virtuelleIban: b.viban, iban: b.riban, endToEndId: b.endToEndId };
    } catch {
      /* optional – detail stays usable without it */
    }
  }
  return { ...z, ...(bank ? { bankzuordnung: bank } : {}) };
}

// ---- Schriftverkehr (SEPA mandate letter) -----------------------------------------------------

export interface Vorlage {
  id: string;
  nummer: number | null;
  bezeichnung: string;
  dateiname?: string;
}

interface VorlageDetail {
  id: string;
  bezeichnung: string;
  isZurNutzungFreigegeben?: boolean;
  einstellungen?: {
    dokumenteEinstellung?: string;
    anschreiben?: string;
    isArchivierung?: boolean;
    archiv?: Ref | null;
    archivBezeichnung?: string | null;
  } | null;
}

export interface SchriftverkehrKontext {
  fensterId: string;
  kategorieId: string;
  vorlagen: Vorlage[];
}

/** Window id, letter category "Wiederkehrende Zahlungen" and its templates. Throws without the Schriftverkehr right. */
export async function ladeSchriftverkehrKontext(c: WodisYuneoClient): Promise<SchriftverkehrKontext> {
  const t = await c.getTransaktion(TRANSAKTION_WIEDERKEHRENDE_ZAHLUNG);
  if (!(t.freischaltung?.rechte?.rechte ?? []).some((r) => r.kennung === RECHT_SCHRIFTVERKEHR)) {
    throw new Error(`Kein Recht ${RECHT_SCHRIFTVERKEHR} für diesen Benutzer.`);
  }
  const fensterId = t.transaktion.id;
  const kats = await c.get<Paged<Ref & { kategorie?: string }>>('/office/private/vorlagen-serienbriefe/compact-anschreibenkategorien', {
    transaktionId: fensterId,
    zuletztVerwendeteAnschreibenKategorieAnzeigen: 'true',
    compactType: 'Create',
  });
  const kat = kats.page.items.find((k) => (k.kategorie ?? k.kennung) === KATEGORIE_WIEDERKEHRENDE_ZAHLUNGEN);
  if (!kat) throw new Error('Anschreibenkategorie „Wiederkehrende Zahlungen“ nicht gefunden.');
  const vorlagen: Vorlage[] = [];
  for (let p = 1; p <= 10; p++) {
    const r = await c.get<Paged<Vorlage>>('/office/private/vorlagen/compact-vorlagen', {
      transaktionId: fensterId,
      vorlageArt: 'Serienbrief',
      anschreibenkategorieId: kat.id,
      pageNumber: p,
      compactType: 'Create',
    });
    vorlagen.push(...r.page.items.map((v) => ({ id: v.id, nummer: v.nummer, bezeichnung: (v.bezeichnung ?? '').trim(), dateiname: v.dateiname })));
    if (vorlagen.length >= (r.page.totalItemsCount ?? 0) || r.page.items.length === 0) break;
  }
  return { fensterId, kategorieId: kat.id, vorlagen };
}

/**
 * Template for a payment. Explicit `wunsch` = template number or (part of the) name. Otherwise the template whose name
 * starts with the Mandant number of the payment ("1010 … Wiederkehrende Zahlungen" for Mandant 1010) – must be unique.
 */
export function waehleVorlage(vorlagen: Vorlage[], mandantNummer: string | null | undefined, wunsch?: string): Vorlage {
  const liste = vorlagen.map((v) => `Nr. ${v.nummer} „${v.bezeichnung}“`).join(', ');
  if (wunsch) {
    const w = wunsch.trim().toLowerCase();
    const hits = /^\d+$/.test(w)
      ? vorlagen.filter((v) => String(v.nummer) === w)
      : vorlagen.filter((v) => v.bezeichnung.toLowerCase() === w).length
        ? vorlagen.filter((v) => v.bezeichnung.toLowerCase() === w)
        : vorlagen.filter((v) => v.bezeichnung.toLowerCase().includes(w));
    if (hits.length === 1) return hits[0];
    throw new Error(`Vorlage „${wunsch}“ ${hits.length ? 'ist nicht eindeutig' : 'nicht gefunden'}. Vorhanden: ${liste}`);
  }
  const hits = mandantNummer ? vorlagen.filter((v) => v.bezeichnung.split(/\s+/)[0] === String(mandantNummer).trim()) : [];
  if (hits.length === 1) return hits[0];
  throw new Error(
    `Für Mandant ${mandantNummer ?? '?'} gibt es ${hits.length ? 'mehrere passende Vorlagen' : 'keine Vorlage, deren Name mit der Mandantennummer beginnt'}. ` +
      `Bitte vorlage angeben. Vorhanden: ${liste}`,
  );
}

/** Today as YYYY-MM-DD in German local time (the UI sends the local date). */
export function heuteBerlin(now = new Date()): string {
  return new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(now);
}

/** Request body exactly as the UI sends it for one selected payment and the template's stored settings. */
export function buildSchriftverkehrBody(a: {
  zahlungId: string;
  kategorieId: string;
  fensterId: string;
  vorlage: VorlageDetail;
  benutzerId: string;
  heute: string;
}): Record<string, unknown> {
  const e = a.vorlage.einstellungen ?? {};
  const archivieren = !!e.isArchivierung;
  return {
    mandantId: null,
    standardFilterId: null,
    parentProzessId: null,
    stammdatumIds: [a.zahlungId],
    anschreibenkategorieId: a.kategorieId,
    serienbriefvorlageId: a.vorlage.id,
    fensterId: a.fensterId,
    dokumentErstellung: e.dokumenteEinstellung ?? 'DirektVerarbeiten',
    bezeichnung: 'Wiederkehrende Zahlungen',
    isArchivierung: archivieren,
    archivId: archivieren ? (e.archiv?.id ?? null) : null,
    archivBezeichnung: archivieren ? (e.archivBezeichnung ?? null) : null,
    belegdatum: a.heute,
    barcodes: [],
    auswertungdatum: a.heute,
    eingabefelder: [],
    aktivitaetEinstellung: null,
    dokumentVersandEinstellung: null,
    benutzerImAnschreibenId: a.benutzerId,
    erstellungsdatumImAnschreiben: a.heute,
    anschreiben: e.anschreiben ?? 'Getrennt',
    anschreibenrollen: [],
    spezifischeEinstellung: null,
    versandoptionCrm: null,
    versandoptionEmail: null,
    versandoptionDuv: null,
    totalFilterItemsCount: null,
    filterErgebnisId: null,
  };
}

export interface SchriftverkehrPlan {
  zahlung: ReturnType<typeof kurz>;
  vorlage: Vorlage;
  archivierung: string;
  body: Record<string, unknown>;
}

/** Everything needed to create the letter, without writing (also the preview shown before confirm). */
export async function planeSchriftverkehr(c: WodisYuneoClient, zahlungId: string, vorlageWunsch?: string): Promise<SchriftverkehrPlan> {
  const z = await c.get<ZahlungDetail>(`${BASE}/wiederkehrendezahlungen-finanzbuchhaltung/${encodeURIComponent(zahlungId)}`);
  const ctx = await ladeSchriftverkehrKontext(c);
  const vorlage = waehleVorlage(ctx.vorlagen, z.mandant?.kennung, vorlageWunsch);
  const detail = await c.get<VorlageDetail>(`/office/private/vorlagen-serienbriefe/${encodeURIComponent(vorlage.id)}`);
  if (detail.isZurNutzungFreigegeben === false) throw new Error(`Vorlage Nr. ${vorlage.nummer} ist nicht zur Nutzung freigegeben.`);
  const me = await c.get<{ id: string }>('/querschnitt/private/me');
  const body = buildSchriftverkehrBody({ zahlungId: z.id, kategorieId: ctx.kategorieId, fensterId: ctx.fensterId, vorlage: detail, benutzerId: me.id, heute: heuteBerlin() });
  const e = detail.einstellungen ?? {};
  return {
    zahlung: kurz(z),
    vorlage,
    archivierung: e.isArchivierung ? `Archiv „${e.archiv?.bezeichnung ?? '?'}“ als „${(e.archivBezeichnung ?? '').trim()}“` : 'keine (laut Vorlage)',
    body,
  };
}

export async function starteSchriftverkehr(c: WodisYuneoClient, body: Record<string, unknown>): Promise<string> {
  const r = await c.postCreate<string>(`${BASE}/wiederkehrendezahlungen-schriftverkehre`, body);
  if (typeof r.data !== 'string' || !r.data) throw new Error(`Unerwartete Antwort beim Erstellen (HTTP ${r.status}): keine Prozess-ID.`);
  return r.data;
}

interface SchrittErgebnis {
  art: string;
  anzahlOk: number;
  anzahlInBearbeitung: number;
  anzahlFehlgeschlagen: number;
  anzahlTeilweiseFehlgeschalgen?: number;
  anzahlKeineVerarbeitung?: number;
  summe: number;
}
interface SchriftverkehrStatus {
  id: string;
  status: string;
  bezeichnung?: string;
  start?: string | null;
  ende?: string | null;
  anzahlDokumente?: number;
  prozessuebersichtNummer?: number;
  serienbriefVorlage?: Ref | null;
  ergebnisse?: SchrittErgebnis[];
  zusammenerfassung?: { fehlerAnzahl?: number; warnungAnzahl?: number; rueckmeldung?: string } | null;
}

export const schrittStatus = (s: SchrittErgebnis): string =>
  s.anzahlInBearbeitung > 0
    ? 'in Bearbeitung'
    : s.anzahlFehlgeschlagen > 0 || (s.anzahlTeilweiseFehlgeschalgen ?? 0) > 0
      ? 'fehlgeschlagen'
      : s.summe > 0 && s.anzahlOk === s.summe
        ? 'ok'
        : (s.anzahlKeineVerarbeitung ?? 0) > 0
          ? 'nicht verarbeitet'
          : 'offen';

export const istFertig = (s: SchriftverkehrStatus): boolean => !!s.ende && !(s.ergebnisse ?? []).some((e) => e.anzahlInBearbeitung > 0);

export interface ProzessDatei {
  dateiId: string;
  bezeichnung: string;
  groesse?: number;
  format: string;
}

export async function listProzessDateien(c: WodisYuneoClient, prozessId: string): Promise<ProzessDatei[]> {
  const out: ProzessDatei[] = [];
  for (let p = 1; p <= 10; p++) {
    const r = await c.get<Paged<ProzessDatei>>(`/querschnitt/private/prozesse/${encodeURIComponent(prozessId)}/prozessdateien`, { pageNumber: p });
    out.push(...r.page.items);
    if (out.length >= (r.page.totalItemsCount ?? 0) || r.page.items.length === 0) break;
  }
  return out;
}

export async function downloadProzessDatei(c: WodisYuneoClient, dateiId: string): Promise<BinaryResponse> {
  const link = await c.get<{ url?: string }>(`/office/private/schriftverkehr-dokumente/${encodeURIComponent(dateiId)}/downloadlink`);
  if (!link?.url) throw new Error('Kein Download-Link für die Datei geliefert.');
  return c.getDirectDownload(`/office/private/schriftverkehr-dokumente-direktdownload/${link.url}`, MAX_FILE_BYTES);
}

export interface SchriftverkehrErgebnis {
  prozessId: string;
  prozessNummer?: number;
  status: string;
  fertig: boolean;
  rueckmeldung?: string;
  vorlage?: string;
  start?: string | null;
  ende?: string | null;
  schritte: Record<string, string>;
  archiviert?: boolean;
  dateien: { dateiId: string; bezeichnung: string; format: string; groesseKb?: number; gespeichertUnter?: string; fehler?: string }[];
  hinweis?: string;
}

/**
 * Result of a letter run: step status and files. speichern: store the files of the wanted formats (0600) in downloadDir.
 * warteMs > 0: poll until the run has ended (a run takes roughly 30 s).
 */
export async function getSchriftverkehrErgebnis(
  c: WodisYuneoClient,
  prozessId: string,
  o: { warteMs: number; speichern: boolean; formate: string[]; downloadDir: string; pollMs?: number },
): Promise<SchriftverkehrErgebnis> {
  const path = `/office/private/schriftverkehr/${encodeURIComponent(prozessId)}`;
  const deadline = Date.now() + o.warteMs;
  let s = await c.get<SchriftverkehrStatus>(path);
  while (!istFertig(s) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, o.pollMs ?? 3000));
    s = await c.get<SchriftverkehrStatus>(path);
  }
  const fertig = istFertig(s);
  const schritte = Object.fromEntries((s.ergebnisse ?? []).map((e) => [e.art, schrittStatus(e)]));
  const out: SchriftverkehrErgebnis = {
    prozessId,
    prozessNummer: s.prozessuebersichtNummer,
    status: s.status,
    fertig,
    rueckmeldung: s.zusammenerfassung?.rueckmeldung,
    vorlage: s.serienbriefVorlage?.bezeichnung?.trim(),
    start: s.start,
    ende: s.ende,
    schritte,
    ...(schritte.Archivierung ? { archiviert: schritte.Archivierung === 'ok' } : {}),
    dateien: [],
  };
  if (!fertig) {
    out.hinweis = 'Der Lauf ist noch nicht fertig. Später erneut mit wodis_get_schriftverkehr abfragen – NICHT erneut erstellen.';
    return out;
  }
  const want = new Set(o.formate.map((f) => f.toLowerCase()));
  for (const d of await listProzessDateien(c, prozessId)) {
    const entry: SchriftverkehrErgebnis['dateien'][number] = { dateiId: d.dateiId, bezeichnung: d.bezeichnung, format: d.format, groesseKb: d.groesse };
    if (o.speichern && want.has((d.format ?? '').toLowerCase())) {
      try {
        const bin = await downloadProzessDatei(c, d.dateiId);
        await mkdir(o.downloadDir, { recursive: true, mode: 0o700 });
        const ext = (d.format ?? '').toLowerCase();
        // Der Name kommt aus der Dateiliste: der Servername im Download-Header ist bei
        // Umlauten MIME-kodiert ("=?utf-8?B?…") und dann ohne Endung.
        const name = safeFileName(d.bezeichnung ? `${d.bezeichnung}.${ext}` : (bin.fileName ?? `${d.dateiId}.${ext}`));
        const file = join(o.downloadDir, `${s.prozessuebersichtNummer ?? prozessId}_${name}`);
        await writeFile(file, bin.data, { mode: 0o600 });
        entry.gespeichertUnter = file;
      } catch (e) {
        entry.fehler = (e as Error).message.slice(0, 200);
      }
    }
    out.dateien.push(entry);
  }
  if (schritte.Archivierung === 'fehlgeschlagen') {
    out.hinweis = 'Das Dokument wurde erstellt, aber NICHT archiviert (Schritt Archivierung fehlgeschlagen). Es liegt nur am Prozess; ggf. von Hand in die Akte hochladen.';
  }
  return out;
}
