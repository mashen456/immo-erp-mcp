# Changelog

Neue Einträge oben. Nach jedem Update den MCP-Server neu starten. Die Login-Sitzung bleibt erhalten,
sofern ein Eintrag nichts anderes sagt.

## 0.10.1

* Anleitung und README: Woher die Angaben im SEPA-Mandat kommen und was bei leeren Stammdaten im Dokument steht
  („01.01.0001“, leerer Rhythmus, leerer Buchungsbetrag), Stand der Archivierung, Rezept für mehrere Mandate aus
  einer Liste. Kein geänderter Code.

## 0.10.0

* Neu (lesend): `wodis_search_wiederkehrende_zahlungen` und `wodis_get_wiederkehrende_zahlung`. Wiederkehrende
  Zahlungen (Grundsteuer, Versorger, Versicherungen …) nach Text, WE-Nummer und Status suchen; Details mit Konten,
  SEPA-Angaben, Kontierung, letzter Zahlung und Bankzuordnung.
* Neu (schreibend, nur mit Freigabe): `wodis_create_zahlung_schriftverkehr` erstellt das SEPA-Mandat
  (Einzugsermächtigung) zu einer wiederkehrenden Zahlung wie „Schriftverkehr erstellen“ in der Oberfläche. Ohne
  `confirm` nur Vorschau. Die Vorlage wird passend zum Mandanten gewählt. Das Ergebnis nennt jeden Schritt einzeln
  und speichert die PDF lokal.
* Neu (lesend): `wodis_get_schriftverkehr` holt Status und Dateien eines Schriftverkehr-Laufs.
* Geprüft: Erstell-Anfrage Feld für Feld gegen die Aufzeichnung (28 von 28). Suche, Details, Vorlagenwahl, Status und
  PDF-Download live, lesend. Das Erstellen über den Server einmal live: Lauf gestartet, Ergebnis abgewartet, PDF
  gespeichert.
* Die gespeicherte Datei heißt nach dem Eintrag in der Dateiliste des Laufs. Der Name aus dem Download war bei
  Umlauten kodiert und ohne Endung.
* Anleitung: neuer Abschnitt „Wiederkehrende Zahlungen und SEPA-Mandat“.

## 0.9.1

* Anleitung, README und Server-Anweisungen: neuer Abschnitt „Wirtschaftseinheit oder Objekt?“. Eine WE kann mehrere
  Häuser umfassen (z. B. Hausnummer 32 und 34), jedes mit eigenen Zählern. Hat die WE mehrere Objekte, gehören
  Hauszähler an das Objekt mit der passenden Hausnummer; hat sie nur eines, an die WE. Vor dem Anlegen
  `wodis_get_wirtschaftseinheit` prüfen, beim Suchen nach vorhandenen Einträgen Objekt und WE abfragen.
* Live geprüft an einer Wirtschaftseinheit: Testinformation angelegt, in der Oberfläche an der WE gefunden (nicht
  am Objekt), gelesen und wieder gelöscht. Danach sind beide Reiter leer.

## 0.9.0

* Aktivitäten auf allen Ebenen: `wodis_create_aktivitaet` und `wodis_list_aktivitaetstypen` nehmen genau eine von
  `mietvertragId`, `einheitId`, `objektId` (Haus) oder `wirtschaftseinheitId`. Aufgezeichnet am Objekt: gleiche
  Endpunkte, nur Träger und Stammdatenbereich wechseln. Die Anfragen stimmen Feld für Feld mit der Aufzeichnung
  überein (wichtige Information mit Mehrfach-Merkmal, Aufgabe mit Nebenverweis auf die WE). Die Typlisten aller vier
  Ebenen sind live geprüft. Objekt und WE haben die Art „Zählernummern Hauptzähler Wasser/Strom/Gas WIE“
  (Allgemeinstrom, Hauptwasserzähler, Gaszähler Zentralheizung, Gartenwasser).
