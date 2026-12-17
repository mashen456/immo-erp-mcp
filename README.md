# immo-erp-mcp (inoffiziell)

> **Inoffiziell:** Dieses Projekt ist nicht vom Hersteller der Software und wird von ihm nicht unterstützt. Es nutzt
> die interne, undokumentierte API der immo-erp-Weboberfläche. Bitte nur mit eigenem Zugang und im
> Rahmen der Nutzungsbedingungen verwenden. Platzhalter wie `1234567_FIRMA_PRD` durch die eigenen Werte
> ersetzen.

MCP-Server für **immo-erp** (Alias für eine Immobilienverwaltungs-Software). Er sucht Objekte (Häuser nach Straße),
Wirtschaftseinheiten, Einheiten, Mietverträge, Mietkonten und Kontakte und liest Dokumente aus dem Archiv (Text und
Seitenbilder). **Standardmäßig liest er nur.** Schreiben ist aus und muss ausdrücklich freigeschaltet werden (siehe
[Schreiben](#schreiben-optional)). Dann kann er Kontakte anlegen, Aktivitäten an Mietverträgen, Einheiten,
Häusern (Objekten) und Wirtschaftseinheiten anlegen (Zählernummern, wichtige Informationen, Notizen, Aufgaben, Termine), Dateien in die Mieterakte hochladen und
Fehleinträge löschen. Der Login läuft über den Keycloak des Herstellers mit Passwort und TOTP-Code und hält die
Sitzung danach selbst so lange wie möglich am Leben.

Eine ausführliche **Anleitung für Agenten** mit allen Feldern und Beispielen liegt als Skill in
[skills/immo-erp/SKILL.md](skills/immo-erp/SKILL.md) und steht über das Tool `wodis_hilfe` auch jedem MCP-Client zur
Verfügung (siehe [Anleitung für Agenten](#anleitung-für-agenten-skill)).

## Installation

Voraussetzung ist Node.js 20 oder neuer.

```bash
git clone <repo-url> wodis-mcp && cd wodis-mcp
npm install          # baut automatisch nach dist/
```

### Aktualisieren

Updates kommen über Git. Die Login-Sitzung (`~/.wodis-mcp/session.json`) bleibt dabei erhalten, ein neuer
Login ist **nicht** nötig.

```bash
cd /pfad/zu/wodis-mcp
node dist/index.js version --check   # zeigt laufende Version und neue Commits
npm run self-update                  # git pull --ff-only → npm ci → npm run build
```

Danach den MCP-Server im Client **neu starten bzw. neu verbinden**, damit die neue Version läuft.

* Für Agenten: `wodis_server_info` mit `checkForUpdates: true` meldet, ob ein Update da ist. Was sich
  geändert hat, steht in [CHANGELOG.md](CHANGELOG.md).
* Agenten ohne Shell-Zugriff: Mit `WODIS_ALLOW_SELF_UPDATE=1` in der MCP-Konfiguration gibt es zusätzlich
  das Tool `wodis_self_update`. Es ist standardmäßig aus, weil es Code aus dem Repository nachlädt.
* `self-update` bricht ab, wenn im Installationsordner lokale Änderungen liegen. Es überschreibt nie
  etwas stillschweigend. Für ein privates Repository braucht der Rechner Lesezugriff auf GitHub,
  zum Beispiel über einen Deploy-Key.

### In Claude Code einbinden

```bash
claude mcp add wodis -e WODIS_DATABASE=1234567_FIRMA_PRD -- node /pfad/zu/wodis-mcp/dist/index.js
```

### Anleitung für Agenten (Skill)

[skills/immo-erp/SKILL.md](skills/immo-erp/SKILL.md) erklärt Agenten, was die Werkzeuge können und wie man sie
benutzt: Grundregeln, Anmeldung, der Weg von Adresse oder Mieter zum Mietvertrag, **alle Aktivitätsarten mit ihren
Feldern** (Zählernummern Gas/Strom/Kalt-/Warmwasser, wichtige Informationen, Notiz, Aufgabe, Beschwerde, Kündigung,
Termin), fertige Beispielaufrufe, Akten und Archive, Fehlermeldungen und was noch nicht geht. Sie wird mit
`npm run self-update` aktualisiert. Ein Test prüft, dass jedes darin genannte Tool existiert.

* **Jeder MCP-Client:** Das Tool `wodis_hilfe` liefert die Anleitung, ganz oder einen Abschnitt
  (`abschnitt: "Aktivitäten"`, `"Rezepte"`, `"Archiv"` …). Die Server-Anweisungen verweisen darauf, ein Agent
  findet sie also von selbst. Es ist nichts weiter einzurichten.
* **Claude Code:** als Skill verlinken, dann lädt Claude sie automatisch, wenn es um Mieter, Zähler oder Dokumente
  geht:
  ```bash
  ln -s /pfad/zu/wodis-mcp/skills/immo-erp ~/.claude/skills/immo-erp
  ```
* **Grok-Agent und andere:** Unterstützt der Agent Skills im gleichen Format (Ordner mit `SKILL.md`), den Ordner
  `skills/immo-erp` dort eintragen oder verlinken. Sonst genügt `wodis_hilfe`, oder man gibt `SKILL.md` als
  Wissensdatei/Systemanweisung mit.

### In andere MCP-Clients einbinden (Grok-Agent, Claude Desktop, Cursor, …)

```json
{
  "mcpServers": {
    "wodis": {
      "command": "node",
      "args": ["/pfad/zu/wodis-mcp/dist/index.js"],
      "env": {
        "WODIS_DATABASE": "1234567_FIRMA_PRD"
      }
    }
  }
}
```

## Login

Es gibt drei Wege, dazu den **vollautomatischen Login** mit Passwort-Manager
(siehe [Automatischer Login mit Passwort-Manager](#automatischer-login-mit-passwort-manager)).
Alle enden in derselben gespeicherten Sitzung.

| Weg | Ablauf | Passwort im Chat? |
|---|---|---|
| **Tools** (für Agenten) | `wodis_login`, danach `wodis_login_otp` mit dem 6-stelligen Code | Nur wenn es als Parameter übergeben wird. Mit `WODIS_USERNAME`/`WODIS_PASSWORD` in der Konfiguration geht nur der Code durch den Chat |
| **Login-Seite** | `wodis_login_page` öffnet `http://127.0.0.1:<port>/<geheim>/`. Dort Passwort, Code und ggf. Datenbank eingeben | Nein |
| **Terminal** | `node dist/index.js login` (Eingabe im Terminal) oder `node dist/index.js login-page` (Login-Seite ohne laufenden MCP-Client) | Nein |

Ablauf in Keycloak: zuerst Benutzername, dann Passwort, dann der Code aus der Authenticator-App
(TOTP), dann eine automatisch abgeschickte Seite „Auto Persist Tab ID“ (der Server schickt dort wie der Browser eine neue UUID als `tab_id`), dann die Datenbankauswahl. Die Auswahl übernimmt der Server automatisch, wenn nur eine
Datenbank angeboten wird oder `WODIS_DATABASE` gesetzt ist. Danach tauscht er den Code per PKCE gegen
die Tokens. Details zum erfassten Ablauf stehen in [scripts/wodis_client/AUTH.md](scripts/wodis_client/AUTH.md).

### So lange wie möglich angemeldet bleiben

* „Angemeldet bleiben“ wird beim Login immer gesetzt.
* Gespeichert werden Access- und Refresh-Token sowie die **Keycloak-SSO-Cookies**. Das Passwort wird
  **nie** gespeichert.
* Der Server hält die Sitzung **selbst** am Leben:
  * **Beim Start** und **bei jeder Abfrage** prüft er die Tokens. Ein abgelaufener Access-Token wird per
    Refresh-Token erneuert.
  * Ist auch der Refresh-Token abgelaufen (10 Stunden), zum Beispiel weil der Rechner über Nacht aus war,
    meldet sich der Server mit den gespeicherten SSO-Cookies **still neu an**, ohne Passwort und ohne Code.
    Das macht der Browser genauso, wenn man die Seite am nächsten Morgen öffnet (getestet, etwa 0,7 Sekunden).
  * Solange er läuft, erneuert er zusätzlich alle `WODIS_KEEPALIVE_MINUTES` (Standard 30). Das ist nur ein
    Bonus und für das Angemeldet-Bleiben nicht nötig.
* **Harte Grenze:** Die SSO-Sitzung des Herstellers endet **5 Tage** nach dem Login mit Code. Danach ist
  einmal ein neuer Login mit Passwort und Code nötig. Das lässt sich durch kein Erneuern verlängern.
  Wann es so weit ist, steht in `wodis_auth_status` als `ssoSessionValidUntil`. Mit einem
  Passwort-Manager (nächster Abschnitt) erledigt der Server auch diesen Login selbst.

### Automatischer Login mit Passwort-Manager

Liegen Benutzername, Passwort und das TOTP-Secret in einem Passwort-Manager, meldet sich der Server
**komplett selbst** an, auch nach Ablauf der 5 Tage. Dann ist weder ein Code im Chat noch eine Login-Seite
nötig, und kein Geheimnis steht in der MCP-Konfiguration.

Reihenfolge: Access-Token → Refresh-Token → stille Neuanmeldung mit SSO-Cookies → **automatischer Login**
mit Passwort und TOTP aus der Quelle. Das passiert beim Start, bei jeder Abfrage und im Keepalive.

**Bitwarden / Vaultwarden (eingebaut, über die offizielle `bw`-CLI):**

1. Einmalig auf dem Rechner: `npm i -g @bitwarden/cli`, bei Vaultwarden `bw config server https://vault.example.com`,
   dann `bw login` (oder `BW_CLIENTID`/`BW_CLIENTSECRET` für einen API-Key-Login setzen).
2. Eintrag anlegen: Benutzername, Passwort, **Authentifizierungsschlüssel (TOTP)**. Optional die
   benutzerdefinierten Felder `WODIS_SESSION_KEY` (versteckt) und `WODIS_DATABASE`.
3. Konfiguration:

```json
"env": {
  "WODIS_BITWARDEN_ITEM": "<ID oder exakter Name des Eintrags>",
  "WODIS_BITWARDEN_PASSWORD_FILE": "/pfad/zur/datei-mit-master-passwort",
  "WODIS_DATABASE": "1234567_FIRMA_PRD"
}
```

Zum Entsperren reicht eines davon: eine Datei **`bw-master`** im Ordner `WODIS_MCP_HOME` (Standard
`~/.wodis-mcp/bw-master`, Rechte `0600`, wird automatisch gefunden), `WODIS_BITWARDEN_PASSWORD_FILE`
(anderer Pfad), `BW_SESSION` oder `BW_PASSWORD`. Mit der Standarddatei braucht die MCP-Konfiguration keine
Variable mit „PASSWORD“ im Namen. Manche Clients (z. B. Hermes) fragen solche Variablen sonst bei jedem
Update erneut ab. Den Code berechnet der Server aus dem TOTP-Secret erst im Moment des Logins (RFC 6238,
auch `otpauth://`-URIs mit `algorithm`, `digits`, `period`). Bei Vaultwarden mit eigener CA zusätzlich
`NODE_EXTRA_CA_CERTS=/pfad/zur/ca.crt` setzen.

**Beliebiger Passwort-Manager (`pass`, 1Password `op`, KeePassXC, SOPS, eigenes Skript):**

`WODIS_CREDENTIALS_COMMAND` ist ein Befehl, der JSON oder `KEY=VALUE`-Zeilen ausgibt. Erkannt werden
`username`/`WODIS_USERNAME`, `password`/`WODIS_PASSWORD`, `totp`/`WODIS_TOTP_SECRET` (Seed oder
`otpauth://`), `sessionKey`/`WODIS_SESSION_KEY` und `database`/`WODIS_DATABASE`. Liefert der Manager nur
fertige Codes, gibt `WODIS_OTP_COMMAND` den aktuellen Code aus.

```bash
# Beispiele
WODIS_CREDENTIALS_COMMAND='sops -d ~/secrets/wodis.env'
# 1Password: Vorlage mit Zeilen wie  WODIS_PASSWORD={{ op://Privat/immo-erp/password }}
WODIS_CREDENTIALS_COMMAND='op inject -i ~/secrets/wodis.env.tpl'
WODIS_OTP_COMMAND='op item get immo-erp --otp'
```

**Schutz:**

* Werte werden nur bei Bedarf geholt, nicht zwischengespeichert und nie protokolliert. Die stderr-Ausgabe
  der Befehle wird verworfen. Fehlermeldungen enthalten nur den Exit-Code.
* Schlägt ein automatischer Login fehl, wartet der Server `WODIS_AUTO_LOGIN_BACKOFF_MINUTES` (Standard 15)
  bis zum nächsten automatischen Versuch, damit das Konto nicht durch Fehlversuche gesperrt wird.
  `wodis_auth_status` zeigt dann `autoLoginError` und `autoLoginPausedUntil`. `wodis_login` ohne Parameter
  startet sofort einen neuen Versuch.
* Liegt das TOTP-Secret neben dem Passwort, schützt der zweite Faktor nur noch so gut wie der
  Passwort-Manager selbst. Den Manager deshalb mit eigenem Konto bzw. Tresor nur für diesen Zweck betreiben.
* `WODIS_AUTO_LOGIN=0` nutzt die Quelle nur noch für `wodis_login` und `wodis-mcp login`, nicht automatisch.

Testen im Terminal: `node dist/index.js login` meldet sich mit konfigurierter Quelle ohne Rückfrage an
(`--manual` erzwingt die Eingabe).

### Hinweise für Agenten (Grok, Claude, …)

**Nicht nötig, bitte nicht einrichten:**

* kein Cronjob, launchd- oder systemd-Timer und keine geplante Aufgabe, die alle paar Minuten erneuert
* keine tägliche Prüfung, ob „die Erneuerung noch läuft“. Einen Neustart des Rechners übersteht die
  Sitzung, weil der Server beim nächsten Start bzw. bei der nächsten Abfrage selbst erneuert.

**So geht es richtig:**

1. Einfach die `wodis_*`-Tools benutzen. Der Server kümmert sich selbst um Tokens. Vor dem ersten Schreibauftrag
   `wodis_hilfe` lesen (Felder, Beispiele, Regeln).
2. Meldet ein Tool, dass keine Anmeldung besteht, den Benutzer um einen Login bitten: `wodis_login`
   und den 6-stelligen Code per `wodis_login_otp`, oder `wodis_login_page`. Zeigt `wodis_auth_status`
   `autoLogin: true`, genügt `wodis_login` ohne Parameter, ohne Rückfrage beim Benutzer.
3. Wer den Benutzer **vorab erinnern** möchte, liest `ssoSessionValidUntil` aus `wodis_auth_status`
   und weist etwa 24 Stunden vorher auf den fälligen Login mit Code hin. Am besten passiert das, wenn
   immo-erp ohnehin benutzt wird, nicht über einen eigenen Zeitplan.

`wodis-mcp keepalive` bleibt als optionaler Befehl erhalten (Exit-Code `1`, wenn ein Login nötig ist),
etwa für Server, auf denen immo-erp tagelang nicht abgefragt wird. Für den normalen Betrieb wird er nicht
gebraucht.

## Werkzeuge

| Tool | Zweck |
|---|---|
| `wodis_auth_status` | Login-Status und Gültigkeit von Token und SSO-Sitzung |
| `wodis_hilfe` | Anleitung für Agenten (ganz oder ein Abschnitt), siehe [Skill](#anleitung-für-agenten-skill) |
| `wodis_login`, `wodis_login_otp`, `wodis_login_select_database`, `wodis_login_page`, `wodis_logout` | Anmeldung und Abmeldung |
| `wodis_search_objekte` | Häuser nach `strasse` (Teil der Adresse), `bezeichnung` oder Nummer der Wirtschaftseinheit |
| `wodis_get_objekt` | Objekt mit Adresse, Flächen, Merkmalen und allen Einheiten |
| `wodis_search_wirtschaftseinheiten`, `wodis_get_wirtschaftseinheit` | Wirtschaftseinheiten |
| `wodis_search_einheiten`, `wodis_get_einheit` | Einheiten inkl. Vermietungsstatus, Ist-/Planmiete und Leerstand |
| `wodis_list_einheit_mietvertraege` | Alle Verträge einer Einheit |
| `wodis_get_mietvertrag`, `wodis_search_mietvertraege` | Mietverträge mit Mietstruktur, Kündigung und Kaution |
| `wodis_get_mietkonto` | Mietkonto eines Vertrags: Kontobewegungen (Sollstellungen, Zahlungen, Storni) mit laufendem Saldo und Summen. Positiver Saldo = Rückstand, negativer Saldo = Guthaben |
| `wodis_search_kontakte`, `wodis_get_kontakt` | Mieter und Firmen mit Kontaktdaten |
| `wodis_list_mandanten` | Mandanten |
| `wodis_check_kontakt_dubletten` | Dubletten-Prüfung wie vor dem Anlegen (nur lesend) |
| `wodis_create_kontakt` | **Schreibend**, nur mit Freigabe: Kontakt (natürliche Person) anlegen |
| `wodis_list_aktivitaetstypen` | Aktivitätsarten an Mietvertrag, Einheit, Objekt oder Wirtschaftseinheit mit Systemtyp, Merkmalen (Pflicht, Auswahlwerte, Vorbelegung, Mehrfachauswahl), vorbelegtem Titel und Zusatzfeldern |
| `wodis_list_aktivitaeten` | Vorhandene Aktivitäten und wichtige Informationen eines Trägers mit Text, Beschreibung und Merkmalen (z. B. hinterlegte Zählernummern) |
| `wodis_list_archive` | Akten (Mieterakte, Technikakte …) mit ihren Archiven für Uploads |
| `wodis_create_aktivitaet` | **Schreibend**, nur mit Freigabe: Aktivität an Mietvertrag, Einheit, Objekt oder Wirtschaftseinheit anlegen (Notiz/Zählernummer, Hauptzähler, Aufgabe, Termin …) |
| `wodis_delete_aktivitaet` | **Schreibend**, nur mit Freigabe: eine Aktivität per ID löschen (ohne `confirm` nur Vorschau) |
| `wodis_archiv_upload` | **Schreibend**, nur mit Freigabe: Datei in die Akte eines Mietvertrags hochladen |
| `wodis_list_dokumente` | Archivdokumente eines Mietvertrags je Akte (Nummer, Bezeichnung, Archiv, Erfassungsdatum, ID) |
| `wodis_get_dokument_inhalt` | Archivdokument abrufen: Originaldatei lokal speichern, Text (PDF, Textdateien) oder Seitenbilder (Scans, Bilder, Office) zurückgeben |
| `wodis_delete_dokument` | **Schreibend**, nur mit Freigabe: ein Archivdokument per ID löschen (ohne `confirm` nur Vorschau) |
| `wodis_search_wiederkehrende_zahlungen` | Wiederkehrende Zahlungen (Grundsteuer, Versorger, Versicherungen …) nach Text, WE-Nummer und Status suchen |
| `wodis_get_wiederkehrende_zahlung` | Details einer wiederkehrenden Zahlung: Konten, SEPA-Angaben, Kontierung, letzte Zahlung, Bankzuordnung |
| `wodis_create_zahlung_schriftverkehr` | **Schreibend**, nur mit Freigabe: SEPA-Mandat/Schriftverkehr zu einer wiederkehrenden Zahlung erstellen (ohne `confirm` nur Vorschau) |
| `wodis_get_schriftverkehr` | Ergebnis eines Schriftverkehr-Laufs: Schritte, Dateien, PDF lokal speichern |

Typischer Ablauf: `wodis_search_objekte(strasse)` → `wodis_get_objekt` → `wodis_get_einheit` →
`wodis_get_mietvertrag` → `wodis_get_kontakt`, für Zahlungen und Rückstände `wodis_get_mietkonto`.

## Konfiguration (Umgebungsvariablen)

| Variable | Standard | Bedeutung |
|---|---|---|
| `WODIS_DATABASE` | – | **Empfohlen.** Datenbank für die automatische Auswahl, z. B. `1234567_FIRMA_PRD` (das Konto hat auch `…_EDU`) |
| `WODIS_IDP_HINT` | – | Nicht nötig und nicht empfohlen. Der Server geht denselben Weg wie der Browser |
| `WODIS_USERNAME` / `WODIS_PASSWORD` | – | Optional für Agenten-Logins ohne Passwort im Chat |
| `WODIS_MCP_HOME` | `~/.wodis-mcp` | Ordner für `session.json` (Rechte `0600`) |
| `WODIS_DOWNLOAD_DIR` | `<WODIS_MCP_HOME>/downloads` | Ablage für Dateien aus `wodis_get_dokument_inhalt` (Ordner `0700`, Dateien `0600`) |
| `WODIS_SESSION_KEY` | – | Passphrase, verschlüsselt `session.json` mit AES-256-GCM |
| `WODIS_KEEPALIVE_MINUTES` | `30` | Abstand der zusätzlichen Erneuerung, solange der Server läuft (optional, siehe oben) |
| `WODIS_LOGIN_HOST` / `WODIS_LOGIN_PORT` | `127.0.0.1` / zufällig | Adresse der Login-Seite. Für Server zum Beispiel `0.0.0.0` und `8787` |
| `WODIS_LOGIN_PUBLIC_URL` | – | Öffentliche URL der Login-Seite hinter einem Proxy |
| `WODIS_OPEN_BROWSER` | `1` | `0` öffnet die Login-Seite nicht automatisch |
| `WODIS_DEBUG` | – | `1` protokolliert die Login-Schritte. Seitentitel und Feldnamen, nie Werte |
| `WODIS_ALLOW_WRITE` | – | `1` schaltet die schreibenden Tools frei (Kontakt, Aktivität, Archiv; siehe unten) |
| `WODIS_WRITE_DATABASES` | – | Kommagetrennte Datenbanken, in denen geschrieben werden darf, z. B. `1234567_FIRMA_EDU`. Leer = Schreiben immer abgelehnt |
| `WODIS_ALLOW_SELF_UPDATE` | – | `1` schaltet das Tool `wodis_self_update` frei |
| `WODIS_BITWARDEN_ITEM` | – | ID oder Name eines Bitwarden-/Vaultwarden-Eintrags. Schaltet den automatischen Login ein |
| `WODIS_BITWARDEN_PASSWORD_FILE` | `<WODIS_MCP_HOME>/bw-master`, falls vorhanden | Datei mit dem Master-Passwort für `bw unlock` (Alternativen: `BW_SESSION`, `BW_PASSWORD`) |
| `WODIS_BITWARDEN_BIN` | `bw` | Pfad zur Bitwarden-CLI |
| `WODIS_CREDENTIALS_COMMAND` | – | Befehl, der Zugangsdaten als JSON oder `KEY=VALUE` ausgibt. Schaltet den automatischen Login ein |
| `WODIS_OTP_COMMAND` | – | Befehl, der den aktuellen TOTP-Code ausgibt |
| `WODIS_AUTO_LOGIN` | `1` mit Quelle | `0` = Quelle nur für ausdrückliche Logins nutzen |
| `WODIS_AUTO_LOGIN_BACKOFF_MINUTES` | `15` | Pause nach einem fehlgeschlagenen automatischen Login |
| `WODIS_SECRET_TIMEOUT_SECONDS` | `30` | Zeitlimit je Befehl der Geheimnis-Quelle |

## Schreiben (optional)

Standardmäßig ist der Server rein lesend. Schreibende Tools gibt es nur, wenn **beides** gesetzt ist:

1. `WODIS_ALLOW_WRITE=1`, sonst existiert das Tool gar nicht.
2. `WODIS_WRITE_DATABASES` mit der Datenbank der aktuellen Sitzung (z. B. `1234567_FIRMA_EDU`). Steht sie
   nicht in der Liste, wird abgelehnt. Wer wirklich in die Produktivdatenbank schreiben will, muss deren
   Namen also ausdrücklich eintragen.

### `wodis_create_kontakt`

Legt eine natürliche Person an, genau wie die Oberfläche unter *Kontakte → Neu → Natürliche Person*
(aufgezeichnet und 1:1 nachgebaut):

1. Dubletten-Prüfung: `GET /geschaeftspartner/private/kontakte-kontaktdupletten?name=…&vorname=…`.
   Bei Treffern wird **nicht** angelegt, außer der Aufruf setzt `trotzDublette: true`, und das nur nach
   Rückfrage beim Benutzer.
2. Anlegen: `POST /geschaeftspartner/private/kontakte-naturlich` im Mandanten 0
   („mandantenunabhängig“). Pflicht sind nur Anrede und Nachname. Antwort `201` mit neuer ID.
3. Zurücklesen: `GET /geschaeftspartner/private/kontakte-naturlich/{id}`. Liefert Kontaktnummer und
   Briefanrede.

Parameter: `anrede` (`Herr`, `Frau`, `Leer`, `DamenUndHerren`, `Familie`, `Eheleute`, `WG`, `HerrUndFrau`),
`name`, optional `vorname` und `titel`, außerdem `confirm: true` als Pflicht. Kontakte löschen kann der
Server bewusst nicht.

### `wodis_create_aktivitaet` / `wodis_delete_aktivitaet`

Aktivitäten hängen an genau einem Träger: `mietvertragId`, `einheitId`, `objektId` (Haus) oder
`wirtschaftseinheitId`. Aufgezeichnet wurden alle drei Systemtypen am Mietvertrag sowie eine wichtige Information und
eine Aufgabe am Objekt. Die Endpunkte sind auf allen Ebenen gleich, nur `stammdatenbereich` und `stammdatumId`
wechseln (`MIBU_Mietvertrag`, `…_TEBE_Verwaltungseinheit`, `…_TEBE_Objekt`, `…_TEBE_Wirtschaftseinheit`).
Mietvertrag und Einheit haben die Mieter-Zählerarten, Objekt und WE die Art „Zählernummern Hauptzähler
Wasser/Strom/Gas WIE“ (Zählertyp mit Mehrfachauswahl: Allgemeinstrom, Hauptwasserzähler kalt/warm, Gaszähler
Zentralheizung, Gartenwasser).

**WE oder Objekt:** Eine Wirtschaftseinheit kann mehrere Häuser umfassen (z. B. Objekt 1 = Hausnummer 32,
Objekt 2 = Hausnummer 34), und jedes Haus kann eigene Zähler haben. Hat die WE mehrere Objekte
(`wodis_get_wirtschaftseinheit` → `anzahlObjekte`, `objekte`), gehören Hauszähler an das Objekt mit der passenden
Hausnummer; hat sie nur eines, an die WE. Einträge an der WE erscheinen nicht bei den Objekten (live geprüft). Die
Anleitung (`wodis_hilfe`, Abschnitt „Wirtschaftseinheit oder Objekt?“) beschreibt die Regel für Agenten.

Die 13 Arten am Mietvertrag:

| Systemtyp | Arten (Beispiele) | Zusatzfelder |
|---|---|---|
| Notiz | Notiz, Gas-/Strom-/Kalt-/WarmWasserzählerNummer | (Beschreibung bei den Zählerarten) |
| Aufgabe | Aufgabe, Beschwerde, Kündigung durch Mieter/Wohnungsunternehmen, Telefonprotokoll, Interessenten Unterlagen | `beginn`, `faellig` (YYYY-MM-DD) |
| Termin | Termin, Besichtigungstermin | `start`, `ende` (YYYY-MM-DDTHH:mm), `ort` |

Ablauf wie in der Oberfläche: Vorlage der Art laden (`GET …/elemente-{systemtyp}-template/{typId}`), Text anlegen
(`POST /office/private/formatiertetexte`), Aktivität anlegen (`POST …/elemente-{notiz|aufgabe|termin}`). Verweise
(Mietvertrag, WE, Objekt, Einheit, Geschäftspartner), Standard-Bearbeiter und vorbelegte Merkmale kommen aus der
Vorlage. Merkmale werden per Name gesetzt (`{"Aufgabenstatus": "In Bearbeitung"}`). Auswahlwerte und Pflicht-Merkmale
werden vor dem ersten Schreibzugriff geprüft. Die Anfragen sind gegen die Aufzeichnungen geprüft und stimmen Feld für
Feld überein. Löschen: `DELETE /kommunikation/private/kommunikationselemente/{id}`, unabhängig von der Ebene (live
geprüft am Mietvertrag, am Objekt und an der Wirtschaftseinheit). Ohne `confirm: true` zeigt
`wodis_delete_aktivitaet` nur an, was gelöscht würde.

* **Lesen:** `wodis_list_aktivitaeten` liest die Reiter „Wichtige Informationen“ und „Aktuell“
  (`GET /kommunikation/private/kommunikationselemente?traegerId&stammdatenbereich&prioritaetIntern=Wichtig|Aktuell`)
  und je Eintrag die Details (`GET …/elemente-{notiz|aufgabe|termin}/{id}`). Ohne `prioritaetIntern` liefert der
  Endpunkt auch Archivdokumente, deshalb fragt das Tool beide Reiter getrennt ab.
* **Wichtige Informationen:** Notizen mit `alsWichtigAnzeigen: true` stehen am Träger unter „Wichtige
  Informationen“, sonst unter „Aktuell“. Der Standard kommt aus der Art: Die Zählernummer-Arten stehen dort, eine
  normale Notiz nicht. `wodis_list_aktivitaetstypen` zeigt den Standard je Art.
* **Zählernummern:** Die Nummer kommt in `text`, der Titel in `bezeichnung` (z. B. „Gaszählernummer Mieter“). Ohne
  eigene `beschreibung` übernimmt der Server wie die Oberfläche den Hinweistext der Art („… bei Zählertausch ist
  die neue Zählernummer mit Tauschdatum zu erfassen“). `wodis_list_aktivitaetstypen` zeigt ihn als
  `beschreibungVorlage`.
* Alle Arten mit Merkmalen, erlaubten Werten und Beispielaufrufen: [Anleitung für Agenten](skills/immo-erp/SKILL.md#4-aktivitäten-notizen-wichtige-informationen-zählernummern-aufgaben-termine).

### `wodis_archiv_upload`

Lädt eine Datei in eine Akte des Mietvertrags (z. B. **Mieterakte → MI-Schriftverkehr**). Ablauf wie in der
Oberfläche: Archiv-Vorlage laden (`GET /archivierung/private/archive/{archivId}/dokumente-template`) mit
den bereits ausgefüllten Indexwerten (Vertrag, Objekt, Mieter …), Datei hochladen (`POST /archivierung/private/dateien`,
Multipart) und Dokument anlegen (`POST /archivierung/private/dokumente`). Die Datei kommt als lokaler Pfad oder
base64 mit Dateiname (max. 25 MB; PDF, Bilder, Office, txt/csv, msg/eml).

> ⚠️ Archivierte Dokumente haben eine Aufbewahrungsfrist, und Löschen setzt das Recht
> `Archivierung.Dokument.Loeschen` voraus. Nur echte Dokumente hochladen und Datei, Akte, Archiv und
> Bezeichnung vorher bestätigen lassen.

### `wodis_list_dokumente` / `wodis_delete_dokument`

`wodis_list_dokumente(mietvertragId, akte?)` listet die Dokumente wie die Oberfläche: Akten mit Dokumenten am Vertrag
(`GET /archivierung/private/dokumente/compact-suchkategorien`), dann je Akte
`GET /archivierung/private/dokumente?traegerId=…&suchkategorieId=…` (Blättern per `$top`/`$skip`). Ein Dokument kann
in mehreren Akten stehen und taucht dann mehrfach auf.

### `wodis_get_dokument_inhalt` (nur lesend)

Holt ein Archivdokument so, wie die Oberfläche es tut:

* Originaldatei: `GET /archivierung/private/dokumente/{id}/downloadlink` liefert einen kurzlebigen Link, dann
  `GET /archivierung/private/direktdownload/{link}`. Gespeichert wird sie als `<Dokumentnummer>_<Dateiname>` in
  `WODIS_DOWNLOAD_DIR`. Voraussetzung ist das Recht `Archivierung.Dokument.Download`, Grenze 50 MB.
* Seitenbilder: `GET …/{id}/metadata` (Seitenzahl) und `GET …/{id}/preview/{seite}`. immo-erp rendert sie für jeden
  Dateityp als JPEG.

| `inhalt` | Ergebnis |
|---|---|
| `auto` (Standard) | PDF und Textdateien als Text. Bei Scans ohne Text, Bildern und Office-Dateien kommen Seitenbilder |
| `text` | Nur Text (PDF seitenweise, `txt`/`csv`/`eml` …) |
| `bilder` | Seitenbilder, Bilddateien (jpg/png/gif/webp bis 3,5 MB) im Original |
| `datei` | Nur speichern |

Dazu kommen `vonSeite`, `maxSeiten` (Standard 3, max. 10) und `maxZeichen` (Standard 20 000). Mit `speichern: false`
wird nichts abgelegt. Die Dateien enthalten meist personenbezogene Daten. Der Ordner wird nicht automatisch
aufgeräumt.

`wodis_delete_dokument(dokumentId)` zeigt ohne `confirm: true` nur an, was gelöscht würde: Nummer, Bezeichnung,
Archiv, Akten, Belegdatum, Aufbewahrung und ob das Löschrecht vorhanden ist. Mit `confirm: true` und Löschrecht
folgt `DELETE /archivierung/private/dokumente/{id}`, so wie die Oberfläche es sendet. Das Löschen ist endgültig.

Alle Schreibwerkzeuge prüfen zuerst `WODIS_ALLOW_WRITE`/`WODIS_WRITE_DATABASES` und wiederholen schreibende Anfragen
bei Serverfehlern nie automatisch. Aktivitäten gibt es auf allen vier Ebenen (Mietvertrag, Einheit, Objekt,
Wirtschaftseinheit). Archiv-Upload und Dokumente sind bisher nur für **Mietverträge** aufgezeichnet und freigegeben.

### Wiederkehrende Zahlungen und SEPA-Mandat

`wodis_search_wiederkehrende_zahlungen` und `wodis_get_wiederkehrende_zahlung` lesen
`GET /integriertebankenschnittstelle/private/wiederkehrendezahlungen` (Suche wie das Suchfeld der Oberfläche:
`substringof(toupper(bezeichnung), …)`, dazu `status eq '…'`, Blättern mit `$skip`) und
`…/wiederkehrendezahlungen-finanzbuchhaltung/{id}` plus die Bankzuordnung
(`…/zahlungsverkehrtraegerzuordnungen/{id}`). Die WE-Nummer ist kein Feld der Liste, sie steht nur im Text der
Bezeichnung. Die Suche nach `wirtschaftseinheitNummer` behält deshalb nur Treffer, die die Nummer als ganze Zahl
nennen.

`wodis_create_zahlung_schriftverkehr` bildet „Schriftverkehr erstellen“ nach: Fenster-ID aus
`transaktionen/INBA-ZAHLUNGSVORGANGFINANZBUCHHALTUNG` (dort wird auch das Recht `…WiederkehrendeZahlung.Schriftverkehr`
geprüft), Kategorie und Vorlagen aus `/office/private/vorlagen…`, Einstellungen der Vorlage (Archiv, Verarbeitung),
dann `POST …/wiederkehrendezahlungen-schriftverkehre` (Antwort 202 mit Prozess-ID). Die Vorlage wird über die
Mandantennummer am Anfang ihres Namens gewählt. Der Lauf dauert etwa 30 Sekunden. Das Ergebnis kommt aus
`GET /office/private/schriftverkehr/{prozessId}` (Schritte Datendateierstellung, Erstellung, PdfKonvertierung,
Archivierung) und `GET /querschnitt/private/prozesse/{id}/prozessdateien`, die Datei über
`…/schriftverkehr-dokumente/{dateiId}/downloadlink` und `…/schriftverkehr-dokumente-direktdownload/{url}`.

Stand der Prüfung: Die Erstell-Anfrage stimmt Feld für Feld mit der Aufzeichnung überein (28 von 28). Suche, Details,
Vorlagenwahl, Status und PDF-Download sind live geprüft, lesend an einem in der Oberfläche gestarteten Lauf. Das
Erstellen über den Server ist elfmal live ausgeführt (zwei Mandanten, zwei Vorlagen): Lauf gestartet, Ergebnis
abgewartet, PDF gespeichert. Ein Lauf kann als „Fehlerhaft“ enden, obwohl das
Dokument entstand, wenn nur die Archivierung scheitert; das Ergebnis nennt deshalb jeden Schritt einzeln.

Die Buchungsdaten im Mandat kommen aus den Stammdaten der Zahlung: Ohne `ausfuehrungAm` steht als Termin
„01.01.0001“ da, ohne `intervall` bleibt der Rhythmus leer. Der Buchungsbetrag blieb in allen geprüften Mandaten
leer, auch bei gepflegtem `betrag` (Sache der Serienbriefvorlage). Die Archivierung scheiterte bei allen Läufen, auch
bei denen aus der Oberfläche; die PDF hängt dann nur am Lauf und liegt lokal. PDFs fügt der Server nicht zusammen.
Der Dateiname kommt aus der Dateiliste des Laufs, weil der Name im Download bei Umlauten kodiert ist.

## Sicherheit

* Ohne `WODIS_ALLOW_WRITE=1` nutzen die Datenwerkzeuge nur `GET`. Der einzige `POST` außerhalb des Logins
  ist dann die Token-Erneuerung bei Keycloak.
* Schreibende Anfragen werden bei Serverfehlern **nicht** automatisch wiederholt, damit keine doppelten
  Datensätze entstehen.
* Werden Passwörter im Chat übergeben, landen sie im Modell und im Gesprächsverlauf. Besser sind ein
  Passwort-Manager (automatischer Login), die Login-Seite, das Terminal oder Umgebungsvariablen.
* `session.json` enthält gültige Zugangsdaten zu echten Mieterdaten. Die Datei gehört **nie** in Git,
  sie ist in `.gitignore`. Auf Servern `WODIS_SESSION_KEY` setzen.
* Die immo-erp-API ist intern und undokumentiert (erfasst mit Version 26.198). Feldnamen können sich mit
  Updates ändern.

## Entwicklung

```bash
npm run dev -- status     # direkt aus src/ via tsx
npm run typecheck
npm run build
npm test                  # Unit-Tests (node:test), u. a. RFC-6238-Testvektoren
```
