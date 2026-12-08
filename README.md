# Raumklima-App

PWA (Angular 18) für SwitchBot Indoor/Outdoor Thermo-Hygrometer (W3400010).
Zeigt Temperatur, Luftfeuchtigkeit, Batterie, Signalstärke und Firmware-Version per Web Bluetooth.

## Veröffentlichen (GitHub Pages)

1. Inhalt dieses Ordners in das Repository kopieren (Wurzelordner), committen und pushen.
2. In GitHub unter Settings, Pages, Source auf **GitHub Actions** stellen.
3. Der Workflow baut die App bei jedem Push nach `main` und veröffentlicht sie.

Die Basis-Adresse steht in `package.json` (Skript `build`, `--base-href`). Bei einem anderen Repository-Namen dort anpassen.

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

## Lokal entwickeln

```
npm install
npm start
```

`sensortest.html` (im Ordner `public`) ist die einfache Testseite zum Prüfen der Rohdaten.
