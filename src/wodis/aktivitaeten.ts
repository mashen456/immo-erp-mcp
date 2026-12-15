/**
 * Activities (Aktivitäten / Kommunikationselemente) on a Mietvertrag – rebuilt from captured UI traffic
 * (captures/aktivitaeten/, 2026-12-15):
 *
 *   GET  /kommunikation/private/kommunikationselemente/compact-aktivitaetstypen?stammdatenbereich&traegerId&pageNumber&compactType
 *   GET  /kommunikation/private/elemente-{systemtyp}-template/{aktivitaetstypId}?stammdatenbereich&traegerId
 *   POST /office/private/formatiertetexte {text: "<p>…</p>"}            -> id   (Notiz text, optional Beschreibung)
 *   POST /kommunikation/private/elemente-{notiz|aufgabe|termin} {…}     -> id   (201)
 *   DELETE /kommunikation/private/kommunikationselemente/{id}           -> 204
 *
 * The body is built from the type's template exactly like the UI does (verweise, default assignee,
 * preselected Merkmale, default Beginn/Fällig). Dates use the UI's odd format "YYYY-MM-DDTHH:mm:ss:00"
 * in local (Europe/Berlin) wall time.
 */
import type { WodisYuneoClient } from './client.js';

export const STAMMDATENBEREICH_MIETVERTRAG = 'MIBU_Mietvertrag';

export interface AktivitaetstypCompact {
  id: string;
  kennung: string | null;
  bezeichnung: string;
  systemtyp: string; // Notiz | Aufgabe | Termin
  systemkategorie?: string;
  gruppierung?: unknown;
}

interface Auspraegung {
  wertId: string;
  wert: string;
}

interface MerkmalTemplate {
  aktivitaetsmerkmalId: string;
  merkmalBezeichnung: string;
  datentyp: string;
  isPflichtMerkmal: boolean;
  isMehrfachAuswahlErlaubt: boolean;
  erlaubteAuspraegungen: Auspraegung[] | null;
  werteIds: string[] | null;
  wert: string | null;
}

export interface AktivitaetTemplate {
  merkmalsauspraegungen?: MerkmalTemplate[];
  verweise?: { stammdatenbereich: string; verweisId: string; verweisTyp: string }[];
  bearbeitungDurchBenutzer?: { benutzerId: string }[];
  bearbeitungDurchGruppen?: { gruppeId?: string }[];
  wirdBeschreibungUnterstuetzt?: boolean;
  /** Pre-filled description (HTML) of the type, e.g. the meter-exchange hint of the Zähler types. The UI copies it. */
  beschreibung?: { text?: string | null } | null;
  alsWichtigAnzeigen?: boolean;
  beginn?: string | null;
  faellig?: string | null;
  [k: string]: unknown;
}