* Neu (lesend): `wodis_list_aktivitaeten` liest „Wichtige Informationen“ und „Aktuell“ eines Trägers, auf Wunsch mit
  Text, Beschreibung und Merkmalen, z. B. hinterlegte Zählernummern.
* Live geprüft am Objekt: Die in der Oberfläche angelegten Testeinträge (wichtige Information und Aufgabe) liest
  `wodis_list_aktivitaeten` mit Text und Merkmalen. `wodis_delete_aktivitaet` löscht sie, danach sind beide Reiter
  leer. Löschen funktioniert damit unabhängig von der Ebene.
* `bezeichnung` ist optional, wenn die Art einen Titel vorbelegt (alle Zählerarten). Die Typliste zeigt ihn als
  `bezeichnungVorlage`.
* Anleitung (`wodis_hilfe` / Skill): Ebenen, Zuordnung von Haus- und Mieterzählern, Rezept „Hauptzähler /
  Allgemeinstrom am Haus“, Lesen vorhandener Einträge.

## 0.8.0

* Neu: Anleitung für Agenten als Skill in `skills/immo-erp/SKILL.md`. Sie enthält Regeln, Anmeldung, den Weg zum
  Mietvertrag, alle Aktivitätsarten mit Feldern, Merkmalen und Beispielaufrufen (Zählernummern, wichtige
  Informationen, Aufgaben, Termine …), das Archiv und was noch nicht geht. Claude Code kann den Ordner als Skill
  verlinken. Andere Agenten nutzen das neue Tool `wodis_hilfe`, das die Anleitung ganz oder abschnittsweise liefert.
  Die Server-Anweisungen verweisen darauf.
* Aktivitäten: Ohne eigene `beschreibung` übernehmen die Zählernummer-Arten jetzt wie die Oberfläche den Hinweistext
  der Vorlage („… bei Zählertausch ist die neue Zählernummer mit Tauschdatum zu erfassen“).
  `wodis_list_aktivitaetstypen` zeigt zusätzlich `alsWichtigAnzeigen` (Standard „Wichtige Informationen“) und
  `beschreibungVorlage`.
* Doku: Einleitung aktualisiert, durchgehend der Alias „immo-erp“.
* Tests: 6 neue (Anleitung, Beschreibung aus der Vorlage), jetzt 39.

## 0.7.0

* Neu (lesend): `wodis_get_dokument_inhalt`. Ruft ein Archivdokument ab und gibt seinen Inhalt zurück: Text bei PDFs
  und Textdateien, Seitenbilder bei Scans, Bildern und Office-Dateien. Die Originaldatei wird in `WODIS_DOWNLOAD_DIR`
  gespeichert (Standard `~/.wodis-mcp/downloads`, Dateien `0600`). Der Ablauf ist aus der Oberfläche aufgezeichnet:
  Download-Link holen, dann die Datei über den Einmal-Link abrufen (ohne Bearer, wie im Browser). Live geprüft mit einem
  zweiseitigen PDF: Text und Seitenbilder kommen an.
* Neue Abhängigkeit: `unpdf` (PDF-Text, ohne native Module, Version fest auf 2.2.3). `npm run self-update` installiert
  sie mit (`npm ci`).

## 0.6.1

* Neu (lesend): `wodis_list_dokumente`. Listet die Archivdokumente eines Mietvertrags je Akte, mit IDs.
* Neu (schreibend, nur mit Freigabe): `wodis_delete_dokument`. Löscht ein Archivdokument. Ohne `confirm` gibt es nur
  eine Vorschau, und gelöscht wird nur mit dem Recht `Archivierung.Dokument.Loeschen`. Das Löschen ist aus der
  Oberfläche aufgezeichnet: ein `DELETE` ohne Body.

## 0.6.0

* Neu (schreibend, nur mit Freigabe): `wodis_create_aktivitaet`, `wodis_delete_aktivitaet` und `wodis_archiv_upload`.
  Die Abläufe sind aus der Oberfläche aufgezeichnet: Aktivitäten für alle drei Systemtypen (Notiz, Aufgabe, Termin),
  Upload in die Mieterakte. Die Anfragen stimmen Feld für Feld mit den Aufzeichnungen überein (offline geprüft).
