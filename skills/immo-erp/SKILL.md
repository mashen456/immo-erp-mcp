---
name: immo-erp
description: >-
  Arbeiten mit der Immobilienverwaltung "immo-erp" über den MCP-Server immo-erp-mcp (Tools mit Präfix wodis_).
  Lesen: Objekte, Einheiten, Mietverträge, Mieter/Kontakte, Mietkonto, Archivdokumente (Text und Seitenbilder),
  vorhandene Aktivitäten und wichtige Informationen (z. B. hinterlegte Zählernummern), wiederkehrende Zahlungen
  (Grundsteuer, Versorger, Versicherungen je Wirtschaftseinheit).
  Schreiben (nur mit Freigabe): Zählernummern (Mieter: Gas, Strom, Kalt-/Warmwasser; Haus: Hauptzähler,
  Allgemeinstrom), wichtige Informationen, Notizen, Aufgaben, Beschwerden, Kündigungen, Termine an Mietverträgen,
  Einheiten, Objekten (Häusern) oder Wirtschaftseinheiten anlegen; Dokumente in die Mieterakte hochladen;
  SEPA-Mandat (Einzugsermächtigung) zu einer wiederkehrenden Zahlung erstellen;
  versehentliche Einträge löschen. Verwenden, wenn ein Benutzer etwas zu Mietern, Wohnungen, Mietverträgen,
  Zählernummern, Mietkonto/Rückständen oder Dokumenten der Mieterakte wissen oder eintragen möchte.
---

# immo-erp: Anleitung für Agenten

Der MCP-Server bildet Abläufe der Weboberfläche von immo-erp nach. Jede Anfrage entspricht dem, was die Oberfläche
selbst sendet. Diese Anleitung beschreibt, **was** die Werkzeuge können, **welche Felder** es gibt und **wie** man
typische Aufträge umsetzt. Den Volltext liefert auch das Werkzeug `wodis_hilfe` (Abschnitt wählbar).

## 1. Grundregeln

1. **Personenbezogene Daten.** Ergebnisse enthalten Namen, Adressen, Bankdaten und Dokumente von Mietern. Nur das
   zeigen, was der Benutzer gefragt hat. Nichts davon an andere Dienste weitergeben.
2. **Schreiben nur auf ausdrücklichen Auftrag.** Vorher die Werte nennen (Mietvertrag, Art, Titel, Text, Merkmale,
   Datei …) und bestätigen lassen. Erst dann mit `confirm: true` aufrufen. Schreibende Aufrufe nie automatisch
   wiederholen. Bei einem Fehler erst prüfen, ob doch etwas angelegt wurde.
3. **Freigabe respektieren.** Schreibende Werkzeuge gibt es nur, wenn der Betreiber sie freigeschaltet hat
   (`WODIS_ALLOW_WRITE=1`), und sie schreiben nur in freigegebene Datenbanken (`WODIS_WRITE_DATABASES`). Meldet ein
   Werkzeug „Nicht ausgeführt: Schreiben ist … nicht freigegeben“, dem Benutzer das so sagen und nicht umgehen.
4. **Texte wie ein Sachbearbeiter.** Sachlich und knapp, ohne Zusätze wie „per KI/Assistent angelegt“, außer der
   Benutzer wünscht das. Testeinträge heißen einfach „Test“, „Testaktivität“ oder „Testdokument“.
5. **Löschen nur auf Bitte.** `wodis_delete_aktivitaet` und `wodis_delete_dokument` zuerst **ohne** `confirm`
   aufrufen (Vorschau), dem Benutzer zeigen, dann mit `confirm: true`. Dokumente zu löschen ist endgültig.
6. **Keine Wartungsjobs.** Keine Cronjobs oder Timer, um die Sitzung am Leben zu halten. Der Server erneuert Tokens
   selbst.

## 2. Anmeldung

* Zuerst `wodis_auth_status`.
* Nicht angemeldet und `autoLogin: true` → `wodis_login` ohne Parameter. Das erledigt alles inklusive Code. Den
  Benutzer dann nicht nach Passwort oder Code fragen.
* Sonst: `wodis_login` (ohne Parameter, wenn Benutzername und Passwort konfiguriert sind), dann den **aktuellen**
  6-stelligen Code aus der Authenticator-App erfragen und `wodis_login_otp(code)` aufrufen. Ist der Code inzwischen abgelaufen, einfach den
  neuen Code schicken; der Login läuft weiter. Wer kein Passwort im Chat möchte: `wodis_login_page` (lokale
  Login-Seite).
* Meldet der Login `database_required`: `wodis_login_select_database` mit der Produktivdatenbank (`…_PRD`), außer der
  Benutzer will ausdrücklich eine andere. `wodis_logout` beendet die Sitzung; nur auf Wunsch aufrufen.
* `ssoSessionValidUntil` (in `wodis_auth_status`) ist spätestens 5 Tage nach dem letzten Login mit Code. Danach ist
  ein neuer Login mit Code nötig. Etwa 24 h vorher darf man den Benutzer daran erinnern, wenn er das System ohnehin
  benutzt.

## 3. Vom Mieter oder der Adresse zum Mietvertrag

