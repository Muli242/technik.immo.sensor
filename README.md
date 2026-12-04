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

## Lokal entwickeln

```
npm install
npm start
```

`sensortest.html` (im Ordner `public`) ist die einfache Testseite zum Prüfen der Rohdaten.
