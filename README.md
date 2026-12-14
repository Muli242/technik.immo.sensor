# Room Control

PWA (Angular 18) für SwitchBot Indoor/Outdoor Thermo-Hygrometer (W3400010).
Zeigt Temperatur, Luftfeuchtigkeit, Batterie, Signalstärke und Firmware-Version per Web Bluetooth.

## Veröffentlichen (GitHub Pages)

1. Inhalt dieses Ordners in das Repository kopieren (Wurzelordner), committen und pushen.
2. In GitHub unter Settings, Pages, Source auf **GitHub Actions** stellen.
3. Der Workflow baut die App bei jedem Push nach `main` und veröffentlicht sie.

Die Basis-Adresse und die Update-Adressen werden beim Bauen aus dem Repository-Namen gebildet (`GITHUB_REPOSITORY`). Das Repository kann also umbenannt werden, ohne Code zu ändern.

## Nutzung (Android, Chrome)

1. Seite öffnen, "Sensor hinzufügen" tippen, Sensor auswählen.
2. Chrome-Menü, "App installieren" bzw. "Zum Startbildschirm hinzufügen".
3. Falls eine Meldung zu Bluetooth-Paketen erscheint: in Chrome unter `chrome://flags` die Option
   "Experimental Web Platform features" aktivieren.

## Gemerkte Sensoren

Die App erkennt jeden Sensor an seiner MAC-Adresse (die ersten 6 Bytes der Hersteller-Daten im Bluetooth-Paket)
und speichert MAC, Name, Version und letzte Chrome-Geräte-ID. Beim Start erscheinen alle gemerkten Sensoren sofort.
Chrome vergibt die Geräte-ID selbst und kann sie ändern; über die MAC wird der Sensor trotzdem wiedererkannt.
Findet Chrome einen Sensor beim Start nicht selbst, zeigt die Übersicht einen Button "Verbinden"
(der Auswahldialog zeigt dann nur diesen einen Sensor).

## Neu in 0.4

- **Automatisches Koppeln:** Beim Start, beim Aktualisieren der Seite, beim Zurückkehren in die App und alle 20 Sekunden (solange der gewählte Sensor fehlt) sucht die App die gemerkten Sensoren per Bluetooth. Der gewählte Sensor kommt zuerst. Voraussetzung: In chrome://flags müssen "Use the new permissions backend for Web Bluetooth" und "Experimental Web Platform features" aktiv sein (Einstellungen → Automatisches Koppeln zeigt den Status). Sonst bleibt der Button "Verbinden".
- **Update-Hinweis:** Die App vergleicht ihre Build-Kennung mit `version.json` auf dem Server (beim Start, alle 15 Minuten, beim Zurückkehren) und zeigt oben "Neue Version verfügbar". Das funktioniert nur für Builds aus dem GitHub-Workflow. Zusätzlich: Einstellungen → App → "Nach Update suchen".
- **App-Verhalten:** Kein Markieren, kein Kopier-/Auswählen-Menü, kein Zoomen, keine Lang-Druck-Menüs (Eingabefelder ausgenommen).
- **Wischen:** Auf der Übersicht nach links wischen = nächster Sensor, nach rechts = voriger (am Ende von vorn). Der Sensor wird angezeigt und die Kopplung automatisch versucht.

## Android-App (APK) – ab 0.5

Dieselbe Oberfläche läuft zusätzlich als native App (Capacitor). Sie sucht Sensoren selbst per Bluetooth, ganz ohne Chrome-Flags und ohne Auswahldialog.

- Der GitHub-Workflow baut bei jedem Push zusätzlich die APK und legt sie unter **Releases → latest → RoomControl.apk** ab:
  https://github.com/Muli242/technik.immo.sensor/releases/latest/download/RoomControl.apk
