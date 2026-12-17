import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { WodisYuneoClient } from '../src/wodis/client.js';
import {
  buildSchriftverkehrBody,
  getSchriftverkehrErgebnis,
  heuteBerlin,
  istFertig,
  nenntNummer,
  planeSchriftverkehr,
  schrittStatus,
  searchWiederkehrendeZahlungen,
  waehleVorlage,
  RECHT_SCHRIFTVERKEHR,
} from '../src/wodis/zahlungen.js';

const VORLAGEN = [
  { id: 'v-1010', nummer: 22, bezeichnung: '1010 Muster Wiederkehrende Zahlungen' },
  { id: 'v-5010', nummer: 138, bezeichnung: '5010 ABC - Wiederkehrende Zahlung' },
  { id: 'v-viban', nummer: 256, bezeichnung: 'Änderung VIBAN Wiederkehrende Zahlungen' },
];

test('nenntNummer matches whole numbers only', () => {
  assert.ok(nenntNummer('10120 - Grundsteuer - Stadt Beispiel', 10120));
  assert.ok(nenntNummer('10121, 10120, 10122 - DL - Bank', 10120));
  assert.ok(!nenntNummer('10123 - Strom - Stadtwerke VK 20210120503', 10120));
  assert.ok(!nenntNummer('101200 - Wasser', 10120));
});

test('waehleVorlage: by Mandant prefix, by number, by name; errors list the options', () => {
  assert.equal(waehleVorlage(VORLAGEN, '1010').id, 'v-1010');
  assert.equal(waehleVorlage(VORLAGEN, '1010', '138').id, 'v-5010');
  assert.equal(waehleVorlage(VORLAGEN, '1010', 'änderung viban').id, 'v-viban');
  assert.throws(() => waehleVorlage(VORLAGEN, '8020'), /keine Vorlage.*Nr\. 22/s);
  assert.throws(() => waehleVorlage(VORLAGEN, '1010', 'Wiederkehrende'), /nicht eindeutig/);
  assert.throws(() => waehleVorlage(VORLAGEN, '1010', '999'), /nicht gefunden/);
});

test('heuteBerlin uses German local date', () => {
  assert.equal(heuteBerlin(new Date('2026-12-17T23:30:00Z')), '2026-12-18');
  assert.equal(heuteBerlin(new Date('2026-07-01T21:59:00Z')), '2026-07-01');
});

test('buildSchriftverkehrBody mirrors the UI request (template settings, three dates, user)', () => {
  const body = buildSchriftverkehrBody({
    zahlungId: 'z-1',
    kategorieId: 'k-1',
    fensterId: 'f-1',
    benutzerId: 'u-1',
    heute: '2026-12-17',
    vorlage: {
      id: 'v-1010',
      bezeichnung: '1010 Muster Wiederkehrende Zahlungen ',
      einstellungen: { dokumenteEinstellung: 'DirektVerarbeiten', anschreiben: 'Getrennt', isArchivierung: true, archiv: { id: 'a-1', kennung: 'Sepa-Mandate', bezeichnung: 'Sepa-Mandate' }, archivBezeichnung: '1010 Muster Wiederkehrende Zahlungen ' },
    },
  });
  assert.deepEqual(body, {
    mandantId: null, standardFilterId: null, parentProzessId: null,
    stammdatumIds: ['z-1'], anschreibenkategorieId: 'k-1', serienbriefvorlageId: 'v-1010', fensterId: 'f-1',
    dokumentErstellung: 'DirektVerarbeiten', bezeichnung: 'Wiederkehrende Zahlungen',
    isArchivierung: true, archivId: 'a-1', archivBezeichnung: '1010 Muster Wiederkehrende Zahlungen ',
    belegdatum: '2026-12-17', barcodes: [], auswertungdatum: '2026-12-17', eingabefelder: [],
    aktivitaetEinstellung: null, dokumentVersandEinstellung: null, benutzerImAnschreibenId: 'u-1',
    erstellungsdatumImAnschreiben: '2026-12-17', anschreiben: 'Getrennt', anschreibenrollen: [],
    spezifischeEinstellung: null, versandoptionCrm: null, versandoptionEmail: null, versandoptionDuv: null,
    totalFilterItemsCount: null, filterErgebnisId: null,
  });
});

const step = (art: string, ok: number, fail = 0, run = 0) => ({ art, anzahlOk: ok, anzahlInBearbeitung: run, anzahlFehlgeschlagen: fail, summe: 1 });

test('step status and "finished"', () => {
  assert.equal(schrittStatus(step('Erstellung', 1)), 'ok');
  assert.equal(schrittStatus(step('Archivierung', 0, 1)), 'fehlgeschlagen');
  assert.equal(schrittStatus(step('PdfKonvertierung', 0, 0, 1)), 'in Bearbeitung');
  assert.equal(schrittStatus(step('Archivierung', 0)), 'offen');
  assert.ok(!istFertig({ id: 'p', status: 'x', ende: null }));
  assert.ok(!istFertig({ id: 'p', status: 'x', ende: '2026-12-17T18:00:00', ergebnisse: [step('Archivierung', 0, 0, 1)] }));
  assert.ok(istFertig({ id: 'p', status: 'x', ende: '2026-12-17T18:00:00', ergebnisse: [step('Archivierung', 0, 1)] }));
});