* Neu (lesend): `wodis_list_aktivitaetstypen` (13 Arten mit Merkmalen) und `wodis_list_archive` (Akten/Archive).
* „Wichtige Informationen“: Notiz-Arten übernehmen `alsWichtigAnzeigen` aus der Vorlage (Notiz: nein, Zählernummern: ja).
  Mit dem Parameter `alsWichtigAnzeigen` lässt es sich bewusst setzen. Live geprüft: Die Einträge erscheinen in der
  Oberfläche unter „Wichtige Informationen“ bzw. „Aktuell“.
* Login: Ein abgelaufener oder abgelehnter TOTP-Code erzwingt keinen Neustart mehr. Bleibt Keycloak auf der Code-Seite,
  wird einfach der aktuelle Code eingegeben. Springt Keycloak zur Passwort- oder Benutzerseite zurück oder zeigt
  „Seite abgelaufen“, setzt der Server den Login selbst fort (höchstens 2-mal) und fragt wieder nach dem Code. Ein
  vertippter Code (falsche Länge) beendet den Login nicht mehr.
* Client: Multipart-Upload und DELETE, beide ohne automatische Wiederholung bei Serverfehlern.
* Tests: 6 neue Offline-Tests für den Login inkl. Code-Wiederholung (`npm test`, jetzt 25).

## 0.5.2

* Neu: Das Bitwarden-Master-Passwort wird standardmäßig in `<WODIS_MCP_HOME>/bw-master` gesucht
  (z. B. `~/.wodis-mcp/bw-master`). `WODIS_BITWARDEN_PASSWORD_FILE` ist damit optional, und die
  MCP-Konfiguration enthält keine Variable mit „PASSWORD“ im Namen mehr. Clients wie Hermes fragen sie
  deshalb nicht mehr bei jedem Update ab.

## 0.5.1

* Behoben: Wurde ein wodis-mcp-Prozess hart beendet (`SIGKILL`), während er die Sitzung sperrte,
  blieb `session.lock` liegen. Andere Prozesse meldeten dann bis zu 90 Sekunden lang „session.lock ist
  blockiert“. MCP-Clients wie Hermes starten beim (Neu-)Verbinden kurzlebige Probe-Prozesse und beenden
  sie so. Die Sperre enthält jetzt `pid@hostname`. Ist der Prozess auf demselben Rechner nicht mehr da,
  wird sie sofort übernommen. Bei fremdem Rechner oder altem Format bleibt es bei 90 Sekunden.
* Bei `SIGINT`/`SIGTERM` gibt der Server gehaltene Sperren sofort frei.
* Warten auf eine **lebende** Sperre jetzt bis 90 s statt 30 s, weil ein vollständiger automatischer
  Login (Tresor entsperren, TOTP-Fenster) länger als 30 s dauern kann.
* Die Sperre ist in `src/auth/file-lock.ts` ausgelagert, mit 7 neuen Tests (u. a. echter `SIGKILL` eines
  Kindprozesses).

## 0.5.0

* Neu: **Automatischer Login mit Passwort-Manager.** Benutzername, Passwort, TOTP-Code und optional
  `WODIS_SESSION_KEY` kommen aus einer Geheimnis-Quelle statt aus dem Chat oder der Konfiguration. Der
  Server meldet sich damit auch nach Ablauf der 5-Tage-SSO-Sitzung selbst neu an (beim Start, bei jeder
  Abfrage und im Keepalive, nach Refresh und stiller Neuanmeldung).
* Quellen: `WODIS_BITWARDEN_ITEM` (Bitwarden/Vaultwarden über die `bw`-CLI, Entsperren per `BW_SESSION`,
  `WODIS_BITWARDEN_PASSWORD_FILE` oder `BW_PASSWORD`), `WODIS_CREDENTIALS_COMMAND` (beliebiger Befehl, JSON
  oder `KEY=VALUE`) und `WODIS_OTP_COMMAND`.
