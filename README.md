# StreamTV

IPTV-Player für Fire TV / Android TV im Apple-Stil (WebView-App, Oberfläche liegt lokal in `app/src/main/assets`). Komplett per Fernbedienung bedienbar.

## Funktionen

**Live-TV**
- M3U-Playlists und Xtream-Codes-Zugänge, Kategorien, Suche, Favoriten
- HLS (hls.js) und MPEG-TS (mpegts.js) gebündelt, automatischer Wechsel bei Problemen
- **EPG:** laufende Sendung auf jeder Senderkachel; im Player „Jetzt / Danach“ mit Uhrzeit und Fortschritt (Xtream `get_short_epg`, gecacht)
- **Senderliste im Player:** ◀ öffnet die Sender der aktuellen Kategorie samt EPG; ▲▼ wählen, OK umschalten
- **Auto-Reconnect:** bricht ein Stream ab oder hängt, verbindet die App still neu (1–30 s Pause, max. 6 Versuche); Serien/Filme laufen an derselben Stelle weiter
- **Kategorien ausblenden:** Einstellungen → Inhalte; Schnellauswahl nach Sprache/Land (z. B. alle „AR |“-Kategorien), wirkt auf Live-TV, Serien, Filme und Suche

**Serien & Filme vom Anbieter**
- **Reiter:** Start · Live-TV · Serien · Filme · Sport · Suche · Einstellungen; jeder Inhalt hat genau einen Platz, ◀ ▶ in der Leiste wechselt den Reiter sofort
- **Reiter „Serien“ / „Filme“:** oben TMDB-Empfehlungen (nur Titel, die dein Anbieter hat), darunter der komplette Xtream-Katalog (Serien bzw. VOD) mit Covern und Kategorie-Chips; auch große Kataloge (20.000+) laufen flüssig
- **Collections:** Filmreihen (TMDB `belongs_to_collection`), Studios wie Marvel, Star Wars, Pixar (TMDB-Firma/Stichwort) und eigene Sammlungen (Einstellungen → Collections, Suchbegriffe im Titel) – automatisch aus dem eigenen Xtream-Katalog, nur vorhandene Titel, ab 2 Titeln sichtbar. Startseite: Studio-Kacheln und Reihe „Collections“; Collection-Seite mit Sortierung „Chronologisch / Erscheinungsjahr“ und „gesehen“-Haken; Detailseite verlinkt „Teil der Collection …“. TMDB-Ergebnisse liegen in IndexedDB (Reihen 14 Tage, Studios 7 Tage); der restliche Katalog wird pro Start in Paketen von höchstens 400 Filmen geprüft
- **Suche:** eine Suche für Sender, Serien und Filme des Anbieters
- **Weiterschauen:** angefangene Folgen und Filme ganz oben auf der Startseite, OK setzt direkt fort (≡ entfernt einen Eintrag)
- **Intro, Rückblick, Abspann überspringen:** Reihenfolge: Kapitelmarken im Stream (Browser-Player) → exakte Zeiten aus [TheIntroDB](https://theintrodb.org) → selbst gemerktes Intro-Ende („Intro-Ende merken“ im Player oder Taste I, gilt für alle Folgen der Serie, wird mit dem Konto synchronisiert) → aus dem Spulverhalten gelernt → einstellbarer Sprung (Standard +85 s). Im Player-Zahnrad: Intro, Rückblick und Abspann/Nächste Folge je Aus/Anzeigen/Automatisch, Button-Timeout, Sprungweite. Bedienung: OK oder ▶ auf dem Button, Taste S. Im Abspann „Nächste Folge ▶“
- **Tonspur & Untertitel:** ≡ im Player (HLS); für MKV/MP4 „In anderem Player öffnen“ (z. B. VLC) mit aktueller Position

**Sport**
- **Reiter „Sport“:** kommende Live-Events – Bundesliga, 2. und 3. Liga, DFB-Pokal, Champions League, WM/EM (OpenLigaDB, TheSportsDB) sowie Formel 1 (Jolpica), MotoGP und DTM; Reihen „Jetzt live“, „Heute“, „Morgen“ …, Chips zum Filtern
- Detailansicht mit passenden Sendern aus der eigenen Liste (Sendername + EPG), OK startet die Wiedergabe
- **Vormerken** (≡ oder Button): 5 Min. vor Beginn erscheint ein Hinweis, OK schaltet direkt um

**Bildschirmschoner**
- Nach 2/5/10 Min. ohne Eingabe (nicht während der Wiedergabe) wechselnde Serien-Plakate in groß mit Uhr; jede Taste beendet ihn

**Empfehlungen & Watchlist**
- Serien- und Film-Empfehlungen (TMDB), persönlich mit dem Serien-Watchlist-Konto
- **Reiter „Watchlist“** (ersetzt die frühere Seite „Als Nächstes“): Liste nach Status (Am Schauen / Geplant / Gesehen / Abgebrochen), in der Detailansicht Status, Bewertung (halbe Sterne), Notiz, Folgen abhaken, „Als Nächstes gucken“ und „Kein Interesse“ – gleiche Daten im Watchlist-Konto. Direktlink: `…/StreamTV/#watchlist`
- **Watchlist-Sync:** ab 90 % gesehen wird die Folge im Watchlist-Konto eingetragen (Status „watching“, nach der letzten Folge „done“); offline wird nachgetragen

**Design (V3 „Abyss“)**
- Fast schwarz und monochrom, Frosted Glass auf Kopfleiste, Menüs, Dialogen und Player-Leiste, Schrift Inter, weiche Bewegungen; Fokus = helle Fläche (gut per Fernbedienung). Angelehnt an das MIT-Theme [Abyss](https://github.com/AumGupta/abyss-jellyfin), eigene Umsetzung (siehe `THIRD_PARTY_NOTICES.md`)
- Akzentfarbe wählbar: Weiß (Standard), Eisblau, Mint, Rosé, Gold. Alle Werte als CSS-Variablen oben in `style.css` (`--accent`, `--radius`, `--glass-tint`, `--blur`, `--ease` …)
- Detailseiten mit Plakat links, Logo, Besetzung als runde Porträts und Folgen als breite Zeilen mit „Gesehen“-Häkchen
- Player (Serien & Filme): schwebende Glas-Leiste mit Zeit, Restzeit, „Endet um …“ und Strichen für Intro/Rückblick/Abspann auf der Zeitleiste
- Auf dem Fernseher (App) ohne Unschärfe-Effekt (feste Grauflächen) – flüssig auch auf älteren Fire-TV-Sticks
- Ältere Versionen: jede Version liegt als Release mit APK auf GitHub (z. B. `v1.0.79` = Design „Nebula“)
- **Startseiten-Leiste (Karussell):** große Titel-Leiste mit Hintergrundbild, Logo/Titel, Jahr, Bewertung, Genres, Beschreibung, „Jetzt ansehen“ / „Mehr Infos“; wechselt alle 8 s (pausiert bei Maus/Fokus), Wischen, Pfeile, Punkte. Quelle: Mischung (Top-Titel + zufällig aus dem eigenen Katalog), Top-Titel, Zufällig oder Favoriten; Filter nach Kategorie, Genre, Jahr. Zahnrad: Einstellungen pro Gerät, „Für alle Geräte übernehmen“ (Konto) und Sperre (freigeben unter Einstellungen → Darstellung). Trailer optional, nur im Browser
- Menüpunkte (Serien, Filme, Sport, Live-TV) unter Einstellungen → Darstellung ausblendbar; Detailseiten zeigen die Besetzung als runde Porträts

**Sonstiges**
- ProtonVPN-Anbindung (Autostart, „nur mit VPN abspielen“)
- **App-Update:** prüft höchstens alle 12 h die neueste GitHub-Version; unter „Einstellungen → App-Update“ lässt sie sich direkt in der App laden und installieren (einmalig „Unbekannte Apps installieren“ erlauben), alternativ per ADB

## Konto (alle Geräte)

Beim ersten Start fragt jedes Gerät (TV, iPad, Laptop) nach **Benutzername und Passwort**; danach bleibt es angemeldet.
Neues Konto: „Neues Konto erstellen“ + Einladungscode (Supabase-Funktion `gate`, im Code steht nur der SHA-256 des Codes).

**Schutz gegen Passwort-Raten:** Die Anmeldung läuft über die Funktion `gate`. Nach 5 falschen Passwörtern ist der Benutzername 15 Min. gesperrt, jede weitere Sperre doppelt so lang (max. 24 Std.); nach 24 Std. ohne Fehlversuch beginnt die Zählung neu. Gezählt wird serverseitig (Tabelle `login_attempts`, Migration in `supabase/migrations`), auch für Namen, die es nicht gibt. Supabase speichert intern nur HMAC(Pepper, Passwort), der Pepper liegt im Datenbank-Vault (`login_pepper`) – direktes Raten bei Supabase Auth bringt deshalb nichts. Ältere Konten werden bei der nächsten Anmeldung automatisch umgestellt.

Im Konto liegen:
- Weiterschauen (Folge + Sekunde), Favoriten, Zuletzt gesehen, Einstellungen … (Tabelle `store`, nur für das eigene Konto lesbar)
- **Quellen samt Xtream-Zugangsdaten und der Watchlist-Zugang – Ende-zu-Ende-verschlüsselt** (AES-GCM 256, Schlüssel per PBKDF2 aus dem Konto-Passwort). Der Server speichert nur Chiffretext.

Auf einem neuen Gerät reicht also die Anmeldung: Quellen werden geladen, die Watchlist meldet sich an, Fortschritt ist da.
„Abmelden“ (Einstellungen → Konto) entfernt alle StreamTV-Daten vom Gerät; im Konto bleibt alles erhalten.

## Web-Version (iPad, Laptop)

Dieselbe Oberfläche läuft als Web-App unter **https://oventa-cmd.github.io/StreamTV/** (jeder Push auf `main` aktualisiert sie, Workflow `pages.yml`).

1. Seite öffnen (iPad: Safari → Teilen → **„Zum Home-Bildschirm“**, dann startet sie wie eine App im Vollbild)
2. Mit dem Konto anmelden – fertig (Quellen, Watchlist und Fortschritt kommen aus dem Konto)

Die Seite ist neutral gehalten (Titel/App-Name „Portal“, neutrales Symbol, `noindex` für Suchmaschinen, vor der Anmeldung nur ein schlichtes Login).

**Technik:** Xtream-API, EPG und M3U-Listen laufen über die Supabase-Funktion `relay` (Quelltext in `supabase/functions/relay`), weil Browser sie sonst blockieren (CORS, IPTV-Kennung). Nur angemeldete Konten dürfen sie nutzen; Videos laufen **nicht** darüber, sondern direkt vom Anbieter. Safari spielt HLS mit dem eingebauten Player; Live-Sender werden im Browser automatisch als `.m3u8` abgerufen.

**Datenschutz:** Die Anbieter-Adresse mit Benutzer/Passwort geht nur im verschlüsselten Inhalt an den Proxy (nie in der URL, keine Logs). Optional unter Einstellungen → Datenschutz: **PIN-Schutz** – alle StreamTV-Daten des Geräts (Zugang, Kanäle, Watchlist-Sitzung, Fortschritt) liegen dann nur verschlüsselt vor (gzip + AES-GCM 256, Schlüssel per PBKDF2-SHA256 aus der PIN, 600.000 Runden). Entsperrt nur im Sitzungsspeicher; sperrt beim Schließen und nach 15 Min. im Hintergrund. Gilt für TV-App und Web gleichermaßen. Je länger die PIN, desto sicherer.

**MKV im Browser:** Safari kann kein MKV. Die App fragt dann automatisch dieselbe Folge als HLS (`.m3u8`) bzw. MP4 beim Anbieter an; gibt es keine, erscheinen „In VLC öffnen“ / „In Infuse öffnen“ (iPad) bzw. „Link für VLC kopieren“ (Laptop).

**http-Anbieter im Browser (Chrome/Edge):** Die Web-App läuft über https; Streams über http blockiert der Browser („Mixed Content“). Die App versucht deshalb automatisch dieselbe Adresse über https (Port aus `server_info.https_port` des Anbieters) und merkt sich pro Anbieter, welche Variante lief. Bietet der Anbieter kein https: in Chrome Schloss-Symbol → Website-Einstellungen → „Unsichere Inhalte“ → Zulassen, Seite neu laden.

**Grenzen im Browser:** Kein Systemplayer, keine VPN-Steuerung, kein App-Update. Sperrt der Anbieter Browser-Wiedergabe, hilft nur die TV-App.

## Windows-App (PC)

Dieselbe Oberfläche als eigenständige Windows-App (Electron, Quelltext in `desktop/`). Download:

- **Installieren:** https://github.com/Oventa-cmd/StreamTV/releases/download/desktop/StreamTV-Setup.exe
- **Ohne Installation:** https://github.com/Oventa-cmd/StreamTV/releases/download/desktop/StreamTV-Portable.exe

Windows warnt beim ersten Start evtl. („Der Computer wurde durch Windows geschützt“), weil die App nicht signiert ist: **Weitere Informationen → Trotzdem ausführen**. Danach einmal mit dem Konto anmelden.

Vorteile gegenüber Chrome:
- http-Streams laufen ohne „Unsichere Inhalte zulassen“ (kein Mixed-Content-Block); Anbieter-Abfragen gehen direkt statt über den Proxy (Proxy nur als Rückfall).
- **Serien & Filme laufen über ein eingebautes ffmpeg** (wie der native Player auf dem TV): auch MKV, Dolby-Ton (AC3/EAC3, wird zu AAC) und Anbieter, bei denen Chrome endlos „Puffern“ zeigt. Spulen startet ffmpeg an der neuen Stelle; HEVC wird umgewandelt, wenn die Grafikkarte es nicht kann.
- UHD/HEVC oder MKV, die der eingebaute Player nicht kann: Button **„In VLC abspielen“** startet den installierten VLC direkt (ohne VLC wie bisher automatisch die FHD-Variante).
- Eigenes Fenster, F11 Vollbild, Fenstergröße wird gemerkt.

Die App lädt die Oberfläche live von GitHub Pages – jede neue Web-Version ist sofort drin. Eine neue `.exe` baut der Workflow `desktop.yml` nur bei Änderungen in `desktop/` (Release „desktop“).

## Watchlist-Konto vom PC übertragen

`tools/Watchlist-Anmelden.bat` doppelklicken (ADB nötig): fragt IP, E-Mail und Passwort ab und meldet StreamTV **und** den TV-Launcher an. Das Passwort wird auf dem Fire TV nicht gespeichert, nur die Sitzung.

## Verbindung zum TV-Launcher

- Deep Links: `streamtv://resume/<Folge>`, `streamtv://title/tv/<TMDB-ID>?play=1[&s=2&e=5]`, `streamtv://title/movie/<ID>?play=1`, `streamtv://sport`
- „Weiterschauen“ für den Launcher: ContentProvider `content://de.oventa.streamtv.continue/items` (nur lesen, nur für `de.oventa.tvlauncher`)

## Bedienung im Player

| Taste | Live-TV | Serie / Film |
|---|---|---|
| ▲▼ | Sender wechseln | Folge wechseln |
| ◀ | Senderliste | 10 s zurück |
| ▶ | – | 10 s vor |
| OK | Pause / Skip-Button | Pause / Skip-Button |
| ≡ | Optionen (Ton, Untertitel, Favorit) | Optionen (Ton, Untertitel, anderer Player) |
| Zurück | Liste/Menü schließen, dann Player | wie Live-TV |

## Build

Jeder Push auf `main` baut per GitHub Actions eine APK und veröffentlicht sie als Release (`v1.0.<Run-Nummer>`).

## Installation auf dem Fire TV

Downloader-App öffnen und diese URL eingeben:

```
https://github.com/Oventa-cmd/StreamTV/releases/latest/download/StreamTV.apk
```

Oder per ADB vom PC:

```
curl -L -o StreamTV.apk https://github.com/Oventa-cmd/StreamTV/releases/latest/download/StreamTV.apk
adb connect <IP-des-Fire-TV>:5555
adb install -r StreamTV.apk
```

## Umzug auf einen neuen Fernseher (z. B. Google TV / TCL)

`tools/Umzug-auf-neuen-TV.bat` doppelklicken. Das Skript
1. sichert die StreamTV-Daten vom Fire TV (Quellen, Kanäle, Favoriten, Einstellungen, **Weiterschauen-Fortschritt**, Intro-Marken, Watchlist-Konto) nach `streamtv-backup-<Datum>.json`,
2. lädt die neuesten APKs von StreamTV und TV-Launcher,
3. installiert beide auf dem neuen TV und richtet Home-Dienst und Rechte des Launchers ein,
4. spielt die Sicherung ein (Fortschritt wird zusammengeführt, neuerer Stand gewinnt).

Manuell:
```
adb shell am start -n de.oventa.streamtv/.MainActivity --es backup export
adb pull /sdcard/Android/data/de.oventa.streamtv/files/streamtv-backup.json
adb push streamtv-backup.json /sdcard/Android/data/de.oventa.streamtv/files/
adb shell am start -n de.oventa.streamtv/.MainActivity --es backup import
```

## Cloud-Sync über das Konto

Mit angemeldetem Konto gleicht StreamTV automatisch ab (Tabelle `store`, nur für das eigene Konto lesbar): Weiterschauen-Fortschritt, Favoriten, Zuletzt gesehen, Einstellungen (außer „Effekte reduzieren“, VPN- und Player-Einstellungen), gelernte Intro-Marken, Tonspur-Wahl und Sport-Erinnerungen.
Quellen und Zugänge laufen separat und Ende-zu-Ende-verschlüsselt (siehe „Konto“); Kanallisten lädt jedes Gerät selbst. Server, Benutzer und Passwort in Stream-Adressen werden vor dem Hochladen durch Platzhalter ersetzt und auf dem anderen Gerät mit dessen eigenem Zugang wieder eingesetzt.
Abgleich beim Start, beim Zurückkehren in die App, nach Änderungen (20 s verzögert) und beim Verlassen der App.

## Claude-Suche & Spracheingabe

In der Suche: **🎤 Sprechen** (Google-Spracherkennung des TVs) oder **✨ Claude** (getippter Text). Claude versteht freie Anfragen („was Düsteres wie Dark“, „Bundesliga live“) und liefert Titel, die StreamTV im Katalog deines Anbieters sucht.
Läuft über die Supabase-Funktion `smart-search` (Quelltext in `supabase/functions/smart-search`). Der Anthropic-Schlüssel liegt nur als Secret `ANTHROPIC_API_KEY` im Supabase-Projekt. Optional `CLAUDE_MODEL` (Standard `claude-haiku-5-5`).
Deep Link: `streamtv://search?q=<Text>&ai=1` bzw. `streamtv://search?voice=1`.