Die meisten Aufträge hängen an der **Mietvertrag-ID** (GUID); Haus-Themen an Objekt oder Wirtschaftseinheit
(Abschnitt 4). So kommt man hin:

| Ausgangspunkt | Weg |
|---|---|
| Adresse/Straße | `wodis_search_objekte(strasse)` → `wodis_get_objekt(id)` (listet Einheiten) → `wodis_get_einheit(id)` → `aktuellerMietvertrag.id` |
| Mietername | `wodis_search_mietvertraege(text: "Nachname", status: "Aktiv")` → `id` |
| Kontakt/Person | `wodis_search_kontakte(text)` → `wodis_get_kontakt(id)` |
| Frühere Mieter einer Wohnung | `wodis_list_einheit_mietvertraege(einheitId)` (neueste zuerst, inkl. Leerstand) |
| Wirtschaftseinheit (WE) | `wodis_search_wirtschaftseinheiten(text)` → `wodis_get_wirtschaftseinheit(id)` |
| WE-/Objektnummer | `wodis_search_einheiten(wirtschaftseinheitNummer, objektNummer?)` → Einheiten mit Nutzungsart |
| Mandant | `wodis_list_mandanten` (ID ↔ Nummer) |

* `wodis_get_mietvertrag(id)` liefert Mietstruktur, Kündigung, Kontakte/Rollen und Kaution; `kompakt: true` liefert
  die Kurzansicht mit Saldo. Hauptmieter: `hauptmieter.id` → `wodis_get_kontakt`.
* Mehrere Treffer (z. B. gleicher Nachname, mehrere Wohnungen): Adresse, Lage oder Vertragsnummer nennen und den
  Benutzer wählen lassen. Bei Schreibaufträgen nie raten.

**Mietkonto:** `wodis_get_mietkonto(mietvertragId, von?, bis?)` liefert Buchungen mit laufendem Saldo.
Saldo = Soll − Haben: **positiv = Rückstand** des Mieters, **negativ = Guthaben**.

## 4. Aktivitäten (Notizen, wichtige Informationen, Zählernummern, Aufgaben, Termine)

### Ebenen: woran eine Aktivität hängt

Aktivitäten hängen an genau einem **Träger**. In jedem Werkzeug gibt man **genau eine** dieser IDs an:

| Ebene | Parameter | ID kommt aus | Typisch für |
|---|---|---|---|
| Mietvertrag | `mietvertragId` | `wodis_get_einheit` → `aktuellerMietvertrag.id`, `wodis_search_mietvertraege` | alles zum Mieter: Zählernummern des Mieters, Beschwerde, Kündigung, Telefonnotiz |
| Einheit (Wohnung, Verwaltungseinheit/VE) | `einheitId` | `wodis_get_objekt` (Einheiten), `wodis_search_einheiten` | Angaben zur Wohnung, die beim Mieterwechsel bleiben |
| Objekt (Gebäude/Haus) | `objektId` | `wodis_search_objekte(strasse)`, `wodis_get_wirtschaftseinheit` → `objekte` | ein einzelnes Haus (eine Hausnummer): seine Hauptzähler und sein Allgemeinstrom, Hausthemen |
| Wirtschaftseinheit (WE/WIE) | `wirtschaftseinheitId` | `wodis_get_objekt` → `wirtschaftseinheit.id`, `wodis_search_wirtschaftseinheiten` | die ganze WE mit allen ihren Häusern; Zähler, wenn die WE nur ein Haus hat oder der Zähler alle Häuser versorgt |

* Die verfügbaren Arten hängen von der Ebene ab: Mietvertrag und Einheit haben die Mieter-Zählerarten, Objekt und
  WE die Art „Zählernummern Hauptzähler Wasser/Strom/Gas WIE“. Deshalb `wodis_list_aktivitaetstypen` immer mit
  derselben ID aufrufen, an der man anlegen will.
* **Zähler des Mieters**: Die Hinweistexte sagen „auf Mietvertrag und/oder VE erfassen“. Wenn der Benutzer keine
  Ebene nennt, nachfragen oder die bisherige Praxis aus `wodis_list_aktivitaeten` ablesen.

### Wirtschaftseinheit oder Objekt?

Eine Wirtschaftseinheit (Hauptwirtschaftseinheit) kann **mehrere Häuser** umfassen. Beispiel: WE „Beispielstadt,
Musterstraße 32 – 34“ mit Objekt 1 = Hausnummer 32 und Objekt 2 = Hausnummer 34. Jedes Haus kann **eigene Zähler**
haben (eigener Allgemeinstrom, eigener Hauptwasserzähler …). Deshalb vor jedem Hauseintrag die Ebene bestimmen:

1. Vom Haus zur WE: `wodis_get_objekt(objektId)` → `wirtschaftseinheit.id`. Dann
   `wodis_get_wirtschaftseinheit(id)` → `anzahlObjekte` und `objekte` (Nummer, Bezeichnung, Adresse).
2. **Nur ein Objekt** in der WE: an der WE erfassen (`wirtschaftseinheitId`). So sagt es der Hinweistext der
   Zählerart: „in der WIE/dem Objekt (bei mehreren in der WIE)“.