- Auf dem Handy herunterladen und installieren (Android fragt einmal nach "Unbekannte Apps installieren"). Beim ersten Start "Geräte in der Nähe" erlauben.
- Sensoren hinzufügen: "+" zeigt alle Thermo-Hygrometer in Reichweite, antippen übernimmt sie.
- Updates: Die App meldet "Neue Version verfügbar"; "Aktualisieren" lädt die neue APK, die man über die alte installiert (gleiche Signatur, Daten bleiben erhalten).
- Der Schlüssel zum Signieren liegt in `android-signing/`. Er ist nur für diese private App gedacht; wer ihn hat, kann Updates signieren.
- Statusleiste: Die Symbole (Uhrzeit, Akku …) bleiben hell auf dem dunklen App-Hintergrund (`SystemBars.style = DARK` in `capacitor.config.json`).
- Dropdown "Alle" (ab zwei Sensoren): zeigt alle Geräte in einer Tabelle; Teil der Wisch-Reihenfolge.
- **Audio (ab 0.7):** Pro Raum lässt sich ein Linn-Streamer (UPnP, OpenHome oder UPnP AV) eintragen: Stift neben dem Raumnamen → "Audio-Gerät (IP-Adresse)" → "Verbindung testen". Die Raum-Seite zeigt dann Play/Pause, Stopp, Weiter, Zurück, Lauter und Leiser; ein Tipp auf "Details" öffnet Titel, Interpret, Album und Fortschritt. Der Sensor hat ebenfalls eine Detailseite (Ringe, Batterie, Signal, Version, Verlauf). Zurück per Pfeil oder Android-Zurück-Geste.
- Die Netzwerkbrücke für UPnP steht in `native/UpnpPlugin.java` (SSDP-Suche und HTTP-Aufrufe) und wird beim Bauen eingefügt. Statt der IP kann auch die komplette Adresse der Gerätebeschreibung (http://…/…xml) eingetragen werden.
- Der Ordner `android/` wird beim Bauen erzeugt (`scripts/prepare-android.py`) und gehört nicht ins Repository.

## Lokal entwickeln

```
npm install
npm start
```

`sensortest.html` (im Ordner `public`) ist die einfache Testseite zum Prüfen der Rohdaten.
- **Neu in 0.8 (Audio):**
  - Audio-Gerät bearbeiten/entfernen: Auf der Audio-Karte (bei Fehler) und auf der Audio-Detailseite gibt es "Bearbeiten"; im Dialog lässt sich die IP ändern, "Verbindung testen" und "Audio-Gerät entfernen" nutzen.
  - Radio (z. B. Airable): der aktuelle Titel steht groß, der Sendername darunter (aus OpenHome "Metatext"). Unter "Technische Details" stehen die Rohdaten zur Fehlersuche.
  - Lautstärke: Auswahlliste "Lautstärke 15/20/25/30/35" zwischen Leiser und Lauter; auf der Detailseite zusätzlich ein Regler (0–100). Die fünf Werte sind unter Einstellungen → "Lautstärke-Vorgaben" änderbar.

- **Neu in 0.9 (Room Control):**
  - Die App heißt jetzt "Room Control". Paketname (`de.muli242.raumklima`), Signatur und gespeicherte Daten bleiben gleich, die neue APK aktualisiert die bisherige App. Die APK liegt als `RoomControl.apk` im Release (zusätzlich als Kopie `Raumklima.apk` für ältere Installationen).
  - Repository umbenennen: In GitHub unter Settings → Repository name ändern, dann einmal neu bauen lassen und die neue APK installieren (die Update-Adressen in älteren Versionen zeigen auf den alten Namen).
  - Audio: Quelle wählen, Standby, Stumm, Spulen (Regler auf der Detailseite), Zufall und Wiederholen, Radio-Favoriten (Detailseite). Was das Gerät nicht kennt, wird nicht angezeigt.
  - Einstellungen → "Sichern und Wiederherstellen": alle Einstellungen als Text exportieren (kopieren oder teilen) und wieder importieren (einfügen oder Datei wählen). Der Verlauf kann optional mitgesichert werden.
- **Neu in 0.10 (Samsung-TV):**
  - TV je Raum: IP-Adresse und MAC-Adresse im Raum-Dialog eintragen, "Verbinden und koppeln" tippen und beim ersten Mal am Fernseher "Zugriff erlauben" bestätigen. Das Token wird gespeichert (und mit der Sicherung exportiert).
  - Karte auf der Raum-Seite: Ein/Aus, Leiser, Stumm, Lauter, Programm +/-, Auswahl der Favoriten. Detailseite: Programmnummer eingeben (Ziffernblock), 10 frei belegbare Favoriten (Name und Nummer), Fernbedienung, Apps.
  - Technik: WebSocket (wss, Port 8002) über das native Modul `native/TvPlugin.java` und `native/TvSocket.java` (kein Fremdcode); Ein/Aus-Zustand per `http://<ip>:8001/api/v2/`; Einschalten per Wake-on-LAN.

## Neu in 0.11 (Räume und Geräte)

- **Raum als übergeordnetes Element**: Name, interne Id, Bild und Geräte. Die Raum-Ansicht zeigt Klima, Audio und TV nur mit den wichtigsten Funktionen; Bearbeiten, Verbinden und Koppeln gibt es dort nicht mehr.
- **Geräte** (Sensor, Linn-Audio, Samsung-TV) werden einmal angelegt und können mehreren Räumen zugeordnet werden. Pro Raum gibt es je Typ höchstens ein Gerät.
- **Einstellungen**: Hier werden Räume (Name, Bild, Reihenfolge, Geräte) und Geräte (Sensoren, Audio mit Verbindungstest, Fernseher mit Kopplung und 10 Favoriten) verwaltet.
- Die Tabelle "Alle Räume" entfällt.
- **Migration**: Beim ersten Start wird aus jedem bisherigen Sensor ein Raum mit seinem Audio-Gerät und Fernseher.
- **Umlaute** bei Export und Import: Der Export enthält nur ASCII (Umlaute als \uXXXX), der Import erkennt UTF-8, UTF-16 und Windows-ANSI und repariert falsch gelesene Umlaute. Raumbilder lassen sich optional mitsichern.
