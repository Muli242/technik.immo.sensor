import { Injectable, signal } from '@angular/core';
import { isNative } from './ble-native';
import { BUILD_ID, REPO } from './build-info';

/** Veröffentlichungsadresse der Web-App (für den Versionsvergleich der nativen App) und Download der APK. */
const [OWNER, NAME] = REPO.startsWith('__') ? ['Muli242', 'technik.immo.sensor'] : REPO.split('/');
const WEB_VERSION_URL = `https://${OWNER.toLowerCase()}.github.io/${NAME}/version.json`;
const APK_URL = `https://github.com/${OWNER}/${NAME}/releases/latest/download/RoomControl.apk`;

const CHECK_EVERY_MS = 15 * 60 * 1000;

/**
 * Erkennt neue App-Versionen: Beim Veröffentlichen liegt neben der App eine Datei version.json mit der
 * Kennung des aktuellen Builds. Weicht sie von der Kennung dieser laufenden App ab, ist ein Update da.
 */
@Injectable({ providedIn: 'root' })
export class UpdateService {
  readonly buildId = BUILD_ID;
  /** In der lokalen Entwicklung ist die Kennung nicht gesetzt; dann wird nicht geprüft. */
  readonly enabled = !BUILD_ID.startsWith('__');

  readonly available = signal(false);
  readonly checking = signal(false);
  readonly lastCheck = signal<number | null>(null);

  constructor() {
    if (typeof document === 'undefined') return;
    setTimeout(() => void this.check(), 3000);
    setInterval(() => void this.check(), CHECK_EVERY_MS);
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void this.check();
    });
  }

  async check(): Promise<boolean> {
    if (!this.enabled || this.checking()) return this.available();
    this.checking.set(true);
    try {
      const res = await fetch((isNative ? WEB_VERSION_URL : 'version.json') + '?t=' + Date.now(), { cache: 'no-store' });
      if (res.ok) {
        const data = (await res.json()) as { build?: unknown };
        this.lastCheck.set(Date.now());
        if (typeof data.build === 'string' && data.build !== '') {
          this.available.set(data.build !== BUILD_ID);
        }
      }
    } catch {
      /* offline oder Datei nicht erreichbar: beim nächsten Mal erneut */
    } finally {
      this.checking.set(false);
    }
    return this.available();
  }

  /** Lädt die App neu. Seitenaufrufe holt der Service Worker zuerst aus dem Netz, also kommt die neue Version. */
  async apply(): Promise<void> {
    if (isNative) {
      // Native App: Eine neue Version ist eine neue APK-Datei, der Browser lädt sie herunter.
      window.location.href = APK_URL;
      return;
    }
    try {
      const reg = await navigator.serviceWorker?.getRegistration();
      await reg?.update();
    } catch {
      /* ignorieren */
    }
    location.reload();
  }
}