3. **Mehrere Objekte**: Was zu einem Haus gehört (dessen Allgemeinstrom, Hauptwasserzähler, Gaszähler der
   Zentralheizung, Gartenwasser), am **Objekt mit der passenden Hausnummer** erfassen (`objektId`). An der WE nur,
   was wirklich für alle Häuser gilt, z. B. ein gemeinsamer Zähler oder eine gemeinsame Heizung für die ganze Anlage.
4. Im Zweifel den Benutzer fragen und dabei Hausnummer bzw. WE nennen („am Haus Nr. 34 oder an der ganzen WE
   32 – 34?“). In der Bestätigung immer die gewählte Ebene nennen.

Einträge an der WE erscheinen **nicht** bei ihren Objekten (live geprüft). Wer prüft, ob ein Zähler schon
eingetragen ist, fragt deshalb mit `wodis_list_aktivitaeten` das Objekt **und** die WE ab.

### Begriffe

* **Aktivitätsart** (`aktivitaetstyp`): z. B. „StromzählerNummer“ oder „Beschwerde“. Jede Art gehört zu einem
  **Systemtyp**: Notiz, Aufgabe oder Termin. Der Systemtyp bestimmt die Zusatzfelder.
* **Wichtige Informationen**: Notizen mit `alsWichtigAnzeigen: true` erscheinen am Träger oben unter
  „Wichtige Informationen“, alle anderen unter „Aktuell“. Die Zählernummer-Arten stehen dort standardmäßig, eine
  normale Notiz nicht.
* **Merkmale**: Zusatzangaben einer Art, teils mit fester Auswahl, teils Pflicht, teils vorbelegt, teils mit
  **Mehrfachauswahl** (`mehrfach: true`; Werte dann kommagetrennt angeben).

Vor dem Anlegen `wodis_list_aktivitaetstypen` (mit der ID der Ebene) aufrufen. Das zeigt die aktuell eingerichteten
Arten mit Merkmalen, erlaubten Werten, Vorbelegung, vorbelegtem Titel (`bezeichnungVorlage`), Hinweistext
(`beschreibungVorlage`) und ob sie unter „Wichtige Informationen“ erscheinen (`alsWichtigAnzeigen`). Die Tabellen
unten sind der Stand bei Erstellung dieser Anleitung; maßgeblich ist immer die Live-Liste.

### Vorhandene Aktivitäten lesen: `wodis_list_aktivitaeten`

`wodis_list_aktivitaeten(<eine ID>, bereich?, details?, max?)` zeigt, was schon eingetragen ist, wie die Reiter
„Wichtige Informationen“ und „Aktuell“ der Oberfläche. `bereich`: `wichtig`, `aktuell` oder `alle` (Standard).
Mit `details` (Standard `true`) kommen je Eintrag Art, Titel, `text` (z. B. die Zählernummer), `beschreibung`,
Merkmale (z. B. Zählertyp), Termine/Fälligkeit, `erfasst` und `erfasstVon`. Damit beantwortet man Fragen wie
„Welche Gaszählernummer ist beim Mieter hinterlegt?“ und prüft **vor** dem Anlegen, ob es den Eintrag schon gibt.

### Felder von `wodis_create_aktivitaet`

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `mietvertragId` / `einheitId` / `objektId` / `wirtschaftseinheitId` | genau eine | Träger (siehe Ebenen) |
| `aktivitaetstyp` | ja | Name der Art (z. B. `"GaszählerNummer"`) oder deren ID |
| `bezeichnung` | nein* | Titel, wie er in der Liste erscheint. *Standard: vorbelegter Titel der Art (Zählerarten); sonst Pflicht |
| `text` | ja | Inhalt/Notiztext. **Bei Zählernummern: die Zählernummer selbst.** Zeilenumbrüche werden zu Absätzen |
| `beschreibung` | nein | Nur bei Arten mit `beschreibungMoeglich: true`. Ohne Angabe wird wie in der Oberfläche der Hinweistext der Art übernommen |
| `merkmale` | nein* | Objekt `{ "Merkmalname": "Wert" }`. Auswahlwerte exakt wie gelistet. *Pflicht-Merkmale ohne Vorbelegung müssen gesetzt werden |
| `alsWichtigAnzeigen` | nein | Nur Notiz-Arten: `true` = unter „Wichtige Informationen“. Standard je Art (siehe Tabelle) |
| `beginn`, `faellig` | nein | Nur Aufgabe: `YYYY-MM-DD`. Standard aus der Vorlage (heute bzw. in 7 Tagen) |
| `start`, `ende`, `ort` | `start` bei Termin | Nur Termin: `YYYY-MM-DDTHH:mm` (Ortszeit Deutschland). `ende` Standard = `start` |
| `confirm` | ja | `true`, nachdem der Benutzer bestätigt hat |

Antwort: `{ angelegt: true, id, typ, systemtyp, traeger, bezeichnung }`. Die `id` merken, damit ein Fehleintrag mit
`wodis_delete_aktivitaet(id)` wieder entfernt werden kann.

### Aktivitätsarten

