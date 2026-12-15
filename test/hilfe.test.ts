import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { readSkill, skillAbschnitt, SKILL_URL } from '../src/hilfe.js';

const md = readSkill();

test('skill has front matter with name/description, served without it', () => {
  const raw = readFileSync(SKILL_URL, 'utf8');
  assert.match(raw, /^---\nname: immo-erp\ndescription: /);
  assert.ok(!md.startsWith('---'));
  assert.match(md, /^# immo-erp/);
});

test('sections by name (umlauts), by number and sub-sections', () => {
  const akt = skillAbschnitt(md, 'Aktivitäten');
  assert.match(akt, /^## 4\. Aktivitäten/);
  assert.ok(akt.includes('KaltWasserzählerNummer'));
  assert.ok(!akt.includes('## 5.'));
  assert.match(skillAbschnitt(md, '5'), /^## 5\. Archiv/);
  const rez = skillAbschnitt(md, 'rezepte');
  assert.match(rez, /^### Rezepte/);
  assert.ok(!rez.includes('### Typische Fehlermeldungen'));
  assert.equal(skillAbschnitt(md), md);
  assert.match(skillAbschnitt(md, 'gibtsnicht'), /nicht gefunden\. Vorhanden:\n- # immo-erp|nicht gefunden\. Vorhanden:\n- 1\. Grundregeln/);
});

test('every tool named in the skill exists (no drift between guide and code)', () => {
  const src = readFileSync(new URL('../src/tools.ts', import.meta.url), 'utf8');
  const registered = new Set([...src.matchAll(/'(wodis_[a-z_]+)',\n\s+\{/g)].map((m) => m[1]));
  const mentioned = new Set([...md.matchAll(/\bwodis_[a-z_]+/g)].map((m) => m[0]));
  const missing = [...mentioned].filter((t) => !registered.has(t));
  assert.deepEqual(missing, []);
  assert.ok(registered.has('wodis_hilfe'));
});
