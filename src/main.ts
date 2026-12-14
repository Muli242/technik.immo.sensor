import { bootstrapApplication } from '@angular/platform-browser';
import { appConfig } from './app/app.config';
import { AppComponent } from './app/app.component';
import { isNative } from './app/ble-native';
import { migrateLegacy } from './app/migrate';

// Daten der Vorversion (Sensor = Raum) einmalig auf Räume und Geräte umstellen, bevor die App sie liest.
migrateLegacy();

bootstrapApplication(AppComponent, appConfig).catch((err) => console.error(err));

// Die App soll sich wie eine App verhalten: kein Kontextmenü, kein Markieren, kein Ziehen.
// Eingabefelder (Einstellungen) bleiben bedienbar.
function isField(target: EventTarget | null): boolean {
  return target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement;
}
document.addEventListener('contextmenu', (e) => {
  if (!isField(e.target)) e.preventDefault();
});
document.addEventListener('selectstart', (e) => {
  if (!isField(e.target)) e.preventDefault();
});
document.addEventListener('dragstart', (e) => e.preventDefault());

// In der nativen App stecken alle Dateien im Paket, dort braucht es keinen Service Worker.
if (!isNative && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {
      /* Offline-Betrieb ist optional */
    });
  });
}