Gemeinsame Arten auf **allen Ebenen**: `Notiz`, `Aufgabe`, `Beschwerde`, `Telefonprotokoll`,
`Kündigung durch Mieter`, `Kündigung durch Wohnungsunternehmen`, `Interessenten Unterlagen Mietvertrag`, `Termin`,
`Besichtigungstermin`. Dazu kommen die Zählerarten der jeweiligen Ebene:

| Art (`aktivitaetstyp`) | Ebenen | Titel vorbelegt | Merkmal |
|---|---|---|---|
| `GaszählerNummer` | Mietvertrag, Einheit | „Gaszählernummer Mieter“ | **Zählertyp Gas**: „Gaszähler Mieter“ (vorbelegt) |
| `StromzählerNummer` | Mietvertrag, Einheit | „Stromzählernummer Mieter“ | **Zählertyp Strom**: „Stromzähler Mieter“ (vorbelegt) |
| `KaltWasserzählerNummer` | Mietvertrag, Einheit | „Kaltwasserzählernummer Mieter“ | **Zählertyp Kaltwasser**: „Kaltwasserzähler Mieter“ (vorbelegt) |
| `WarmWasserzählerNummer` | Mietvertrag, Einheit | „Warmwasserzählernummer Mieter“ | Zählertyp Warmwasser: „Warmwasserzähler Mieter“ (**nicht** vorbelegt, bitte setzen) |
| `Zählernummern Hauptzähler Wasser/Strom/Gas WIE` | Objekt, Wirtschaftseinheit | „Zählernummern Hauptzähler Wasser/Strom/Gas“ | Zählertyp WIE (**Mehrfachauswahl**): Stromzähler Allgemeinstrom (vorbelegt), Hauptwasserzähler (kalt), Hauptwasserzähler (warm), Gaszähler (Zentralheizung), Gartenwasser allgemein |

Alle Zählerarten sind Notizen, stehen standardmäßig unter „Wichtige Informationen“ und erlauben eine
`beschreibung`. Pflicht-Merkmale sind **fett**.

Details der gemeinsamen Arten:

| Art (`aktivitaetstyp`) | Systemtyp | Wichtig (Standard) | Merkmale | Zusatzfelder |
|---|---|---|---|---|
| `Notiz` | Notiz | nein | – | – |
| `Aufgabe` | Aufgabe | – | Aufgabenstatus: Nicht begonnen, In Bearbeitung, Wartet auf jemanden anderen, Zurückgestellt, Erledigt, Aufgabe beendet · Kategorie (Freitext) · Aufgabe erledigt (Zahl) | `beginn`, `faellig` |
| `Beschwerde` | Aufgabe | – | Beschwerdegrund: Lärm, Ruhestörung, Umfeld, Sonstiges | `beginn`, `faellig` |
| `Telefonprotokoll` | Aufgabe | – | – | `beginn`, `faellig` |
| `Kündigung durch Mieter` | Aufgabe | – | Kündigungsstatus (Mieter): Kündigung erhalten, Kündigungsdatum gesetzt (beendet Sollstellung), Rücknahme der Kündigung erhalten (Kündigungsdatum entfernt), Wohnungsabnahme erfolgt | `beginn`, `faellig` |
| `Kündigung durch Wohnungsunternehmen` | Aufgabe | – | Kündigungsstatus (Freitext) | `beginn`, `faellig` |
| `Interessenten Unterlagen Mietvertrag` | Aufgabe | – | Unterlagenstatus: angefordert, nicht erforderlich, erbracht | `beginn`, `faellig` |
| `Termin` | Termin | – | Kategorie (Freitext) | `start`, `ende`, `ort` |
| `Besichtigungstermin` | Termin | – | – | `start`, `ende`, `ort` |

Hinweistexte (werden ohne eigene `beschreibung` als Beschreibung übernommen): Mieter-Zählerarten „…nummer auf
Mietvertrag und/oder VE erfassen“, Hauptzähler „In der WIE/dem Objekt (bei mehreren in der WIE) die Zähler für die
Allgemeinbereiche erfassen“, jeweils mit „Beachten: bei Zählertausch ist die neue Zählernummer mit Tauschdatum zu
erfassen.“

Der Server legt nur die Aktivität an und ändert keine Vertragsdaten. Ein Kündigungsdatum zum Beispiel trägt die
Sachbearbeitung weiterhin in der Oberfläche ein.

### Rezepte

**Zählernummer erfassen.** Beispielauftrag: „Trag für Frau Muster in der Beispielstraße 3 die Kaltwasserzählernummer
12345678 ein.“

1. Mietvertrag ermitteln (Abschnitt 3) und mit Adresse und Name bestätigen lassen.
2. Optional `wodis_list_aktivitaetstypen(mietvertragId)` zur Kontrolle von Art und Merkmal.
3. Bestätigen lassen: „Kaltwasserzählernummer 12345678 am Mietvertrag … als wichtige Information anlegen?“
4. Aufruf:

```json
{ "mietvertragId": "<id>", "aktivitaetstyp": "KaltWasserzählerNummer",
  "bezeichnung": "Kaltwasserzählernummer Mieter", "text": "12345678", "confirm": true }
```

