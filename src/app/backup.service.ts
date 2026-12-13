import { Injectable } from '@angular/core';
import { freezeSaves } from './storage';

const PREFIX = 'raumklima.';
const HISTORY_PREFIX = 'raumklima.history.';
const FORMAT = 1;
const MAX_BYTES = 8 * 1024 * 1024;

export interface BackupResult {
  ok: boolean;
  message: string;
  count?: number;
}

/** Sichern und Wiederherstellen aller Einstellungen als Text (JSON). */
@Injectable({ providedIn: 'root' })
export class BackupService {
  /** Alle gespeicherten Schlüssel der App; der Verlauf nur auf Wunsch (er ist groß). */
  keys(includeHistory: boolean): string[] {
    const out: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(PREFIX)) continue;
        if (key.startsWith(HISTORY_PREFIX) && !includeHistory) continue;
        out.push(key);
      }
    } catch {
      /* Speicher nicht lesbar */
    }
    return out.sort();
  }

  export(includeHistory: boolean): string {
    const data: Record<string, string> = {};
    for (const key of this.keys(includeHistory)) {
      const value = localStorage.getItem(key);
      if (value !== null) data[key] = value;
    }
    return JSON.stringify({ app: 'room-control', format: FORMAT, exportedAt: new Date().toISOString(), data }, null, 2);
  }

  /** Prüft den Text, ohne etwas zu verändern. */
  parse(text: string): { ok: true; data: Record<string, string> } | { ok: false; message: string } {
    if (text.length > MAX_BYTES) return { ok: false, message: 'Die Sicherung ist zu groß.' };
    let obj: any;
    try {
      obj = JSON.parse(text);
    } catch {
      return { ok: false, message: 'Das ist keine gültige Sicherung (kein lesbarer Text im JSON-Format).' };
    }
    if (!obj || typeof obj !== 'object' || obj.app !== 'room-control' || typeof obj.data !== 'object' || obj.data === null) {
      return { ok: false, message: 'Das ist keine Sicherung dieser App.' };
    }
    if (typeof obj.format !== 'number' || obj.format > FORMAT) {
      return { ok: false, message: 'Die Sicherung stammt aus einer neueren App-Version. Bitte zuerst aktualisieren.' };
    }
    const data: Record<string, string> = {};
    for (const [key, value] of Object.entries(obj.data as Record<string, unknown>)) {
      if (!key.startsWith(PREFIX) || typeof value !== 'string') continue;
      try {
        JSON.parse(value);
      } catch {
        return { ok: false, message: `Der Eintrag „${key}“ ist beschädigt.` };
      }
      data[key] = value;
    }
    if (Object.keys(data).length === 0) return { ok: false, message: 'Die Sicherung enthält keine Einstellungen.' };
    return { ok: true, data };
  }

  /**
   * Ersetzt die Einstellungen durch die der Sicherung. Der Verlauf wird nur ersetzt, wenn die Sicherung einen enthält.
   * Danach muss die App neu geladen werden, damit alle Teile die neuen Werte lesen.
   */
  restore(text: string): BackupResult {
    const parsed = this.parse(text);
    if (!parsed.ok) return { ok: false, message: parsed.message };
    const hasHistory = Object.keys(parsed.data).some((k) => k.startsWith(HISTORY_PREFIX));
    freezeSaves();
    try {
      for (const key of this.keys(hasHistory)) localStorage.removeItem(key);
      for (const [key, value] of Object.entries(parsed.data)) localStorage.setItem(key, value);
    } catch {
      return { ok: false, message: 'Die Einstellungen konnten nicht gespeichert werden.' };
    }
    return { ok: true, message: 'Wiederhergestellt.', count: Object.keys(parsed.data).length };
  }
}
