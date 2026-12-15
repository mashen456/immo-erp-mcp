/**
 * Activities (Aktivitäten / Kommunikationselemente) on a Mietvertrag, Einheit (Verwaltungseinheit), Objekt or
 * Wirtschaftseinheit – rebuilt from captured UI traffic (captures/aktivitaeten/, 2026-12-15; Mietvertrag and
 * Objekt captured, same endpoints, only stammdatenbereich/traegerId differ):
 *
 *   GET  /kommunikation/private/kommunikationselemente?traegerId&stammdatenbereich&prioritaetIntern=Wichtig|Aktuell&$top&$skip
 *        (without prioritaetIntern the list also contains archive documents)
 *   GET  /kommunikation/private/elemente-{notiz|aufgabe|termin}/{id}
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

/** Stammdatenbereiche of the carriers ("Träger") an activity can hang on (names from the UI bundle / captures). */
export const STAMMDATENBEREICHE = {
  mietvertrag: 'MIBU_Mietvertrag',
  einheit: 'EIBU_IMAK_INST_MIBU_MOBA_REGI_TEBE_Verwaltungseinheit',
  objekt: 'EIBU_IMAK_INST_MIBU_MOBA_REGI_TEBE_Objekt',
  wirtschaftseinheit: 'EIBU_IMAK_INST_MIBU_MOBA_REGI_TEBE_Wirtschaftseinheit',
} as const;
export const STAMMDATENBEREICH_MIETVERTRAG = STAMMDATENBEREICHE.mietvertrag;

export type TraegerArt = keyof typeof STAMMDATENBEREICHE;
export interface Traeger {
  art: TraegerArt;
  id: string;
}
/** Exactly one of the carrier ids (tool parameters) -> Traeger. */
export function resolveTraeger(a: { mietvertragId?: string; einheitId?: string; objektId?: string; wirtschaftseinheitId?: string }): Traeger {
  const given = (
    [
      ['mietvertrag', a.mietvertragId],
      ['einheit', a.einheitId],
      ['objekt', a.objektId],
      ['wirtschaftseinheit', a.wirtschaftseinheitId],
    ] as const
  ).filter(([, id]) => id?.trim());
  if (given.length !== 1) throw new Error('Genau eine ID angeben: mietvertragId, einheitId, objektId oder wirtschaftseinheitId.');
  return { art: given[0][0], id: given[0][1]!.trim() };
}

export const TRAEGER_LABEL: Record<TraegerArt, string> = {
  mietvertrag: 'Mietvertrag',
  einheit: 'Einheit',
  objekt: 'Objekt',
  wirtschaftseinheit: 'Wirtschaftseinheit',
};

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
  /** Pre-filled title of the type (e.g. "Zählernummern Hauptzähler Wasser/Strom/Gas"); used when no bezeichnung is given. */
  bezeichnung?: string | null;
  /** Pre-filled description (HTML) of the type, e.g. the meter-exchange hint of the Zähler types. The UI copies it. */
  beschreibung?: { text?: string | null } | null;
  alsWichtigAnzeigen?: boolean;
  beginn?: string | null;
  faellig?: string | null;
  [k: string]: unknown;
}