Gas und Strom gehen genauso (`GaszählerNummer` / „Gaszählernummer Mieter“, `StromzählerNummer` /
„Stromzählernummer Mieter“). Bei **Warmwasser** das Merkmal mitgeben:
`"merkmale": { "Zählertyp Warmwasser": "Warmwasserzähler Mieter" }`. `bezeichnung` kann bei den Zählerarten
entfallen; dann gilt der vorbelegte Titel. Vorher mit `wodis_list_aktivitaeten(…, bereich: "wichtig")` prüfen, ob
die Nummer schon eingetragen ist.

**Hauptzähler / Allgemeinstrom am Haus erfassen.** Beispielauftrag: „Trag für das Haus Beispielstraße 3 den
Allgemeinstromzähler 99887766 ein.“

1. `wodis_search_objekte(strasse: "Beispielstraße")` → Objekt-ID des Hauses mit der genannten Hausnummer.
2. Ebene bestimmen (siehe „Wirtschaftseinheit oder Objekt?“): `wodis_get_objekt` → `wirtschaftseinheit.id` →
   `wodis_get_wirtschaftseinheit`. Mehrere Objekte in der WE: am Objekt anlegen. Nur dieses eine: an der WE
   (`wirtschaftseinheitId` statt `objektId`). Im Zweifel fragen.
3. `wodis_list_aktivitaeten(…, bereich: "wichtig")` am Objekt und an der WE: Gibt es den Zähler schon?
4. Bestätigen lassen („Allgemeinstromzähler 99887766 am Haus Beispielstraße 3 anlegen?“), dann:

```json
{ "objektId": "<id>", "aktivitaetstyp": "Zählernummern Hauptzähler Wasser/Strom/Gas WIE",
  "text": "99887766", "merkmale": { "Zählertyp WIE": "Stromzähler Allgemeinstrom" }, "confirm": true }
```

Den Zählertyp immer ausdrücklich setzen, auch für Allgemeinstrom: Die Vorbelegung würde sonst bei jedem Hauptzähler
„Stromzähler Allgemeinstrom“ eintragen. Mehrere Zähler: am besten je Zähler ein Eintrag mit genau einem Zählertyp,
dann lässt sich jeder Tausch einzeln nachvollziehen. Mehrere Zählertypen in einem Eintrag sind möglich
(`"Stromzähler Allgemeinstrom, Hauptwasserzähler (kalt)"`), dann im Text je Zeile „Zählertyp: Nummer“.

**Zählertausch.** Eine neue Aktivität derselben Art mit der **neuen** Nummer und dem **Tauschdatum** anlegen, z. B.
`"text": "87654321\nTausch am 01.12.2026, alter Zähler 12345678"`. Den alten Eintrag nicht löschen; er dokumentiert
den früheren Zähler. Zählerstände gehören ebenfalls in den Text, wenn der Benutzer sie nennt.

**Wichtige Information (allgemein).** Zum Beispiel „Mieter nur schriftlich kontaktieren“:

```json
{ "mietvertragId": "<id>", "aktivitaetstyp": "Notiz", "bezeichnung": "Kontakt nur schriftlich",
  "text": "Mieter wünscht Kontakt ausschließlich schriftlich.", "alsWichtigAnzeigen": true, "confirm": true }
```

**Normale Notiz (unter „Aktuell“).** Wie oben, ohne `alsWichtigAnzeigen`.

**Aufgabe / Wiedervorlage:**

```json
{ "mietvertragId": "<id>", "aktivitaetstyp": "Aufgabe", "bezeichnung": "Rauchmelder prüfen lassen",
  "text": "Termin mit Wartungsfirma abstimmen.", "faellig": "2027-01-15",
  "merkmale": { "Aufgabenstatus": "Nicht begonnen" }, "confirm": true }
```

**Beschwerde:** `aktivitaetstyp: "Beschwerde"`, `merkmale: { "Beschwerdegrund": "Lärm" }`, im Text Datum, Uhrzeit,
Beschwerdeführer und Sachverhalt.

**Telefonnotiz:** `aktivitaetstyp: "Telefonprotokoll"`. Im Text stehen Gesprächspartner, Datum und Inhalt.

**Kündigung durch Mieter erhalten:** `aktivitaetstyp: "Kündigung durch Mieter"`,
`merkmale: { "Kündigungsstatus (Mieter)": "Kündigung erhalten" }`. Im Text: Eingangsdatum, gewünschtes Vertragsende.

**Termin / Besichtigung:**

```json
{ "mietvertragId": "<id>", "aktivitaetstyp": "Besichtigungstermin", "bezeichnung": "Wohnungsbesichtigung",
  "text": "Besichtigung mit Interessent.", "start": "2027-01-10T14:00", "ende": "2027-01-10T14:30",
  "ort": "Beispielstraße 3, 2. OG links", "confirm": true }
```

**Fehleintrag entfernen:** `wodis_delete_aktivitaet(aktivitaetId)` zuerst ohne `confirm` (Vorschau: Art, Titel,
erfasst), dann mit `confirm: true`. Funktioniert auf allen Ebenen; die ID liefern `wodis_create_aktivitaet` und
`wodis_list_aktivitaeten`. Danach mit `wodis_list_aktivitaeten` prüfen, dass der Eintrag weg ist.

