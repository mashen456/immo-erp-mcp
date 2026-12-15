# Changelog

Neue Einträge oben. Nach jedem Update den MCP-Server neu starten. Die Login-Sitzung bleibt erhalten,
sofern ein Eintrag nichts anderes sagt.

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
