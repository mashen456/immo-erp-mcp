/**
 * The agent guide (skills/immo-erp/SKILL.md) served through the wodis_hilfe tool, so every MCP client gets it,
 * also those without skill support. The file ships with the git checkout and is updated with it.
 */
import { readFileSync } from 'node:fs';

export const SKILL_URL = new URL('../skills/immo-erp/SKILL.md', import.meta.url);

const norm = (s: string) =>
  s
    .toLowerCase()
    .replace(/ä/g, 'ae')
    .replace(/ö/g, 'oe')
    .replace(/ü/g, 'ue')
    .replace(/ß/g, 'ss')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Guide without YAML front matter. */
export function readSkill(url: URL = SKILL_URL): string {
  return readFileSync(url, 'utf8').replace(/^---\n[\s\S]*?\n---\n+/, '');
}

/**
 * One section of the guide: the first "## " heading, else the first "### " heading, whose text contains
 * `abschnitt` (umlaut/case-insensitive; "4" matches "## 4. …"). Runs until the next heading of the same or a
 * higher level. Without a hit: the list of headings.
 */
export function skillAbschnitt(md: string, abschnitt?: string): string {
  if (!abschnitt?.trim()) return md;
  const lines = md.split('\n');
  const want = norm(abschnitt);
  for (const level of ['## ', '### ']) {
    const start = lines.findIndex((l) => l.startsWith(level) && norm(l.slice(level.length)).includes(want));
    if (start < 0) continue;
    const depth = level.length - 1;
    let end = lines.length;
    for (let i = start + 1; i < lines.length; i++) {
      const m = /^(#{1,6}) /.exec(lines[i]);
      if (m && m[1].length <= depth) {
        end = i;
        break;
      }
    }
    return lines.slice(start, end).join('\n').trim();
  }
  const headings = lines.filter((l) => /^#{2,3} /.test(l)).map((l) => l.replace(/^(#+) /, (_, h: string) => (h.length === 3 ? '  - ' : '- ')));
  return `Abschnitt "${abschnitt}" nicht gefunden. Vorhanden:\n${headings.join('\n')}`;
}
