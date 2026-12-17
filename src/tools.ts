import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { LoginError } from './auth/keycloak.js';
import type { LoginPage } from './auth/login-page.js';
import { NotLoggedInError, type TokenManager } from './auth/token-manager.js';
import {
  odataAnd,
  odataContains,
  odataEq,
  ANREDEN,
  WodisApiError,
  WodisYuneoClient,
  type ListQuery,
  type PagedResponse,
} from './wodis/client.js';
import { readSkill, skillAbschnitt } from './hilfe.js';
import { checkForUpdates, commit, repoRoot, selfUpdate, version } from './update.js';
import {
  aktivitaetDetails,
  createAktivitaet,
  deleteAktivitaet,
  describeTemplate,
  getAktivitaet,
  getAktivitaetTemplate,
  listAktivitaeten,
  listAktivitaetstypen,
  resolveTraeger,
  TRAEGER_LABEL,
  type Prioritaet,
} from './wodis/aktivitaeten.js';
import { getDokumentInhalt } from './wodis/archiv-inhalt.js';
import {
  getSchriftverkehrErgebnis,
  getWiederkehrendeZahlung,
  planeSchriftverkehr,
  searchWiederkehrendeZahlungen,
  starteSchriftverkehr,
} from './wodis/zahlungen.js';
import { archivUpload, darfLoeschen, deleteDokument, getDokument, listAktenMitArchiven, listDokumente } from './wodis/archiv.js';

type ToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string };
type ToolResult = { content: ToolContent[]; isError?: boolean };

const NOISE = new Set(['rechteSet', 'authorizationDetails', 'entityTag']);

/** Drop permission blocks, nulls and empty arrays to keep tool output small. */
function clean(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(clean);
  if (v && typeof v === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, val] of Object.entries(v)) {
      if (NOISE.has(k) || val === null || val === undefined) continue;
      if (Array.isArray(val) && val.length === 0) continue;
      out[k] = clean(val);
    }
    return out;
  }
  return v;
}

const text = (t: string, isError = false): ToolResult => ({ content: [{ type: 'text', text: t }], ...(isError ? { isError } : {}) });

function errorResult(e: unknown): ToolResult {
  if (e instanceof NotLoggedInError || e instanceof LoginError) return text(e.message, true);
  if (e instanceof WodisApiError) return text(`Wodis-API-Fehler ${e.status}: ${e.body.slice(0, 400)}`, true);
  return text(`Fehler: ${(e as Error).message}`, true);
}

async function run(fn: () => Promise<unknown>): Promise<ToolResult> {
  try {
    const r = await fn();
    return text(typeof r === 'string' ? r : JSON.stringify(clean(r), null, 1));
  } catch (e) {
    return errorResult(e);
  }
}

function page<T>(r: PagedResponse<T>, q: ListQuery) {
  return {
    totalItems: r.page.totalItemsCount ?? undefined,
    returned: r.page.items.length,
    skip: q.skip ?? 0,
    hasMore: r.page.items.length >= (q.top ?? 20),
    items: r.page.items,
  };
}

const paging = {
  top: z.number().int().min(1).max(50).optional().describe('Anzahl Treffer (1–50, Standard 20)'),
  skip: z.number().int().min(0).optional().describe('Offset zum Weiterblättern'),
  orderby: z.string().optional().describe('OData-Sortierung, z. B. "bezeichnung asc" oder "nummer desc"'),
};
const q = (a: { top?: number; skip?: number; orderby?: string }, filter?: string): ListQuery => ({
  top: a.top ?? 20,
  skip: a.skip,
  orderby: a.orderby,
  filter,
});

const READ = { readOnlyHint: true, openWorldHint: true } as const;

/** Carrier ("Träger") of activities: exactly one of these ids. */
const traegerParams = {
  mietvertragId: z.string().optional().describe('Mietvertrag-ID (GUID) – Aktivität am Mietvertrag/Mieter'),
  einheitId: z.string().optional().describe('Einheit-ID (Verwaltungseinheit, z. B. Wohnung) aus wodis_get_objekt/wodis_get_einheit'),
  objektId: z.string().optional().describe('Objekt-ID (Gebäude/Haus) aus wodis_search_objekte'),
  wirtschaftseinheitId: z.string().optional().describe('Wirtschaftseinheit-ID (WE) aus wodis_get_objekt/wodis_search_wirtschaftseinheiten'),
};