* TOTP nach RFC 6238 im Server (Base32-Seed oder `otpauth://`-URI). Der Code wird erst im Moment des
  Logins berechnet. Ein Code, der gleich abläuft oder schon benutzt wurde, wird durch den nächsten ersetzt.
* Schutz vor Kontosperre: Nach einem fehlgeschlagenen automatischen Login pausiert der Server
  (`WODIS_AUTO_LOGIN_BACKOFF_MINUTES`, Standard 15). `wodis_auth_status` zeigt `secretSource`,
  `autoLogin`, `autoLoginError` und `autoLoginPausedUntil`.
* `wodis_login` ohne Parameter und `wodis-mcp login` nutzen die Quelle (inkl. Code) ohne Rückfrage.
  `wodis-mcp login --manual` erzwingt die Eingabe.
* Neu: `npm test` mit Unit-Tests (u. a. RFC-6238-Testvektoren).
* Ohne neue Variablen ändert sich nichts. Die bestehende Sitzung bleibt erhalten.

## 0.4.0

* Neu (optional, schreibend): `wodis_create_kontakt` legt eine natürliche Person an. Der Ablauf ist aus
  der Oberfläche aufgezeichnet: Dubletten-Prüfung → `POST /kontakte-naturlich` → Zurücklesen. Die
  Anfrage ist identisch mit der der Oberfläche (38 Felder).
* Schutz: Das Tool gibt es nur mit `WODIS_ALLOW_WRITE=1`. Es schreibt nur in Datenbanken aus
  `WODIS_WRITE_DATABASES`, braucht `confirm: true` und legt bei Dubletten nicht an (außer
  `trotzDublette: true`). Schreibende Anfragen werden bei Serverfehlern nicht wiederholt.
* Neu: `wodis_check_kontakt_dubletten` (nur lesend).

## 0.3.1

* Doku: Die Sitzung hält sich selbst am Leben. Agenten sollen keine Cronjobs, Timer oder täglichen
  Prüfungen einrichten. Ein neuer Login mit Code ist erst nach `ssoSessionValidUntil` (5 Tage) nötig.
  Das steht auch in den Server-Hinweisen für Agenten.

## 0.3.0

* Neu: Tool `wodis_get_mietkonto`. Es zeigt die Kontobewegungen des Mietkontos zu einem Mietvertrag
  (Sollstellungen, Zahlungen, Storni) mit laufendem Saldo, Summen (Soll/Haben/Saldo), Zeitraumfilter
  (`von`/`bis`) und Seiten (max. 50 je Seite).
* Saldo = Soll − Haben: positiv bedeutet Rückstand des Mieters, negativ Guthaben. Das Tool gibt den
  Kontostand zusätzlich als Text aus („Guthaben 120.00 €“).
* API: `GET /buchungswesen/private/kontenanzeigen/compact-konten` (Konto zum Vertrag) und
  `GET /buchungswesen/private/kontenanzeigen-mietenbuchhaltung-auskunft` (Bewegungen).

## 0.2.0

* Neu: Update-Pfad über Git: `npm run self-update` bzw. `wodis-mcp update`
  (git pull --ff-only → npm ci → npm run build), `wodis-mcp version --check`.
* Neu: Tool `wodis_server_info` mit Version, Commit und optionaler Update-Prüfung.
* Neu: Tool `wodis_self_update`, nur mit `WODIS_ALLOW_SELF_UPDATE=1`.
* Die Version wird nur noch in `package.json` gepflegt.

## 0.1.0

* Erste Version: 12 Lese-Tools (Objekte, Wirtschaftseinheiten, Einheiten, Mietverträge, Kontakte, Mandanten).
* Login per Tool, lokaler Login-Seite oder Terminal, inkl. TOTP, „Auto Persist Tab ID“ und Datenbankauswahl.
* Lange Sitzungen: Refresh, Keepalive, stille Neuanmeldung mit SSO-Cookies, Sperre bei mehreren Prozessen.