export interface CreateAktivitaetInput {
  traeger: Traeger;
  /** type id or exact name (Bezeichnung, case/space-insensitive) */
  aktivitaetstyp: string;
  /** title; default: the template's pre-filled title */
  bezeichnung?: string;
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

export async function listAktivitaetstypen(c: WodisYuneoClient, t: Traeger): Promise<AktivitaetstypCompact[]> {
  const out: AktivitaetstypCompact[] = [];
  for (let p = 1; p <= 20; p++) {
    const r = await c.get<{ page: { items: AktivitaetstypCompact[]; size?: number } }>(
      '/kommunikation/private/kommunikationselemente/compact-aktivitaetstypen',
      { stammdatenbereich: STAMMDATENBEREICHE[t.art], traegerId: t.id, pageNumber: p, compactType: 'CreateAktivitaetstypMitGruppierung' },
    );
    const items = r?.page?.items ?? [];
    out.push(...items);
    if (items.length === 0 || items.length < (r.page.size ?? 20)) break;
  }
  return out;
}

export function getAktivitaetTemplate(c: WodisYuneoClient, typ: AktivitaetstypCompact, t: Traeger): Promise<AktivitaetTemplate> {
  return c.get(`/kommunikation/private/elemente-${typ.systemtyp.toLowerCase()}-template/${encodeURIComponent(typ.id)}`, {
    stammdatenbereich: STAMMDATENBEREICHE[t.art],
    traegerId: t.id,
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
    bezeichnungVorlage: tpl.bezeichnung?.trim() || undefined,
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
  const bezeichnung = input.bezeichnung?.trim() || tpl.bezeichnung?.trim();
  if (!bezeichnung) throw new Error(`Die Art "${typ.bezeichnung.trim()}" hat keinen vorbelegten Titel – bitte "bezeichnung" angeben.`);
  const bereich = STAMMDATENBEREICHE[input.traeger.art];
  const body: Record<string, unknown> = {
    bezeichnung,
    aktivitaetstypId: typ.id,
    stammdatumId: input.traeger.id,
    stammdatenbereich: bereich,
    aktivitaetsmerkmale: buildMerkmale(tpl, input.merkmale),
    verknuepfteAktivitaeten: [],
    verknuepfteDokumente: [],
    verknuepfteArbeitsauftraegeIds: [],
    verknuepfteExterneVerweise: [],
    verweise: (tpl.verweise ?? [{ stammdatenbereich: bereich, verweisId: input.traeger.id, verweisTyp: 'Hauptverweis' }]).map(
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
  const types = await listAktivitaetstypen(c, input.traeger);
  const typ = resolveTyp(types, input.aktivitaetstyp);
  const tpl = await getAktivitaetTemplate(c, typ, input.traeger);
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
  return { id: r.data, typ: typ.bezeichnung.trim(), systemtyp: typ.systemtyp, traeger: TRAEGER_LABEL[input.traeger.art], bezeichnung: body.bezeichnung };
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

// ---- read existing activities -------------------------------------------------------------------

export interface AktivitaetListItem {
  id: string;
  nummer?: number;
  bezeichnung?: string;
  /** activity type name, e.g. "GaszählerNummer" */
  typ?: string;
  /** Notiz | Aufgabe | Termin | … */
  kommunikationselementTyp?: string;
  datum?: string;
  statusIntern?: unknown;
}

export type Prioritaet = 'Wichtig' | 'Aktuell';

/** Activities of a carrier as in the UI tabs "Wichtige Informationen" (Wichtig) and "Aktuell". $skip paging. */
export async function listAktivitaeten(c: WodisYuneoClient, t: Traeger, prioritaet: Prioritaet, max = 50): Promise<AktivitaetListItem[]> {
  const out: AktivitaetListItem[] = [];
  const top = Math.min(max, 50);
  for (let skip = 0; out.length < max; skip += top) {
    const r = await c.get<{ page: { items: AktivitaetListItem[] } }>('/kommunikation/private/kommunikationselemente', {
      traegerId: t.id,
      stammdatenbereich: STAMMDATENBEREICHE[t.art],
      prioritaetIntern: prioritaet,
      $top: top,
      ...(skip ? { $skip: skip } : {}),
    });
    const items = r?.page?.items ?? [];
    out.push(...items);
    if (items.length < top) break;
  }
  return out.slice(0, max);
}

interface TextBlock {
  text?: string | null;
  erfassungsdatum?: string;
  erfasser?: { bezeichnung?: string };
}

/** Readable summary of an element from GET elemente-{systemtyp}/{id}: texts as plain text, Merkmale as names/values. */
export function aktivitaetDetails(systemtyp: string, d: Record<string, unknown>) {
  const notizen = (d.notizen as TextBlock[] | undefined) ?? [];
  const beschreibung = d.beschreibung as TextBlock | null | undefined;
  const merkmale = ((d.merkmalsauspraegungen as MerkmalTemplate[] | undefined) ?? [])
    .map((m) => {
      const werte = m.werteIds?.length
        ? (m.erlaubteAuspraegungen ?? []).filter((a) => m.werteIds!.includes(a.wertId)).map((a) => a.wert.trim())
        : m.wert !== null && m.wert !== undefined && m.wert !== ''
          ? [m.wert]
          : [];
      return [m.merkmalBezeichnung.trim(), werte.join(', ')] as const;
    })
    .filter(([, v]) => v);
  const typ = d.aktivitaetstyp as { bezeichnung?: string } | undefined;
  return {
    id: d.id,
    nummer: d.nummer,
    systemtyp: systemtyp.charAt(0).toUpperCase() + systemtyp.slice(1),
    art: typ?.bezeichnung?.trim(),
    bezeichnung: d.bezeichnung,
    wichtig: d.alsWichtigAnzeigen,
    erfasst: d.erfasst,
    erfasstVon: notizen[0]?.erfasser?.bezeichnung ?? beschreibung?.erfasser?.bezeichnung,
    text: notizen.map((n) => htmlToText(n.text)).filter(Boolean).join('\n\n') || undefined,
    beschreibung: htmlToText(beschreibung?.text),
    merkmale: merkmale.length ? Object.fromEntries(merkmale) : undefined,
    beginn: d.beginn,
    faellig: d.faellig,
    start: d.start,
    ende: d.ende,
    ort: d.ort,
  };
}