export function registerTools(server: McpServer, tm: TokenManager, loginPage: LoginPage): void {
  const client = new WodisYuneoClient({
    baseUrl: tm.cfg.baseUrl,
    locale: tm.cfg.locale,
    tokenProvider: (force) => tm.getAccessToken(force),
  });

  // ---- Auth -------------------------------------------------------------------

  server.registerTool(
    'wodis_auth_status',
    {
      title: 'Wodis: Anmeldestatus',
      description: 'Zeigt, ob eine Wodis-Sitzung besteht, für welchen Benutzer und welche Datenbank, und wie lange Token und SSO-Sitzung gültig sind.',
      inputSchema: {},
      annotations: { readOnlyHint: true },
    },
    async () => run(() => tm.currentStatus()),
  );

  server.registerTool(
    'wodis_login',
    {
      title: 'Wodis: Login starten',
      description:
        'Startet den Wodis-Login (Aareon Keycloak). Ohne Parameter: Ist eine Geheimnis-Quelle konfiguriert (z. B. WODIS_BITWARDEN_ITEM), läuft der ' +
        'komplette Login inkl. TOTP-Code automatisch, nichts beim Benutzer erfragen. Sonst werden WODIS_USERNAME/WODIS_PASSWORD genutzt (dann geht kein ' +
        'Passwort durch den Chat). Antwort "otp_required": danach wodis_login_otp mit dem 6-stelligen Code aus der Authenticator-App aufrufen. ' +
        'Alternative ohne Passwort im Chat: wodis_login_page.',
      inputSchema: {
        username: z.string().optional().describe('Wodis-Benutzername / E-Mail (optional, sonst WODIS_USERNAME)'),
        password: z.string().optional().describe('Passwort (optional, sonst WODIS_PASSWORD)'),
      },
    },
    async ({ username, password }) =>
      run(() => (!username && !password && tm.secrets.configured ? tm.autoLogin() : tm.login(username, password))),
  );

  server.registerTool(
    'wodis_login_otp',
    {
      title: 'Wodis: TOTP-Code senden',
      description: 'Zweiter Login-Schritt: den aktuellen 6-stelligen Code aus der Authenticator-App übermitteln. Gilt ca. 30 Sekunden.',
      inputSchema: { code: z.string().describe('6-stelliger Code aus der Authenticator-App') },
    },
    async ({ code }) => run(() => tm.submitOtp(code)),
  );

  server.registerTool(
    'wodis_login_select_database',
    {
      title: 'Wodis: Datenbank wählen',
      description: 'Nur nötig, wenn der Login "database_required" meldet: eine der angebotenen Datenbanken wählen (z. B. "..._PRD").',
      inputSchema: { database: z.string() },
    },
    async ({ database }) => run(() => tm.selectDatabase(database)),
  );

  server.registerTool(
    'wodis_login_page',
    {
      title: 'Wodis: Login-Seite öffnen',
      description:
        'Öffnet eine lokale Login-Seite (Benutzername, Passwort, TOTP) und gibt deren URL zurück. Passwort und Code gehen dabei nicht durch den Chat. ' +
        'Danach mit wodis_auth_status prüfen, ob der Login abgeschlossen ist.',
      inputSchema: {},
    },
    async () =>
      run(async () => {
        const url = await loginPage.open();
        return `Login-Seite: ${url}\nBitte dort anmelden (Passwort, dann Code aus der Authenticator-App). Danach wodis_auth_status aufrufen.`;
      }),
  );

  server.registerTool(
    'wodis_logout',
    {
      title: 'Wodis: Abmelden',
      description: 'Beendet die Wodis-Sitzung bei Keycloak und löscht die gespeicherten Tokens und Cookies.',
      inputSchema: {},
      annotations: { destructiveHint: true },
    },
    async () => run(async () => (await tm.logout(), 'Abgemeldet, Sitzung gelöscht.')),
  );

  // ---- Server / Updates -------------------------------------------------------------

  const runningVersion = `${version()} (${commit() ?? 'no git checkout'})`;

  server.registerTool(
    'wodis_server_info',
    {
      title: 'Wodis: Server-Version und Updates',
      description:
        'Zeigt die laufende Version des MCP-Servers. checkForUpdates=true holt den Stand des Git-Remotes (nur lesend) und listet neue Commits. ' +
        'Update: im Installationsordner "npm run self-update" ausführen (oder wodis_self_update, falls freigeschaltet), danach den MCP-Server neu starten. Die Login-Sitzung bleibt erhalten.',
      inputSchema: { checkForUpdates: z.boolean().optional() },
      annotations: { readOnlyHint: true },
    },
    async ({ checkForUpdates: check }) =>
      run(async () => ({
        running: runningVersion,
        installDir: repoRoot,
        selfUpdateToolEnabled: tm.cfg.allowSelfUpdate,
        ...(check ? checkForUpdates() : { installed: `${version()} (${commit() ?? '?'})` }),
      })),
  );

  server.registerTool(
    'wodis_hilfe',
    {
      title: 'Wodis: Anleitung für Agenten',
      description:
        'Anleitung zu allen Werkzeugen: Regeln, Anmeldung, Weg zum Mietvertrag, alle Aktivitätsarten mit ihren Feldern ' +
        '(Zählernummern Gas/Strom/Wasser, wichtige Informationen, Notiz, Aufgabe, Beschwerde, Kündigung, Termin) mit Beispielen, ' +
        'Archiv (Akten, Dokumente lesen/hochladen/löschen) und was (noch) nicht geht. Vor dem ersten Schreibauftrag lesen. ' +
        'Ohne Parameter die ganze Anleitung, mit abschnitt nur einen Teil, z. B. "Aktivitäten", "Rezepte", "Archiv", "Anmeldung".',
      inputSchema: { abschnitt: z.string().optional().describe('Überschrift oder Nummer, z. B. "Aktivitäten", "Rezepte", "Archiv", "5"') },
      annotations: { readOnlyHint: true },
    },
    async ({ abschnitt }) => {
      try {
        return text(skillAbschnitt(readSkill(), abschnitt));
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  if (tm.cfg.allowSelfUpdate) {
    server.registerTool(
      'wodis_self_update',
      {
        title: 'Wodis: Server aktualisieren',
        description:
          'Aktualisiert den MCP-Server aus dem Git-Remote (git pull --ff-only, npm ci, npm run build). Bricht bei lokalen Änderungen ab. ' +
          'Danach muss der MCP-Client den Server neu starten/verbinden; die Login-Sitzung bleibt erhalten. Nur nach Rückfrage beim Benutzer aufrufen.',
        inputSchema: { confirm: z.literal(true).describe('Muss true sein – Bestätigung, dass das Update gewollt ist') },
        annotations: { destructiveHint: false, idempotentHint: true, openWorldHint: true },
      },
      async () =>
        run(async () => {
          const r = selfUpdate();
          return {
            ...r,
            next: r.ok
              ? r.restartRequired
                ? 'Update installiert. Jetzt den MCP-Server neu starten/verbinden, damit die neue Version läuft.'
                : 'Bereits aktuell, kein Neustart nötig.'
              : 'Update fehlgeschlagen, alte Version läuft unverändert weiter.',
          };
        }),
    );
  }

  // ---- Bestand ------------------------------------------------------------------

  server.registerTool(
    'wodis_search_objekte',
    {
      title: 'Wodis: Objekte (Häuser) suchen',
      description:
        'Sucht Objekte/Gebäude – wie die Kategorie "Objekte" der globalen Suche. "strasse" sucht in der Adresse (Teilstring, z. B. "Muster"), ' +
        '"bezeichnung" in der Bezeichnung. Liefert id, WE-/Objektnummer, Adresse, Anzahl Einheiten, Fläche.',
      inputSchema: {
        strasse: z.string().optional().describe('Teil der Straße/Adresse'),
        bezeichnung: z.string().optional().describe('Teil der Objektbezeichnung'),
        wirtschaftseinheitNummer: z.number().int().optional(),
        ...paging,
      },
      annotations: READ,
    },
    async (a) =>
      run(async () => {
        const filter = odataAnd(
          a.bezeichnung ? odataContains('bezeichnung', a.bezeichnung) : undefined,
          a.wirtschaftseinheitNummer !== undefined ? odataEq('wirtschaftseinheitNummer', a.wirtschaftseinheitNummer) : undefined,
        );
        const query = q(a, filter);
        const r = a.strasse ? await client.searchObjekteByAdresse(a.strasse, query) : await client.listObjekte(query);
        return page(r, query);
      }),
  );

  server.registerTool(
    'wodis_get_objekt',
    {
      title: 'Wodis: Objekt-Details',
      description: 'Details zu einem Objekt (Gebäude): Adresse, Wirtschaftseinheit, Baujahr, Flächen, Merkmale und alle Einheiten (Verwaltungseinheiten).',
      inputSchema: { id: z.string().describe('Objekt-ID (GUID) aus wodis_search_objekte') },
      annotations: READ,
    },
    async ({ id }) =>
      run(async () => {
        const obj = await client.getObjekt(id);
        const have = obj.verwaltungseinheiten?.length ?? 0;
        if (have < obj.anzahlVerwaltungseinheiten) {
          const all = [];
          for (let p = 1; p <= 25; p++) {
            const r = await client.listObjektVerwaltungseinheiten(id, p);
            all.push(...r.page.items);
            if (r.page.items.length < 20) break;
          }
          obj.verwaltungseinheiten = all;
        }
        return { ...obj, merkmale: WodisYuneoClient.merkmaleAsRecord(obj.merkmalszuordnungen), merkmalszuordnungen: undefined };
      }),
  );

  server.registerTool(
    'wodis_search_wirtschaftseinheiten',
    {
      title: 'Wodis: Wirtschaftseinheiten suchen',
      description: 'Listet/sucht Wirtschaftseinheiten (WE) nach Bezeichnung. Liefert Nummer, Bezeichnung, Anzahl Objekte/Einheiten, Fläche.',
      inputSchema: { text: z.string().optional().describe('Teil der Bezeichnung'), ...paging },
      annotations: READ,
    },
    async (a) =>
      run(async () => {
        const query = q(a, a.text ? odataContains('bezeichnung', a.text) : undefined);
        return page(await client.listWirtschaftseinheiten(query), query);
      }),
  );

  server.registerTool(
    'wodis_get_wirtschaftseinheit',
    {
      title: 'Wodis: Wirtschaftseinheit-Details',
      description: 'Details zu einer Wirtschaftseinheit inkl. ihrer Objekte (Gebäude mit Adresse).',
      inputSchema: { id: z.string().describe('WE-ID (GUID)') },
      annotations: READ,
    },
    async ({ id }) => run(() => client.getWirtschaftseinheit(id)),
  );

  server.registerTool(
    'wodis_search_einheiten',
    {
      title: 'Wodis: Einheiten suchen',
      description: 'Listet Einheiten (Verwaltungseinheiten: Wohnungen, Gewerbe, Stellplätze) gefiltert nach WE-/Objektnummer oder Bezeichnung, inkl. Nutzungsart.',
      inputSchema: {
        wirtschaftseinheitNummer: z.number().int().optional(),
        objektNummer: z.number().int().optional(),
        bezeichnung: z.string().optional(),
        ...paging,
      },
      annotations: READ,
    },
    async (a) =>
      run(async () => {
        const query = q(
          a,
          odataAnd(
            a.wirtschaftseinheitNummer !== undefined ? odataEq('wirtschaftseinheitNummer', a.wirtschaftseinheitNummer) : undefined,
            a.objektNummer !== undefined ? odataEq('objektNummer', a.objektNummer) : undefined,
            a.bezeichnung ? odataContains('bezeichnung', a.bezeichnung) : undefined,
          ),
        );
        return page(await client.listVerwaltungseinheiten(query), query);
      }),
  );

  server.registerTool(
    'wodis_get_einheit',
    {
      title: 'Wodis: Einheit-Details',
      description: 'Details zu einer Einheit: Fläche, Etage/Lage, Adresse, aktueller Mietvertrag, Ist-/Planmiete, Leerstand, Merkmale. Enthält "vermietungsstatus".',
      inputSchema: { id: z.string().describe('Einheit-ID (GUID) aus wodis_get_objekt oder wodis_search_einheiten') },
      annotations: READ,
    },
    async ({ id }) =>
      run(async () => {
        const ve = await client.getVerwaltungseinheit(id);
        return {
          vermietungsstatus: WodisYuneoClient.vermietungsstatus(ve),
          merkmale: WodisYuneoClient.merkmaleAsRecord(ve.merkmalszuordnungen),
          ...ve,
          merkmalszuordnungen: undefined,
        };
      }),
  );

  // ---- Vermietung -----------------------------------------------------------------

  server.registerTool(
    'wodis_list_einheit_mietvertraege',
    {
      title: 'Wodis: Mietverträge einer Einheit',
      description: 'Alle Mietverträge einer Einheit (aktuell und historisch, inkl. LEERSTAND-Verträge), neueste zuerst.',
      inputSchema: { einheitId: z.string().describe('Einheit-ID (GUID)'), top: paging.top },
      annotations: READ,
    },
    async ({ einheitId, top }) =>
      run(async () => {
        const ve = await client.getVerwaltungseinheit(einheitId);
        const query: ListQuery = { top: top ?? 20 };
        return page(await client.listMietvertraegeForVerwaltungseinheit(ve, query), query);
      }),
  );

  server.registerTool(
    'wodis_get_mietvertrag',
    {
      title: 'Wodis: Mietvertrag-Details',
      description:
        'Mietvertrag mit Mietstruktur (Kaltmiete, Vorauszahlungen, gültig ab/bis), Kündigung, Kontakten/Rollen, Kaution, Zahlungsart. ' +
        'kompakt=true liefert die Kurzansicht inkl. Saldo und Vermietungsstatus.',
      inputSchema: { id: z.string().describe('Mietvertrag-ID (GUID)'), kompakt: z.boolean().optional() },
      annotations: READ,
    },
    async ({ id, kompakt }) => run(() => (kompakt ? client.getMietvertragKompakt(id) : client.getMietvertrag(id))),
  );

  server.registerTool(
    'wodis_get_mietkonto',
    {
      title: 'Wodis: Mietkonto / Kontobewegungen',
      description:
        'Kontobewegungen des Mietkontos zu einem Mietvertrag (Sollstellungen, Zahlungseingänge, Storni, Gutschriften) mit laufendem Saldo, ' +
        'neueste zuerst. Liefert außerdem Summen (Soll, Haben, Saldo) für den Zeitraum. Saldo = Soll − Haben: POSITIV = Rückstand/Forderung ' +
        'gegenüber dem Mieter, NEGATIV = Guthaben des Mieters. Ohne "von" (ab Vertragsbeginn) entspricht saldoZeitraum dem aktuellen Kontostand. ' +
        '"saldo" je Buchung ist der laufende Saldo nach der Buchung innerhalb des Zeitraums. Max. 50 Buchungen pro Seite, weiter mit "seite".',
      inputSchema: {
        mietvertragId: z.string().describe('Mietvertrag-ID (GUID), z. B. aus wodis_list_einheit_mietvertraege oder aktuellerMietvertrag.id'),
        von: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Buchungsdatum ab (YYYY-MM-DD), Standard: alles'),
        bis: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('Buchungsdatum bis (YYYY-MM-DD), Standard: heute'),
        top: z.number().int().min(1).max(50).optional().describe('Buchungen pro Seite (1–50, Standard 25)'),
        seite: z.number().int().min(1).optional().describe('Seite (1 = neueste Buchungen)'),
        aelteste_zuerst: z.boolean().optional().describe('true = chronologisch aufsteigend'),
      },
      annotations: READ,
    },
    async (a) =>
      run(async () => {
        const mv = (await client.getMietvertragKompakt(a.mietvertragId)) as unknown as {
          mandantId: string;
          nummer?: number;
          bezeichnung?: string;
          saldo?: number;
        };
        const mandant = await client.getMandantById(mv.mandantId);
        if (!mandant) throw new Error(`Mandant ${mv.mandantId} des Mietvertrags nicht gefunden.`);
        const top = a.top ?? 25;
        const seite = a.seite ?? 1;
        const r = await client.getMietkontoBewegungen(a.mietvertragId, mandant.nummer, {
          von: a.von,
          bis: a.bis,
          top,
          seite,
          orderby: a.aelteste_zuerst ? 'buchungsdatum asc' : 'buchungsdatum desc',
        });
        // with $skip the API returns no totalItemsCount; details.anzahlBewegungen is always the period count
        const total = r.details.anzahlBewegungen ?? r.page.totalItemsCount ?? 0;
        const saldoText = (v: number | undefined) =>
          v === undefined ? undefined : v > 0 ? `Rückstand ${v.toFixed(2)} €` : v < 0 ? `Guthaben ${(-v).toFixed(2)} €` : 'ausgeglichen';
        return {
          mietvertrag: {
            nummer: mv.nummer,
            bezeichnung: mv.bezeichnung,
            saldoLautVertrag: mv.saldo,
            kontostand: saldoText(mv.saldo),
          },
          zeitraum: { von: a.von ?? 'Beginn', bis: a.bis ?? new Date().toISOString().slice(0, 10) },
          summen: {
            anzahlBewegungen: r.details.anzahlBewegungen,
            summeSoll: r.details.summeSoll,
            summeHaben: r.details.summeHaben,
            saldoZeitraum: r.details.summeSaldo,
            saldoZeitraumText: saldoText(r.details.summeSaldo),
          },
          vorzeichen: 'Saldo = Soll − Haben; positiv = Rückstand des Mieters, negativ = Guthaben des Mieters',
          seite,
          proSeite: top,
          hatWeitere: seite * top < total,
          bewegungen: r.page.items.map((b) => ({
            datum: b.buchungsdatum?.slice(0, 10),
            beleg: b.belegnummer,
            text: b.buchungstext,
            detail: b.teilbuchungstext,
            gegenkonto: b.gegenkonto,
            soll: b.betragSoll || undefined,
            haben: b.betragHaben || undefined,
            // the API computes the running balance only correctly for descending order
            saldo: a.aelteste_zuerst ? undefined : b.saldobetrag,
            status: b.buchungsstatus !== 'Endgueltig' ? b.buchungsstatus : undefined,
            buchungsart: b.buchungsart,
          })),
        };
      }),
  );

  server.registerTool(
    'wodis_search_mietvertraege',
    {
      title: 'Wodis: Mietverträge suchen',
      description: 'Sucht Mietverträge nach Bezeichnung (meist Mietername), Status ("Aktiv", "NichtMehrAktiv") oder WE-/Objektnummer.',
      inputSchema: {
        text: z.string().optional().describe('Teil der Bezeichnung, z. B. Nachname'),
        status: z.string().optional().describe('z. B. "Aktiv"'),
        wirtschaftseinheitNummer: z.number().int().optional(),
        objektNummer: z.number().int().optional(),
        ...paging,
      },
      annotations: READ,
    },
    async (a) =>
      run(async () => {
        const query = q(
          a,
          odataAnd(
            a.text ? odataContains('bezeichnung', a.text) : undefined,
            a.status ? odataEq('status', a.status) : undefined,
            a.wirtschaftseinheitNummer !== undefined ? odataEq('wirtschaftseinheitNummer', a.wirtschaftseinheitNummer) : undefined,
            a.objektNummer !== undefined ? odataEq('objektNummer', a.objektNummer) : undefined,
          ),
        );
        query.orderby ??= 'beginn desc';
        return page(await client.listMietvertraege(query), query);
      }),
  );

  // ---- Kontakte ---------------------------------------------------------------------

  server.registerTool(
    'wodis_search_kontakte',
    {
      title: 'Wodis: Kontakte suchen',
      description: 'Sucht Kontakte (Mieter, Firmen) nach Name/Bezeichnung.',
      inputSchema: { text: z.string().describe('Teil des Namens'), ...paging },
      annotations: READ,
    },
    async (a) =>
      run(async () => {
        const query = q(a, odataContains('bezeichnung', a.text));
        return page(await client.listKontakte(query), query);
      }),
  );

  server.registerTool(
    'wodis_get_kontakt',
    {
      title: 'Wodis: Kontakt-Details',
      description: 'Kontakt/Mieter mit Adressen, Telefonnummern, E-Mails und Geschäftsbeziehungen.',
      inputSchema: {
        id: z.string().describe('Kontakt-ID (GUID), z. B. hauptmieter.id aus einem Mietvertrag'),
        kontakttyp: z.enum(['NaturlichePerson', 'JuristischePerson']).optional(),
      },
      annotations: READ,
    },
    async ({ id, kontakttyp }) => run(() => client.getKontakt(id, kontakttyp)),
  );

  server.registerTool(
    'wodis_list_mandanten',
    {
      title: 'Wodis: Mandanten',
      description: 'Alle Mandanten, auf die der Benutzer Zugriff hat (ID ↔ Nummer).',
      inputSchema: {},
      annotations: READ,
    },
    async () => run(() => client.getMandanten()),
  );

  // ---- Kontakt anlegen (write, guarded) ------------------------------------------------

  server.registerTool(
    'wodis_check_kontakt_dubletten',
    {
      title: 'Wodis: Dubletten-Prüfung Kontakt',
      description: 'Prüft wie die Oberfläche vor dem Anlegen, ob es schon Kontakte mit diesem Namen (und Vornamen) gibt. Nur lesend.',
      inputSchema: { name: z.string().min(1).describe('Nachname'), vorname: z.string().optional() },
      annotations: READ,
    },
    async ({ name, vorname }) =>
      run(async () => {
        const r = await client.checkKontaktDubletten(name, vorname);
        return { anzahl: r.page.items.length, treffer: r.page.items };
      }),
  );

  if (tm.cfg.allowWrite) {
    server.registerTool(
      'wodis_create_kontakt',
      {
        title: 'Wodis: Kontakt anlegen (schreibend)',
        description:
          'Legt einen neuen Kontakt (natürliche Person) an – SCHREIBT in die Datenbank. Nur nach ausdrücklicher Bitte des Benutzers verwenden ' +
          'und vorher Anrede/Vorname/Name mit ihm bestätigen. Führt wie die Oberfläche zuerst die Dubletten-Prüfung aus: gibt es Treffer, wird ' +
          'NICHT angelegt (außer trotzDublette=true nach Rückfrage). Nur in den per WODIS_WRITE_DATABASES freigegebenen Datenbanken.',
        inputSchema: {
          anrede: z.enum(ANREDEN).describe('z. B. "Herr" oder "Frau"'),
          name: z.string().min(1).describe('Nachname (Pflicht)'),
          vorname: z.string().optional(),
          titel: z.string().optional().describe('z. B. "Dr."'),
          confirm: z.literal(true).describe('Muss true sein – der Benutzer hat das Anlegen ausdrücklich bestätigt'),
          trotzDublette: z.boolean().optional().describe('true = auch anlegen, wenn die Dubletten-Prüfung Treffer hat (nur nach Rückfrage)'),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      },
      async (a) =>
        run(async () => {
          // 1) guard: only in explicitly allowed databases
          const blocked = await writeBlocked();
          if (blocked) return blocked;
          const st = await tm.currentStatus();
          // 2) duplicate check like the UI
          const dup = await client.checkKontaktDubletten(a.name, a.vorname);
          if (dup.page.items.length > 0 && !a.trotzDublette) {
            return {
              angelegt: false,
              grund: 'Dubletten-Prüfung hat Treffer – nichts angelegt. Mit trotzDublette=true erneut aufrufen, wenn der Benutzer es trotzdem will.',
              dubletten: dup.page.items,
            };
          }
          // 3) create in the root Mandant (UI default "0 - mandantenunabhängig")
          const root = (await client.getMandanten()).find((m) => m.istRootMandant || m.nummer === 0);
          if (!root) throw new Error('Root-Mandant (0) nicht gefunden.');
          const { id } = await client.createKontaktNatuerlich({
            anrede: a.anrede,
            name: a.name,
            vorname: a.vorname,
            titel: a.titel,
            mandantId: root.id,
          });
          // 4) read back
          const k = await client.getKontaktNatuerlich(id);
          return {
            angelegt: true,
            datenbank: st.database,
            id,
            nummer: k.nummer,
            bezeichnung: k.bezeichnung ?? `${k.name}${k.vorname ? `, ${k.vorname}` : ''}`,
            anrede: k.anrede,
            anredetext: k.anredetext,
            dublettenIgnoriert: dup.page.items.length > 0 ? dup.page.items.length : undefined,
          };
        }),
    );
  }

  // ---- Aktivitäten & Archiv (read) ------------------------------------------------------

  server.registerTool(
    'wodis_list_aktivitaetstypen',
    {
      title: 'Wodis: Aktivitätsarten (Mietvertrag, Einheit, Objekt, WE)',
      description:
        'Alle Aktivitätsarten, die an einem Mietvertrag, einer Einheit, einem Objekt (Haus) oder einer Wirtschaftseinheit angelegt werden können ' +
        '(z. B. Notiz, Zählernummern Mieter bzw. Hauptzähler/Allgemeinstrom am Haus, Aufgabe, Beschwerde, Kündigung, Termin) mit Systemtyp, ' +
        'Pflicht-Merkmalen, erlaubten Werten, Vorbelegung, Zusatzfeldern und ob sie unter "Wichtige Informationen" erscheinen. ' +
        'Die Arten unterscheiden sich je Ebene. Genau eine ID angeben. Nur lesend.',
      inputSchema: traegerParams,
      annotations: READ,
    },
    async (a) =>
      run(async () => {
        const t = resolveTraeger(a);
        const types = await listAktivitaetstypen(client, t);
        return Promise.all(types.map(async (x) => describeTemplate(x, await getAktivitaetTemplate(client, x, t))));
      }),
  );

  server.registerTool(
    'wodis_list_aktivitaeten',
    {
      title: 'Wodis: Aktivitäten / wichtige Informationen lesen',
      description:
        'Vorhandene Aktivitäten an einem Mietvertrag, einer Einheit, einem Objekt (Haus) oder einer Wirtschaftseinheit, wie die Reiter ' +
        '"Wichtige Informationen" und "Aktuell" der Oberfläche. Mit details=true (Standard) samt Text, Beschreibung und Merkmalen, ' +
        'z. B. um hinterlegte Zählernummern zu finden. Genau eine ID angeben. Nur lesend.',
      inputSchema: {
        ...traegerParams,
        bereich: z.enum(['wichtig', 'aktuell', 'alle']).optional().describe('"wichtig" = Wichtige Informationen, "aktuell" = Aktuell, Standard "alle"'),
        details: z.boolean().optional().describe('Text, Beschreibung und Merkmale je Eintrag laden (Standard true)'),
        max: z.number().int().min(1).max(100).optional().describe('Höchstens so viele Einträge je Bereich (Standard 30)'),
      },
      annotations: READ,
    },
    async (a) =>
      run(async () => {
        const t = resolveTraeger(a);
        const bereiche: Prioritaet[] = a.bereich === 'wichtig' ? ['Wichtig'] : a.bereich === 'aktuell' ? ['Aktuell'] : ['Wichtig', 'Aktuell'];
        const out: Record<string, unknown> = { traeger: TRAEGER_LABEL[t.art] };
        for (const b of bereiche) {
          const items = await listAktivitaeten(client, t, b, a.max ?? 30);
          out[b === 'Wichtig' ? 'wichtigeInformationen' : 'aktuell'] =
            a.details === false
              ? items.map((i) => ({ id: i.id, nummer: i.nummer, bezeichnung: i.bezeichnung, art: i.typ, systemtyp: i.kommunikationselementTyp, datum: i.datum }))
              : await Promise.all(
                  items.map(async (i) => {
                    try {
                      const g = await getAktivitaet(client, i.id);
                      return aktivitaetDetails(g.systemtyp, g.data);
                    } catch {
                      return { id: i.id, nummer: i.nummer, bezeichnung: i.bezeichnung, art: i.typ, systemtyp: i.kommunikationselementTyp, datum: i.datum };
                    }
                  }),
                );
        }
        return out;
      }),
  );

  server.registerTool(
    'wodis_list_archive',
    {
      title: 'Wodis: Akten und Archive für Uploads',
      description: 'Akten (z. B. Mieterakte, Technikakte) und ihre Archive (z. B. MI-Schriftverkehr, MI-Mietvertrag) für Uploads an Mietverträgen. Nur lesend.',
      inputSchema: {},
      annotations: READ,
    },
    async () => run(() => listAktenMitArchiven(client)),
  );

  server.registerTool(
    'wodis_list_dokumente',
    {
      title: 'Wodis: Dokumente eines Mietvertrags',
      description: 'Archivdokumente eines Mietvertrags je Akte (Nummer, Bezeichnung, Archiv, Erfassungsdatum, ID). Optional nur eine Akte, z. B. "Mieterakte". Nur lesend.',
      inputSchema: { mietvertragId: z.string(), akte: z.string().optional() },
      annotations: READ,
    },
    async ({ mietvertragId, akte }) =>
      run(async () =>
        (await listDokumente(client, mietvertragId, akte)).map((g) => ({
          akte: g.akte,
          anzahl: g.anzahl,
          dokumente: g.dokumente.map((d) => ({
            id: d.id,
            nummer: d.nummer,
            bezeichnung: d.bezeichnung,
            archiv: d.archiv?.bezeichnung,
            erfasst: d.erfassungsdatum,
            status: d.archivierungStatus,
          })),
        })),
      ),
  );

  server.registerTool(
    'wodis_get_dokument_inhalt',
    {
      title: 'Wodis: Archivdokument abrufen (Datei, Text, Bilder)',
      description:
        'Lädt ein Archivdokument (ID aus wodis_list_dokumente) und gibt den Inhalt zurück. ' +
        'inhalt="auto": Text bei PDFs/Textdateien, Seitenbilder bei Scans, Bildern und Office-Dateien; "text": nur Text; ' +
        '"bilder": Seitenbilder (Bilddateien im Original); "datei": nur speichern. ' +
        'speichern=true (Standard) legt die Originaldatei lokal ab und nennt den Pfad. Nur lesend. Enthält oft personenbezogene Daten: nur abrufen, was der Benutzer braucht.',
      inputSchema: {
        dokumentId: z.string(),
        inhalt: z.enum(['auto', 'text', 'bilder', 'datei']).optional().describe('Standard "auto"'),
        speichern: z.boolean().optional().describe('Originaldatei lokal speichern (Standard true)'),
        vonSeite: z.number().int().min(1).optional().describe('Erste Seite für Text/Bilder (Standard 1)'),
        maxSeiten: z.number().int().min(1).max(10).optional().describe('Höchstens so viele Seitenbilder (Standard 3, max. 10)'),
        maxZeichen: z.number().int().min(500).max(200_000).optional().describe('Text kürzen nach (Standard 20000)'),
      },
      annotations: READ,
    },
    async ({ dokumentId, inhalt, speichern, vonSeite, maxSeiten, maxZeichen }) => {
      try {
        const r = await getDokumentInhalt(client, dokumentId, {
          modus: inhalt ?? 'auto',
          speichern: speichern ?? true,
          downloadDir: tm.cfg.downloadDir,
          vonSeite: vonSeite ?? 1,
          maxSeiten: maxSeiten ?? 3,
          maxZeichen: maxZeichen ?? 20_000,
        });
        const content: ToolContent[] = [{ type: 'text', text: JSON.stringify(clean(r.info), null, 1) }];
        if (r.text !== undefined) content.push({ type: 'text', text: r.text || '(kein Text)' });
        for (const b of r.bilder) content.push({ type: 'image', data: b.data, mimeType: b.mimeType });
        return { content };
      } catch (e) {
        return errorResult(e);
      }
    },
  );

  // ---- Wiederkehrende Zahlungen (read) ---------------------------------------------------------

  server.registerTool(
    'wodis_search_wiederkehrende_zahlungen',
    {
      title: 'Wodis: Wiederkehrende Zahlungen suchen',
      description:
        'Sucht wiederkehrende Zahlungen (Verträge > Wiederkehrende Zahlungen, z. B. Grundsteuer, Strom, Versicherung je Wirtschaftseinheit). ' +
        'text sucht in der Bezeichnung (z. B. "Grundsteuer", "Stadtwerke"). wirtschaftseinheitNummer findet Zahlungen, deren Bezeichnung die WE-Nummer ' +
        'als ganze Zahl nennt (die WE steht nur im Text, auch bei Sammelzahlungen). status z. B. "Aktiv". Liefert ID, Nummer, Bezeichnung, Status, Mandant, ' +
        'Sachkonto, Personenkonto. Nur lesend.',
      inputSchema: {
        text: z.string().min(2).optional().describe('Teil der Bezeichnung'),
        wirtschaftseinheitNummer: z.number().int().optional().describe('WE-Nummer, z. B. 10120'),
        status: z.string().optional().describe('z. B. "Aktiv", "DeaktivNeuanlage", "DeaktivSchlussrechnung"'),
        top: z.number().int().min(1).max(50).optional().describe('Anzahl Treffer (1–50, Standard 20)'),
        skip: z.number().int().min(0).optional().describe('Offset zum Weiterblättern'),
      },
      annotations: READ,
    },
    async (a) =>
      run(() =>
        searchWiederkehrendeZahlungen(client, {
          text: a.text,
          wirtschaftseinheitNummer: a.wirtschaftseinheitNummer,
          status: a.status,
          top: a.top ?? 20,
          skip: a.skip ?? 0,
        }),
      ),
  );

  server.registerTool(
    'wodis_get_wiederkehrende_zahlung',
    {
      title: 'Wodis: Wiederkehrende Zahlung (Details)',
      description:
        'Details einer wiederkehrenden Zahlung (ID aus wodis_search_wiederkehrende_zahlungen): Kundennummer, Sachkonto, Kreditor, Umsatzsteuer, ' +
        'Buchungstext, SEPA-Mandat (Gläubiger-ID, Mandatsreferenz, Unterschrift), Kontierung (WE/Objekt), letzte Zahlung (Betrag, Datum) und ' +
        'Bankzuordnung (virtuelle IBAN, IBAN). Nur lesend.',
      inputSchema: { id: z.string().describe('ID (GUID) der wiederkehrenden Zahlung') },
      annotations: READ,
    },
    async ({ id }) => run(() => getWiederkehrendeZahlung(client, id)),
  );

  server.registerTool(
    'wodis_get_schriftverkehr',
    {
      title: 'Wodis: Ergebnis eines Schriftverkehr-Laufs',
      description:
        'Status und Dateien eines Schriftverkehr-Laufs (Prozess-ID aus wodis_create_zahlung_schriftverkehr): Schritte (Erstellung, PDF, Archivierung), ' +
        'erzeugte Dateien; speichert die PDF lokal und nennt den Pfad. Nur lesend.',
      inputSchema: {
        prozessId: z.string(),
        speichern: z.boolean().optional().describe('Dateien lokal speichern (Standard true)'),
        formate: z.array(z.enum(['pdf', 'docx'])).optional().describe('Welche Formate speichern (Standard ["pdf"])'),
        warteSekunden: z.number().int().min(0).max(120).optional().describe('Auf das Ende des Laufs warten (Standard 0)'),
      },
      annotations: READ,
    },
    async (a) =>
      run(() =>
        getSchriftverkehrErgebnis(client, a.prozessId, {
          warteMs: (a.warteSekunden ?? 0) * 1000,
          speichern: a.speichern ?? true,
          formate: a.formate ?? ['pdf'],
          downloadDir: tm.cfg.downloadDir,
        }),
      ),
  );

  // ---- Aktivitäten & Archiv (write, guarded) ------------------------------------------------

  if (tm.cfg.allowWrite) {
    server.registerTool(
      'wodis_create_aktivitaet',
      {
        title: 'Wodis: Aktivität anlegen (schreibend)',
        description:
          'Legt eine Aktivität an einem Mietvertrag, einer Einheit, einem Objekt (Haus) oder einer Wirtschaftseinheit an (genau eine ID) – ' +
          'SCHREIBT in die Datenbank. Nur auf ausdrückliche Bitte und nach Bestätigung der Angaben. Art und Merkmale vorher mit ' +
          'wodis_list_aktivitaetstypen für dieselbe Ebene prüfen (Anleitung: wodis_hilfe). Beispiele: Zählernummer Mieter → Art "GaszählerNummer", ' +
          'text = Zählernummer; Hauptzähler/Allgemeinstrom am Haus → objektId, Art "Zählernummern Hauptzähler Wasser/Strom/Gas WIE"; ' +
          'Aufgabe → beginn/faellig (YYYY-MM-DD); Termin → start/ende (YYYY-MM-DDTHH:mm), ort. Verweise, Bearbeiter und vorbelegte Merkmale ' +
          'kommen aus der Vorlage der Art, wie in der Oberfläche.',
        inputSchema: {
          ...traegerParams,
          aktivitaetstyp: z.string().describe('Name (z. B. "StromzählerNummer", "Aufgabe", "Termin") oder ID der Aktivitätsart'),
          bezeichnung: z.string().min(1).optional().describe('Titel der Aktivität (Standard: vorbelegter Titel der Art, falls vorhanden)'),
          text: z.string().min(1).describe('Notiztext (z. B. die Zählernummer)'),
          beschreibung: z.string().optional().describe('Nur bei Arten mit beschreibungMoeglich=true'),
          merkmale: z.record(z.string(), z.string()).optional().describe('Merkmal-Name → Wert, z. B. {"Aufgabenstatus": "In Bearbeitung"}'),
          beginn: z.string().optional().describe('Aufgabe: Beginn YYYY-MM-DD (Standard laut Vorlage: heute)'),
          faellig: z.string().optional().describe('Aufgabe: fällig YYYY-MM-DD (Standard laut Vorlage: +7 Tage)'),
          start: z.string().optional().describe('Termin: Start YYYY-MM-DDTHH:mm (Ortszeit)'),
          ende: z.string().optional().describe('Termin: Ende YYYY-MM-DDTHH:mm'),
          ort: z.string().optional().describe('Termin: Ort'),
          alsWichtigAnzeigen: z
            .boolean()
            .optional()
            .describe('Nur Notiz-Arten: true = unter "Wichtige Informationen" anzeigen. Standard laut Vorlage (Notiz: nein, Zählernummern: ja)'),
          confirm: z.literal(true).describe('Muss true sein – der Benutzer hat das Anlegen bestätigt'),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      },
      async (a) =>
        run(async () => {
          const blocked = await writeBlocked();
          if (blocked) return blocked;
          const { mietvertragId, einheitId, objektId, wirtschaftseinheitId, ...rest } = a;
          const r = await createAktivitaet(client, { ...rest, traeger: resolveTraeger({ mietvertragId, einheitId, objektId, wirtschaftseinheitId }) });
          return { angelegt: true, ...r, hinweis: 'Löschen bei Bedarf mit wodis_delete_aktivitaet(id).' };
        }),
    );

    server.registerTool(
      'wodis_delete_aktivitaet',
      {
        title: 'Wodis: Aktivität löschen (schreibend)',
        description:
          'Löscht EINE Aktivität (Notiz/Aufgabe/Termin) per ID – nur auf ausdrückliche Bitte des Benutzers, z. B. für eine versehentlich oder zum ' +
          'Test angelegte Aktivität. Zeigt ohne confirm nur an, was gelöscht würde.',
        inputSchema: {
          aktivitaetId: z.string().describe('ID der Aktivität (z. B. Rückgabe von wodis_create_aktivitaet)'),
          confirm: z.boolean().optional().describe('true = wirklich löschen; ohne: nur Vorschau'),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      },
      async ({ aktivitaetId, confirm }) =>
        run(async () => {
          const blocked = await writeBlocked();
          if (blocked) return blocked;
          const akt = await getAktivitaet(client, aktivitaetId);
          const info = {
            id: aktivitaetId,
            systemtyp: akt.systemtyp,
            bezeichnung: akt.data.bezeichnung,
            art: (akt.data.aktivitaetstyp as { bezeichnung?: string } | undefined)?.bezeichnung,
            erfasst: akt.data.erfasst,
          };
          if (!confirm) return { geloescht: false, vorschau: info, hinweis: 'Zum Löschen mit confirm=true erneut aufrufen (nach Rückfrage beim Benutzer).' };
          await deleteAktivitaet(client, aktivitaetId);
          return { geloescht: true, ...info };
        }),
    );

    server.registerTool(
      'wodis_archiv_upload',
      {
        title: 'Wodis: Datei in Akte hochladen (schreibend)',
        description:
          'Lädt eine Datei in die Akte eines Mietvertrags hoch (z. B. Mieterakte → MI-Schriftverkehr) – SCHREIBT ins Archiv. Archivierte Dokumente ' +
          'sind ggf. revisionssicher und nicht löschbar: nur auf ausdrückliche Bitte und nach Bestätigung von Datei, Akte, Archiv und Bezeichnung. ' +
          'Akten/Archive siehe wodis_list_archive. Die Indexwerte (Vertrag, Objekt, Mieter …) kommen aus der Vorlage, wie in der Oberfläche. ' +
          'Datei entweder als lokaler Pfad (Rechner des MCP-Servers) oder als base64 mit Dateiname; max. 25 MB.',
        inputSchema: {
          mietvertragId: z.string(),
          akte: z.string().describe('z. B. "Mieterakte"'),
          archiv: z.string().describe('z. B. "MI-Schriftverkehr", "MI-Mietvertrag"'),
          bezeichnung: z.string().min(1).describe('Dokumentbezeichnung, z. B. "Wohnungsübergabeprotokoll"'),
          belegdatum: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('YYYY-MM-DD, Standard heute'),
          dateipfad: z.string().optional().describe('Lokaler Dateipfad'),
          dateiname: z.string().optional().describe('Dateiname bei base64-Upload, z. B. "protokoll.pdf"'),
          dateiBase64: z.string().optional().describe('Dateiinhalt base64-kodiert (statt dateipfad)'),
          confirm: z.literal(true).describe('Muss true sein – der Benutzer hat den Upload bestätigt'),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      },
      async (a) =>
        run(async () => {
          const blocked = await writeBlocked();
          if (blocked) return blocked;
          if (!a.dateipfad === !a.dateiBase64) throw new Error('Genau eines angeben: dateipfad ODER dateiBase64 (+ dateiname).');
          if (a.dateiBase64 && !a.dateiname) throw new Error('Bei dateiBase64 ist dateiname Pflicht.');
          const r = await archivUpload(client, {
            mietvertragId: a.mietvertragId,
            akte: a.akte,
            archiv: a.archiv,
            bezeichnung: a.bezeichnung,
            belegdatum: a.belegdatum,
            datei: a.dateipfad ? { pfad: a.dateipfad } : { name: a.dateiname!, base64: a.dateiBase64! },
          });
          return { hochgeladen: true, ...r };
        }),
    );
  }

  if (tm.cfg.allowWrite) {
    server.registerTool(
      'wodis_delete_dokument',
      {
        title: 'Wodis: Archivdokument löschen (schreibend)',
        description:
          'Löscht EIN Archivdokument per ID – endgültig, nur auf ausdrückliche Bitte des Benutzers (z. B. Testdokument oder versehentlicher Upload). ' +
          'Ohne confirm nur Vorschau (Nummer, Bezeichnung, Archiv, Aufbewahrung, Löschrecht). IDs liefert wodis_list_dokumente bzw. wodis_archiv_upload.',
        inputSchema: {
          dokumentId: z.string(),
          confirm: z.boolean().optional().describe('true = wirklich löschen; ohne: nur Vorschau'),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      },
      async ({ dokumentId, confirm }) =>
        run(async () => {
          const blocked = await writeBlocked();
          if (blocked) return blocked;
          const d = await getDokument(client, dokumentId);
          const info = {
            id: dokumentId,
            nummer: d.nummer,
            bezeichnung: d.bezeichnung,
            archiv: d.archiv?.bezeichnung,
            akten: d.suchkategorien?.map((s) => s.bezeichnung),
            belegdatum: d.belegdatum,
            aufbewahrungBis: d.aufbewahrungBis,
            loeschrecht: darfLoeschen(d),
          };
          if (!info.loeschrecht) return { geloescht: false, vorschau: info, grund: 'Kein Recht Archivierung.Dokument.Loeschen für dieses Dokument.' };
          if (!confirm) return { geloescht: false, vorschau: info, hinweis: 'Zum Löschen mit confirm=true erneut aufrufen (nach Rückfrage beim Benutzer). Löschen ist endgültig.' };
          await deleteDokument(client, dokumentId);
          return { geloescht: true, ...info };
        }),
    );
  }

  if (tm.cfg.allowWrite) {
    server.registerTool(
      'wodis_create_zahlung_schriftverkehr',
      {
        title: 'Wodis: SEPA-Mandat/Schriftverkehr zu wiederkehrender Zahlung erstellen (schreibend)',
        description:
          'Erstellt den Schriftverkehr zu EINER wiederkehrenden Zahlung, z. B. das SEPA-Lastschriftmandat (Einzugsermächtigung) für Grundsteuer oder ' +
          'Versorger – wie „Schriftverkehr erstellen“ in der Oberfläche. STARTET einen Lauf, der ein Dokument erzeugt und laut Vorlage archiviert. ' +
          'Ohne confirm nur Vorschau (Zahlung, gewählte Vorlage, Archiv). Die Vorlage wird passend zum Mandanten der Zahlung gewählt (Name beginnt mit ' +
          'der Mandantennummer); sonst vorlage (Nummer oder Name) angeben. Mit confirm=true wird erstellt, auf das Ergebnis gewartet und die PDF lokal ' +
          'gespeichert. Nie zweimal starten: bei „nicht fertig“ mit wodis_get_schriftverkehr nachfragen.',
        inputSchema: {
          zahlungId: z.string().describe('ID der wiederkehrenden Zahlung aus wodis_search_wiederkehrende_zahlungen'),
          vorlage: z.string().optional().describe('Vorlagennummer oder -name, falls nicht die Vorlage des Mandanten'),
          confirm: z.boolean().optional().describe('true = wirklich erstellen (nach Rückfrage beim Benutzer); ohne: nur Vorschau'),
        },
        annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: true },
      },
      async ({ zahlungId, vorlage, confirm }) =>
        run(async () => {
          const blocked = await writeBlocked();
          if (blocked) return blocked;
          const plan = await planeSchriftverkehr(client, zahlungId, vorlage);
          const vorschau = { zahlung: plan.zahlung, vorlage: plan.vorlage, archivierung: plan.archivierung };
          if (!confirm) return { erstellt: false, vorschau, hinweis: 'Zum Erstellen mit confirm=true erneut aufrufen (nach Rückfrage beim Benutzer).' };
          const prozessId = await starteSchriftverkehr(client, plan.body);
          const ergebnis = await getSchriftverkehrErgebnis(client, prozessId, {
            warteMs: 90_000,
            speichern: true,
            formate: ['pdf'],
            downloadDir: tm.cfg.downloadDir,
          });
          return { erstellt: true, ...vorschau, ...ergebnis };
        }),
    );
  }

  /** Shared write guard: writes only into databases explicitly listed in WODIS_WRITE_DATABASES. */
  async function writeBlocked(): Promise<string | undefined> {
    const st = await tm.currentStatus();
    const db = (st.database ?? '').toLowerCase();
    if (!db || !tm.cfg.writeDatabases.some((w) => w.toLowerCase() === db)) {
      return (
        `Nicht ausgeführt: Schreiben ist in der Datenbank "${st.database ?? 'unbekannt'}" nicht freigegeben ` +
        `(WODIS_WRITE_DATABASES=${tm.cfg.writeDatabases.join(',') || '(leer)'}).`
      );
    }
    return undefined;
  }
}