### Typische Fehlermeldungen

| Meldung | Bedeutung / Abhilfe |
|---|---|
| `Unbekannte Aktivitätsart "…". Möglich: …` | Namen aus der Liste übernehmen (Groß-/Kleinschreibung egal) |
| `Pflicht-Merkmal "…" fehlt.` | Merkmal in `merkmale` setzen |
| `Wert "…" für "…" nicht erlaubt. Möglich: …` | Einen der genannten Werte verwenden |
| `Die Art "…" hat keine Beschreibung – bitte "text" verwenden.` | `beschreibung` weglassen |
| `Für einen Termin ist "start" Pflicht` | `start` angeben |
| `Nicht ausgeführt: Schreiben ist … nicht freigegeben` | Kein Schreibrecht in dieser Datenbank; Benutzer informieren |

Geprüft wird alles, bevor geschrieben wird. Bei diesen Fehlern ist also nichts angelegt.

## 5. Archiv: Dokumente finden, lesen, hochladen, löschen

### Akten und Archive (an Mietverträgen)

Ein Dokument liegt in einem **Archiv** (Dokumentart). Archive sind **Akten** zugeordnet. Live-Liste:
`wodis_list_archive`.

| Akte | Archive |
|---|---|
| Mieterakte | MI-Betriebskostenabrechnung, MI-Mahn/Klagewesen, MI-Mietanpassung, MI-Mietvertrag, MI-Schriftverkehr |
| Technikakte | MI-Schriftverkehr, TA-Modernisierung, TA-Verkehrssicherungspflichten, TA-lfd. Instandhaltung |
| Objekt-Akte | OBJ-Foto Haus, OBJ-Schriftverkehr |
| Vermarktung | V-Energieausweis, V-Foto Haus, V-Fotos Wohnung, V-Grundriss |
| Bau | Bauvertrag |
| Geschäftspartner | Kontakt |
| WIE-Akte | WIE sonstige Dokumente |

Naheliegende Zuordnung (im Zweifel den Benutzer fragen): Mietvertrag und Nachträge → MI-Mietvertrag;
Betriebskostenabrechnung → MI-Betriebskostenabrechnung; Mahnung, Klage → MI-Mahn/Klagewesen; Mieterhöhung →
MI-Mietanpassung; Briefe, E-Mails, Übergabeprotokolle und Sonstiges → MI-Schriftverkehr. Ein Dokument in
MI-Schriftverkehr erscheint in der Mieterakte **und** der Technikakte.

### Dokumente finden: `wodis_list_dokumente(mietvertragId, akte?)`

Liefert je Akte: `id`, `nummer`, `bezeichnung`, `archiv`, `erfasst`, `status`. Ohne `akte` kommen alle Akten mit
Dokumenten. Ein Dokument kann in mehreren Akten auftauchen (gleiche `id`).

### Inhalt lesen: `wodis_get_dokument_inhalt(dokumentId, …)`

| Parameter | Standard | Bedeutung |
|---|---|---|
| `inhalt` | `auto` | `auto`: Text bei PDF/Textdateien, Seitenbilder bei Scans, Bildern und Office-Dateien · `text`: nur Text · `bilder`: Seitenbilder (Bilddateien im Original) · `datei`: nur speichern |
| `speichern` | `true` | Originaldatei lokal ablegen (`WODIS_DOWNLOAD_DIR`, Standard `~/.wodis-mcp/downloads`). Pfad steht in `gespeichertUnter` |
| `vonSeite` | 1 | Erste Seite für Text/Bilder |
| `maxSeiten` | 3 | Seitenbilder pro Aufruf (max. 10). Weitere Seiten mit `vonSeite` |
| `maxZeichen` | 20000 | Text wird danach gekürzt (`textGekuerzt: true`) |

* Gescannte PDFs haben oft keinen Text. Dann kommen bei `auto` automatisch Seitenbilder, die man ansehen und
  auswerten kann (z. B. Unterschrift, Zählerstand auf dem Übergabeprotokoll).
* Die Antwort beginnt mit Metadaten (`nummer`, `bezeichnung`, `archiv`, `akten`, `belegdatum`, `seiten`,
  `hinweise`). Danach folgen Text und/oder Bilder.
* Nur abrufen, was für den Auftrag nötig ist. Wenn kein lokales Ablegen gewünscht ist: `speichern: false`.

### Hochladen: `wodis_archiv_upload` (schreibend)

| Feld | Pflicht | Bedeutung |
|---|---|---|
| `mietvertragId` | ja | Mietvertrag |
| `akte` | ja | z. B. `"Mieterakte"` |
| `archiv` | ja | z. B. `"MI-Schriftverkehr"` |
| `bezeichnung` | ja | Dokumenttitel, z. B. `"Wohnungsübergabeprotokoll"` |
| `belegdatum` | nein | `YYYY-MM-DD`, Standard heute |
| `dateipfad` | eins von beiden | Pfad auf dem Rechner, auf dem der MCP-Server läuft |
| `dateiname` + `dateiBase64` | eins von beiden | Datei als base64, z. B. ein Anhang aus dem Chat |
| `confirm` | ja | nach Bestätigung von Datei, Akte, Archiv und Bezeichnung |