export interface CreateAktivitaetInput {
  mietvertragId: string;
  /** type id or exact name (Bezeichnung, case/space-insensitive) */
  aktivitaetstyp: string;
  bezeichnung: string;
  /** plain text, becomes the note text (formatierteNotizen) */
  text?: string;
  /** plain text description; only for types that support it (Notiz types) */
  beschreibung?: string;
  /** Merkmal name -> value; for choice Merkmale the value must be one of the allowed values */
  merkmale?: Record<string, string>;
  /** Aufgabe: "YYYY-MM-DD" or "YYYY-MM-DDTHH:mm" (local time) */
  beginn?: string;
  faellig?: string;
  /** Termin */
  start?: string;
  ende?: string;
  ort?: string;
  alsWichtigAnzeigen?: boolean;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

export async function listAktivitaetstypen(c: WodisYuneoClient, mietvertragId: string): Promise<AktivitaetstypCompact[]> {
  const out: AktivitaetstypCompact[] = [];
  for (let p = 1; p <= 20; p++) {
    const r = await c.get<{ page: { items: AktivitaetstypCompact[]; size?: number } }>(
      '/kommunikation/private/kommunikationselemente/compact-aktivitaetstypen',
      { stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG, traegerId: mietvertragId, pageNumber: p, compactType: 'CreateAktivitaetstypMitGruppierung' },
    );
    const items = r?.page?.items ?? [];
    out.push(...items);
    if (items.length === 0 || items.length < (r.page.size ?? 20)) break;
  }
  return out;
}

export function getAktivitaetTemplate(c: WodisYuneoClient, typ: AktivitaetstypCompact, mietvertragId: string): Promise<AktivitaetTemplate> {
  return c.get(`/kommunikation/private/elemente-${typ.systemtyp.toLowerCase()}-template/${encodeURIComponent(typ.id)}`, {
    stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG,
    traegerId: mietvertragId,
  });
}

/** Summary of what a type needs, for agents (read-only). */
export function describeTemplate(typ: AktivitaetstypCompact, tpl: AktivitaetTemplate) {
  return {
    id: typ.id,
    bezeichnung: typ.bezeichnung.trim(),
    systemtyp: typ.systemtyp,
    felder:
      typ.systemtyp === 'Termin' ? ['start', 'ende', 'ort'] : typ.systemtyp === 'Aufgabe' ? ['beginn', 'faellig'] : [],
    beschreibungMoeglich: !!tpl.wirdBeschreibungUnterstuetzt,
    beschreibungVorlage: tpl.wirdBeschreibungUnterstuetzt ? htmlToText(tpl.beschreibung?.text) : undefined,
    alsWichtigAnzeigen: typ.systemtyp === 'Notiz' ? !!tpl.alsWichtigAnzeigen : undefined,
    merkmale: (tpl.merkmalsauspraegungen ?? []).map((m) => ({
      name: m.merkmalBezeichnung.trim(),
      pflicht: m.isPflichtMerkmal,
      datentyp: m.datentyp,
      auswahl: m.erlaubteAuspraegungen?.map((a) => a.wert.trim()),
      mehrfach: m.isMehrfachAuswahlErlaubt || undefined,
      vorbelegt: m.werteIds?.length
        ? m.erlaubteAuspraegungen?.filter((a) => m.werteIds!.includes(a.wertId)).map((a) => a.wert.trim())
        : (m.wert ?? undefined),
    })),
  };
}

/** "YYYY-MM-DD" | "YYYY-MM-DDTHH:mm[:ss]" | ISO with offset  ->  "YYYY-MM-DDTHH:mm:ss:00" (Europe/Berlin wall time, as the UI sends). */
export function toUiDate(v: string | null | undefined): string | null {
  if (!v) return null;
  const local = v.match(/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}):(\d{2})(?::(\d{2}))?)?$/);
  if (local) return `${local[1]}T${local[2] ?? '00'}:${local[3] ?? '00'}:${local[4] ?? '00'}:00`;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) throw new Error(`Ungültiges Datum "${v}" (erwartet YYYY-MM-DD oder YYYY-MM-DDTHH:mm).`);
  const p = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
    }).formatToParts(d).map((x) => [x.type, x.value]),
  );
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}:${p.second}:00`;
}

const escapeHtml = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[ch] as string);
/** Plain text -> the UI's HTML (one <p> per line, as captured: "<p>897TEST</p>"). */
export const toHtml = (text: string) => text.split(/\r?\n/).map((l) => `<p>${escapeHtml(l)}</p>`).join('');

/** The UI's HTML -> plain text, for showing template texts to agents. */
export function htmlToText(html: string | null | undefined): string | undefined {
  if (!html) return undefined;
  const t = html
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return t || undefined;
}

/** Creates a formatted text. Plain text is converted like the UI; template HTML is passed through unchanged. */
async function createText(c: WodisYuneoClient, text: string, isHtml = false): Promise<string> {
  const r = await c.postCreate<string>('/office/private/formatiertetexte', { text: isHtml ? text : toHtml(text) });
  if (!r.data) throw new Error('Text konnte nicht angelegt werden (keine ID).');
  return r.data;
}

/**
 * Map {Merkmal: value} onto the template's Merkmale (keeps template defaults for the others).
 * Like the UI, Merkmale without any value are not sent at all (verified against captured Aufgabe/Termin).
 */
export function buildMerkmale(tpl: AktivitaetTemplate, values: Record<string, string> = {}) {
  return buildMerkmaleAll(tpl, values).filter((m) => m.werteIds.length > 0 || (m.wert !== null && m.wert !== ''));
}

function buildMerkmaleAll(tpl: AktivitaetTemplate, values: Record<string, string>) {
  const tm = tpl.merkmalsauspraegungen ?? [];
  const byName = new Map(tm.map((m) => [norm(m.merkmalBezeichnung), m]));
  for (const k of Object.keys(values)) {
    if (!byName.has(norm(k))) throw new Error(`Unbekanntes Merkmal "${k}". Möglich: ${tm.map((m) => m.merkmalBezeichnung.trim()).join(', ') || '(keine)'}`);
  }
  return tm.map((m) => {
    const given = Object.entries(values).find(([k]) => norm(k) === norm(m.merkmalBezeichnung))?.[1];
    let werteIds = [...(m.werteIds ?? [])];
    let wert = m.wert ?? null;
    if (given !== undefined) {
      if (m.erlaubteAuspraegungen?.length) {
        const wanted = m.isMehrfachAuswahlErlaubt ? given.split(',').map((s) => norm(s)) : [norm(given)];
        const hits = m.erlaubteAuspraegungen.filter((a) => wanted.includes(norm(a.wert)));
        if (hits.length !== wanted.length) {
          throw new Error(`Wert "${given}" für "${m.merkmalBezeichnung.trim()}" nicht erlaubt. Möglich: ${m.erlaubteAuspraegungen.map((a) => a.wert.trim()).join(', ')}`);
        }
        werteIds = hits.map((a) => a.wertId);
        wert = null;
      } else {
        wert = given;
        werteIds = [];
      }
    }
    if (m.isPflichtMerkmal && werteIds.length === 0 && (wert === null || wert === '')) {
      throw new Error(`Pflicht-Merkmal "${m.merkmalBezeichnung.trim()}" fehlt.`);
    }
    return { aktivitaetsmerkmalId: m.aktivitaetsmerkmalId, wert, werteIds };
  });
}

export function resolveTyp(types: AktivitaetstypCompact[], wanted: string): AktivitaetstypCompact {
  const t = types.find((x) => x.id === wanted) ?? types.find((x) => norm(x.bezeichnung) === norm(wanted));
  if (!t) throw new Error(`Unbekannte Aktivitätsart "${wanted}". Möglich: ${types.map((x) => x.bezeichnung.trim()).join(', ')}`);
  if (!['Notiz', 'Aufgabe', 'Termin'].includes(t.systemtyp)) {
    throw new Error(`Systemtyp "${t.systemtyp}" wurde noch nicht aufgezeichnet – nur Notiz, Aufgabe und Termin werden unterstützt.`);
  }
  return t;
}

/** Builds exactly the body the UI POSTs (captured for Notiz, Aufgabe and Termin). Text ids are created separately. */
export function buildAktivitaetBody(
  typ: AktivitaetstypCompact,
  tpl: AktivitaetTemplate,
  input: CreateAktivitaetInput,
  textIds: { notiz?: string; beschreibung?: string },
): Record<string, unknown> {
  const body: Record<string, unknown> = {
    bezeichnung: input.bezeichnung,
    aktivitaetstypId: typ.id,
    stammdatumId: input.mietvertragId,
    stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG,
    aktivitaetsmerkmale: buildMerkmale(tpl, input.merkmale),
    verknuepfteAktivitaeten: [],
    verknuepfteDokumente: [],
    verknuepfteArbeitsauftraegeIds: [],
    verknuepfteExterneVerweise: [],
    verweise: (tpl.verweise ?? [{ stammdatenbereich: STAMMDATENBEREICH_MIETVERTRAG, verweisId: input.mietvertragId, verweisTyp: 'Hauptverweis' }]).map(
      (v) => ({ stammdatenbereich: v.stammdatenbereich, verweisId: v.verweisId, verweisTyp: v.verweisTyp }),
    ),
    formatierteNotizen: textIds.notiz ? [{ formatierterTextId: textIds.notiz }] : [],
    beginn: typ.systemtyp === 'Aufgabe' ? toUiDate(input.beginn ?? tpl.beginn) : null,
    faellig: typ.systemtyp === 'Aufgabe' ? toUiDate(input.faellig ?? tpl.faellig) : null,
    datumUndUhrzeitErinnerung: null,
    annehmen: false,
    bearbeitungDurchBenutzer: (tpl.bearbeitungDurchBenutzer ?? []).map((b) => ({ benutzerId: b.benutzerId })),
    bearbeitungDurchGruppen: [],
    istErinnerung: false,
    beschreibung: textIds.beschreibung ? { formatierterTextId: textIds.beschreibung } : null,
  };
  // "Wichtige Informationen": default comes from the type's template (plain "Notiz" = false, Zähler-Arten = true)
  if (typ.systemtyp === 'Notiz') body.alsWichtigAnzeigen = input.alsWichtigAnzeigen ?? (tpl.alsWichtigAnzeigen as boolean | undefined) ?? false;
  if (typ.systemtyp === 'Termin') {
    if (!input.start) throw new Error('Für einen Termin ist "start" Pflicht (YYYY-MM-DDTHH:mm).');
    body.erinnerungVorStart = null;
    body.start = toUiDate(input.start);
    body.ende = toUiDate(input.ende ?? input.start);
    body.ort = input.ort ?? null;
  }
  return body;
}

/** Full create flow: template -> text(s) -> POST elemente-{systemtyp}. Returns the new id. */
export async function createAktivitaet(c: WodisYuneoClient, input: CreateAktivitaetInput) {
  const types = await listAktivitaetstypen(c, input.mietvertragId);
  const typ = resolveTyp(types, input.aktivitaetstyp);
  const tpl = await getAktivitaetTemplate(c, typ, input.mietvertragId);
  if (input.beschreibung && !tpl.wirdBeschreibungUnterstuetzt) {
    throw new Error(`Die Art "${typ.bezeichnung.trim()}" hat keine Beschreibung – bitte "text" verwenden.`);
  }
  // validate everything (Merkmale, dates) BEFORE anything is written
  buildAktivitaetBody(typ, tpl, input, {});
  // like the UI: without an own description, the type's pre-filled description (e.g. meter-exchange hint) is copied
  const tplBeschreibung = tpl.wirdBeschreibungUnterstuetzt ? tpl.beschreibung?.text : undefined;
  const textIds = {
    beschreibung: input.beschreibung
      ? await createText(c, input.beschreibung)
      : tplBeschreibung
        ? await createText(c, tplBeschreibung, true)
        : undefined,
    notiz: input.text ? await createText(c, input.text) : undefined,
  };
  const body = buildAktivitaetBody(typ, tpl, input, textIds);
  const r = await c.postCreate<string>(`/kommunikation/private/elemente-${typ.systemtyp.toLowerCase()}`, body);
  if (!r.data) throw new Error(`Anlegen meldet ${r.status}, aber keine ID.`);
  return { id: r.data, typ: typ.bezeichnung.trim(), systemtyp: typ.systemtyp };
}

/** Reads an activity (tries the captured element endpoints) – used to show what would be deleted. */
export async function getAktivitaet(c: WodisYuneoClient, id: string): Promise<{ systemtyp: string; data: Record<string, unknown> }> {
  for (const sys of ['notiz', 'aufgabe', 'termin']) {
    try {
      return { systemtyp: sys, data: await c.get(`/kommunikation/private/elemente-${sys}/${encodeURIComponent(id)}`) };
    } catch {
      /* try next */
    }
  }
  throw new Error(`Aktivität ${id} nicht gefunden (Notiz/Aufgabe/Termin).`);
}

export function deleteAktivitaet(c: WodisYuneoClient, id: string): Promise<number> {
  return c.deleteResource(`/kommunikation/private/kommunikationselemente/${encodeURIComponent(id)}`);
}