function stub(routes: Record<string, (params?: Record<string, unknown>) => unknown>) {
  const calls: { method: string; path: string; params?: unknown; body?: unknown }[] = [];
  const c = {
    async get(path: string, params?: Record<string, unknown>) {
      calls.push({ method: 'GET', path, params });
      const key = Object.keys(routes).find((k) => path.includes(k));
      if (!key) throw new Error(`unexpected GET ${path}`);
      return routes[key](params);
    },
    async getTransaktion() {
      return { transaktion: { id: 'f-1' }, freischaltung: { rechte: { rechte: [{ kennung: RECHT_SCHRIFTVERKEHR }] } } };
    },
    async postCreate(path: string, body: unknown) {
      calls.push({ method: 'POST', path, body });
      return { status: 202, data: 'p-1' };
    },
    async getDirectDownload() {
      throw new Error('no download in this test');
    },
  };
  return { c: c as unknown as WodisYuneoClient, calls };
}

test('search by WE number filters whole-number matches and status locally', async () => {
  const items = [
    { id: 'a', nummer: 1, bezeichnung: '10120 - Grundsteuer - Stadt', status: 'Aktiv' },
    { id: 'b', nummer: 2, bezeichnung: '10123 - Strom VK 20210120503', status: 'Aktiv' },
    { id: 'c', nummer: 3, bezeichnung: '10120 - Versicherung', status: 'DeaktivNeuanlage' },
  ];
  const { c, calls } = stub({ wiederkehrendezahlungen: () => ({ page: { items, totalItemsCount: 3 } }) });
  const r = await searchWiederkehrendeZahlungen(c, { wirtschaftseinheitNummer: 10120, status: 'Aktiv', top: 20, skip: 0 });
  assert.deepEqual(r.items.map((i) => i.id), ['a', 'c']);
  assert.equal(r.totalItems, 2);
  const f = String((calls[0].params as Record<string, unknown>).$filter);
  assert.match(f, /substringof\(toupper\(bezeichnung\),'10120'\)/);
  assert.match(f, /status eq 'Aktiv'/);
});

test('plan picks the Mandant template and does not write', async () => {
  const { c, calls } = stub({
    'wiederkehrendezahlungen-finanzbuchhaltung': () => ({ id: 'z-1', nummer: 942, bezeichnung: '10120 - Grundsteuer', status: 'Aktiv', mandant: { id: 'm', kennung: '1010', bezeichnung: 'Muster KG' } }),
    'compact-anschreibenkategorien': () => ({ page: { items: [{ id: 'k-1', kennung: 'WiederkehrendeZahlungen', kategorie: 'WiederkehrendeZahlungen' }, { id: 'k-2', kennung: 'Sammelmandat' }] } }),
    'compact-vorlagen': () => ({ page: { items: VORLAGEN, totalItemsCount: 3 } }),
    'vorlagen-serienbriefe/v-1010': () => ({ id: 'v-1010', bezeichnung: 'x', isZurNutzungFreigegeben: true, einstellungen: { isArchivierung: true, archiv: { id: 'a-1', bezeichnung: 'Sepa-Mandate' }, archivBezeichnung: 'Mandat ' } }),
    '/querschnitt/private/me': () => ({ id: 'u-1' }),
  });
  const plan = await planeSchriftverkehr(c, 'z-1');
  assert.equal(plan.vorlage.nummer, 22);
  assert.equal(plan.body.serienbriefvorlageId, 'v-1010');
  assert.equal(plan.body.archivId, 'a-1');
  assert.deepEqual(plan.body.stammdatumIds, ['z-1']);
  assert.match(plan.archivierung, /Sepa-Mandate/);
  assert.ok(calls.every((x) => x.method === 'GET'));
});

test('result reports a failed archiving step and does not list files while running', async () => {
  let n = 0;
  const done = { id: 'p-1', status: 'Fehlgeschlagen', ende: '2026-12-17T18:23:55', prozessuebersichtNummer: 7, ergebnisse: [step('Erstellung', 1), step('PdfKonvertierung', 1), step('Archivierung', 0, 1)], zusammenerfassung: { rueckmeldung: 'Fehlerhaft' } };
  const { c, calls } = stub({
    '/office/private/schriftverkehr/p-1': () => (n++ === 0 ? { id: 'p-1', status: 'InBearbeitung', ende: null, ergebnisse: [] } : done),
    prozessdateien: () => ({ page: { items: [{ dateiId: 'd-1', bezeichnung: 'Mandat', groesse: 114, format: 'Pdf' }], totalItemsCount: 1 } }),
  });
  const opts = { speichern: false, formate: ['pdf'], downloadDir: '/nonexistent', pollMs: 1 };
  const running = await getSchriftverkehrErgebnis(c, 'p-1', { ...opts, warteMs: 0 });
  assert.equal(running.fertig, false);
  assert.match(running.hinweis ?? '', /NICHT erneut erstellen/);
  assert.ok(!calls.some((x) => x.path.includes('prozessdateien')));
  const r = await getSchriftverkehrErgebnis(c, 'p-1', { ...opts, warteMs: 1000 });
  assert.equal(r.fertig, true);
  assert.equal(r.archiviert, false);
  assert.deepEqual(r.schritte, { Erstellung: 'ok', PdfKonvertierung: 'ok', Archivierung: 'fehlgeschlagen' });
  assert.equal(r.dateien[0].format, 'Pdf');
  assert.match(r.hinweis ?? '', /NICHT archiviert/);
});