Max. 25 MB. Erlaubt sind PDF, Bilder (jpg, png, tif), Office (doc/x, xls/x), txt, csv, msg und eml. Die Indexwerte
(Vertrag, Objekt, Mieter …) übernimmt der Server aus der Vorlage, wie die Oberfläche. Antwort:
`{ hochgeladen: true, dokumentId, akte, archiv, datei, bytes }`. Die Dokumentnummer zeigt danach
`wodis_list_dokumente`. Dokumente haben eine Aufbewahrungsfrist. Nur echte, vom Benutzer gewollte Dokumente
hochladen.

### Löschen: `wodis_delete_dokument(dokumentId, confirm?)` (schreibend)

Ohne `confirm` zeigt das Werkzeug nur eine Vorschau: Nummer, Bezeichnung, Archiv, Akten, Belegdatum,
`aufbewahrungBis` und `loeschrecht`. Gelöscht wird nur mit `confirm: true` und dem Recht zum Löschen. Das Löschen ist
endgültig, also nur auf ausdrückliche Bitte (z. B. Fehl-Upload).

## 6. Kontakte anlegen

`wodis_check_kontakt_dubletten(name, vorname?)` prüft vorher auf Dubletten. `wodis_create_kontakt(anrede, name,
vorname?, titel?, confirm)` legt eine natürliche Person an. Bei Dubletten wird nicht angelegt, außer der Benutzer
bestätigt das ausdrücklich (`trotzDublette: true`). Kontakte löschen kann der Server nicht.

## 7. Wiederkehrende Zahlungen und SEPA-Mandat

Wiederkehrende Zahlungen sind die laufenden Zahlungen der Hausverwaltung an Kreditoren, z. B. Grundsteuer an die
Stadt, Strom/Gas/Wasser an Versorger, Versicherungen. Jede hat Nummer, Bezeichnung, Status, Mandant, Sachkonto und
Personenkonto (Kreditor).

### Suchen: `wodis_search_wiederkehrende_zahlungen`

| Feld | Bedeutung |
|---|---|
| `text` | Teil der Bezeichnung, z. B. `"Grundsteuer"` oder der Name des Kreditors |
| `wirtschaftseinheitNummer` | WE-Nummer, z. B. `10120` |
| `status` | `Aktiv`, `DeaktivNeuanlage`, `DeaktivSchlussrechnung` (exakt so) |
| `top`, `skip` | Blättern (Standard 20 Treffer) |

* Die WE steht **nur im Text der Bezeichnung** („10120 - Grundsteuer - Stadt …“). Das Feld für die WE-Nummer ist in
  der Liste leer. `wirtschaftseinheitNummer` findet deshalb alle Zahlungen, deren Bezeichnung die Nummer als ganze
  Zahl nennt. Das trifft auch Sammelzahlungen für mehrere WE („10121, 10120, 10122 - …“).
* `text` und `wirtschaftseinheitNummer` lassen sich kombinieren, z. B. WE 10120 und „Grundsteuer“.
* Die Mandantennummer ist nicht die WE-Nummer. Der Mandant steht im Treffer (`mandant`, z. B. „1010 …“).

### Details: `wodis_get_wiederkehrende_zahlung(id)`

Liefert zusätzlich Kundennummer beim Kreditor, Umsatzsteuer, Buchungstext, SEPA-Angaben (`glaeubigerId`,
`mandatsreferenz`, `unterschriftOrt`, `unterschriftDatum`), die Kontierung (Wirtschaftseinheit, ggf. Objekt/Einheit),
`letzteZahlungBetrag` und `letzteZahlungDatum` sowie die `bankzuordnung` (virtuelle IBAN, IBAN, End-to-End-ID).
`betrag`, `intervall` und `ausfuehrungAm` sind oft leer (in einer Stichprobe bei etwa vier von fünf Zahlungen): Dann
zieht der Gläubiger ein, und nur die letzte Zahlung zeigt die Höhe.

### SEPA-Mandat erstellen: `wodis_create_zahlung_schriftverkehr` (schreibend)

Entspricht „Schriftverkehr erstellen“ an der wiederkehrenden Zahlung. Der Lauf erzeugt das Mandat
(Einzugsermächtigung) als Word- und PDF-Datei und legt es laut Vorlage im Archiv ab.

1. Zahlung suchen und mit Nummer, Bezeichnung und Mandant bestätigen lassen.
2. Aufruf **ohne** `confirm`: zeigt Zahlung, gewählte Vorlage und Archiv. Die Vorlage wird nach dem Mandanten der
   Zahlung gewählt (ihr Name beginnt mit der Mandantennummer, z. B. „1010 … Wiederkehrende Zahlungen“). Gibt es
   keine oder mehrere, nennt die Fehlermeldung alle Vorlagen; dann `vorlage` (Nummer oder Name) angeben.
3. Nach Bestätigung mit `confirm: true`. Der Server wartet bis zu 90 Sekunden auf das Ergebnis.

