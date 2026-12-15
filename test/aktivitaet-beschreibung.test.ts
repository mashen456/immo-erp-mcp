import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createAktivitaet, describeTemplate, htmlToText, type AktivitaetTemplate } from '../src/wodis/aktivitaeten.js';
import type { WodisYuneoClient } from '../src/wodis/client.js';

const HINT = '<p>Gaszählernummer auf Mietvertrag und/oder VE erfassen</p><p><br></p><p><strong><u>Beachten:</u></strong> bei Zählertausch ist die neue Zählernummer mit Tauschdatum zu erfassen</p>';

const TYPES = [
  { id: 't-gas', kennung: null, bezeichnung: 'GaszählerNummer', systemtyp: 'Notiz' },
  { id: 't-notiz', kennung: null, bezeichnung: 'Notiz', systemtyp: 'Notiz' },
];

const TEMPLATES: Record<string, AktivitaetTemplate> = {
  't-gas': {
    wirdBeschreibungUnterstuetzt: true,
    beschreibung: { text: HINT },
    alsWichtigAnzeigen: true,
    merkmalsauspraegungen: [
      {
        aktivitaetsmerkmalId: 'm-zt',
        merkmalBezeichnung: 'Zählertyp Gas',
        datentyp: 'Text',
        isPflichtMerkmal: true,
        isMehrfachAuswahlErlaubt: false,
        erlaubteAuspraegungen: [{ wertId: 'w-gm', wert: 'Gaszähler Mieter' }],
        werteIds: ['w-gm'],
        wert: null,
      },
    ],
  },
  't-notiz': { wirdBeschreibungUnterstuetzt: false, alsWichtigAnzeigen: false },
};

function stub() {
  const posts: { path: string; body: Record<string, unknown> }[] = [];
  let n = 0;
  const c = {
    async get(path: string) {
      if (path.endsWith('/compact-aktivitaetstypen')) return { page: { items: TYPES, size: 20 } };
      const id = path.split('/').pop()!;
      return TEMPLATES[id];
    },
    async postCreate(path: string, body: Record<string, unknown>) {
      posts.push({ path, body });
      return { status: 201, data: `id-${++n}` };
    },
  };
  return { c: c as unknown as WodisYuneoClient, posts };
}

test('Zähler-Art without own description: template hint copied unchanged (like the UI), number as text', async () => {
  const { c, posts } = stub();
  const r = await createAktivitaet(c, { mietvertragId: 'mv', aktivitaetstyp: 'GaszählerNummer', bezeichnung: 'Gaszählernummer Mieter', text: '897TEST' });
  assert.equal(r.id, 'id-3');
  assert.deepEqual(posts.map((p) => p.path), ['/office/private/formatiertetexte', '/office/private/formatiertetexte', '/kommunikation/private/elemente-notiz']);
  assert.equal(posts[0].body.text, HINT);
  assert.equal(posts[1].body.text, '<p>897TEST</p>');
  const body = posts[2].body;
  assert.deepEqual(body.beschreibung, { formatierterTextId: 'id-1' });
  assert.deepEqual(body.formatierteNotizen, [{ formatierterTextId: 'id-2' }]);
  assert.equal(body.alsWichtigAnzeigen, true);
  assert.deepEqual(body.aktivitaetsmerkmale, [{ aktivitaetsmerkmalId: 'm-zt', wert: null, werteIds: ['w-gm'] }]);
});

test('own description wins; plain Notiz gets no description and is not "wichtig"', async () => {
  const a = stub();
  await createAktivitaet(a.c, { mietvertragId: 'mv', aktivitaetstyp: 'GaszählerNummer', bezeichnung: 'x', text: '1', beschreibung: 'Tausch am 01.12.' });
  assert.equal(a.posts[0].body.text, '<p>Tausch am 01.12.</p>');

  const b = stub();
  await createAktivitaet(b.c, { mietvertragId: 'mv', aktivitaetstyp: 'Notiz', bezeichnung: 'Test', text: 'Test' });
  assert.equal(b.posts.length, 2);
  assert.equal(b.posts[1].body.beschreibung, null);
  assert.equal(b.posts[1].body.alsWichtigAnzeigen, false);
});

test('describeTemplate shows the description hint and the "Wichtige Informationen" default', () => {
  const d = describeTemplate(TYPES[0], TEMPLATES['t-gas']);
  assert.equal(d.alsWichtigAnzeigen, true);
  assert.match(d.beschreibungVorlage ?? '', /^Gaszählernummer auf Mietvertrag und\/oder VE erfassen\n\nBeachten: bei Zählertausch/);
  assert.equal(describeTemplate(TYPES[1], TEMPLATES['t-notiz']).beschreibungVorlage, undefined);
  assert.equal(htmlToText('<p>a &amp; b</p><p>c</p>'), 'a & b\nc');
});