```json
{ "zahlungId": "<id>", "confirm": true }
```

Antwort: `prozessId`, `prozessNummer`, `schritte` (Datendateierstellung, Erstellung, PdfKonvertierung, Archivierung
mit `ok` / `fehlgeschlagen` / `in Bearbeitung`), `archiviert` und `dateien` mit `gespeichertUnter` (lokaler Pfad der
PDF).

* `rueckmeldung: "Fehlerhaft"` heißt nicht, dass kein Dokument entstand. Immer die `schritte` lesen: Ist nur
  „Archivierung“ fehlgeschlagen, ist die PDF fertig und gespeichert, liegt aber **nicht im Archiv**. Das dem
  Benutzer so sagen.
* **Nie zweimal starten.** Bei `fertig: false` mit `wodis_get_schriftverkehr(prozessId, warteSekunden)` nachfragen.
  Jeder Start erzeugt einen neuen Lauf und ein neues Dokument.
* `wodis_get_schriftverkehr(prozessId)` (lesend) holt Status und Dateien eines früheren Laufs noch einmal,
  `formate: ["pdf", "docx"]` speichert auch die Word-Datei.
* Das Mandat wird nur erstellt. Versenden, Unterschreiben und das Aktivieren der Zahlung macht der Benutzer.

**Was im Mandat steht, kommt aus den Stammdaten der Zahlung.** Vor dem Erstellen die Details ansehen und dem
Benutzer sagen, was leer bleiben wird:

| Im Mandat | Feld der Zahlung | Wenn leer |
|---|---|---|
| Termin der ersten Abbuchung | `ausfuehrungAm` | es steht „01.01.0001“ da |
| Rhythmus der Abbuchung | `intervall` (z. B. `Monat` → „Monatlich“) | leer |
| Verwendungszweck | `buchungstext` | leer |
| Kundennummer | `kundenNummer` | leer |
| Gläubiger-ID | `glaeubigerId` | leer |
| IBAN | virtuelle IBAN aus `bankzuordnung` | leer |

* **Buchungsbetrag** blieb in allen geprüften Mandaten leer, auch bei einer Zahlung mit gepflegtem `betrag`. Das
  liegt an der Serienbriefvorlage, nicht am Aufruf. Nicht versprechen, dass der Betrag erscheint.
* Fehlende Angaben lassen sich nicht beim Erstellen mitgeben. Der Benutzer pflegt sie an der Zahlung in der
  Oberfläche und lässt das Mandat danach neu erstellen.
* **Archivierung:** In unserem Mandanten scheitert der Schritt „Archivierung“ derzeit bei allen Läufen, auch bei
  denen aus der Oberfläche. Damit rechnen: Das Mandat hängt dann nur am Lauf und liegt als PDF lokal. Soll es in
  eine Akte, lädt man es von Hand oder mit `wodis_archiv_upload` hoch (nur wenn der Benutzer das möchte).

**Mehrere Mandate (z. B. aus einer Liste mit Kassenzeichen):**

1. Je Zeile die Zahlung suchen (WE-Nummer plus Text wie „Grundsteuer“) und über die `kundenNummer` in den Details
   mit dem Kassenzeichen der Liste abgleichen. Eine WE hat oft mehrere Zahlungen an denselben Empfänger; nur
   eindeutige Treffer nehmen, den Rest dem Benutzer zeigen.
2. Die Auswahl als Tabelle (WE, Nummer, Empfänger, Kundennummer) bestätigen lassen.
3. Nacheinander erstellen, **ein Aufruf je Zahlung**, jeweils das Ergebnis abwarten. Schon erstellte Mandate nicht
   noch einmal starten, auch nicht „zur Sicherheit“.
4. Der Server fügt PDFs nicht zusammen. Wünscht der Benutzer eine Sammeldatei, die gespeicherten PDFs
   (`gespeichertUnter`) mit eigenen Mitteln verbinden. Jedes Mandat hat eine leere zweite Seite aus der Vorlage.

## 8. Was (noch) nicht geht

* Aktivitäten oder Dokumente **ändern**. Stattdessen einen neuen Eintrag anlegen oder den alten löschen und neu
  anlegen, nach Rückfrage.
* Aktivitäten an Kontakten; Archiv-Uploads an anderen Trägern als Mietverträgen. Andere Systemtypen als Notiz,
  Aufgabe und Termin.
* Vertragsdaten ändern (Miete, Kündigungsdatum, Kaution …), Buchungen, Mahnungen.
* Wiederkehrende Zahlungen anlegen, ändern oder aktivieren; Zahlungsläufe und Zahlungsstapel.

Wünscht der Benutzer so etwas, sagen, dass es (noch) nicht geht, statt es auf anderem Weg zu versuchen.

## 9. Updates

`wodis_server_info(checkForUpdates: true)` zeigt neue Versionen. Aktualisieren: im Installationsordner
`npm run self-update` (oder `wodis_self_update`, falls freigeschaltet, nur nach Rückfrage), danach den MCP-Server neu
starten. Die Anmeldung bleibt erhalten. Diese Anleitung liegt im
Repository unter `skills/immo-erp/SKILL.md` und wird mit aktualisiert.
