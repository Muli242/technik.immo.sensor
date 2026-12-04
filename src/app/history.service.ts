import { Injectable, signal } from '@angular/core';
import { load, removeKey, save } from './storage';

export interface Pt {
  t: number;
  v: number;
}

const KEY_PREFIX = 'raumklima.history.';
const INTERVAL_MS = 2 * 60 * 1000;
const KEEP_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Zeichnet Messwerte lokal auf (alle 2 Minuten, 7 Tage lang).
 * Eine Web-App kann nur mitschreiben, solange sie geöffnet ist.
 */
@Injectable({ providedIn: 'root' })
export class HistoryService {
  /** Zählt bei jeder neuen Aufzeichnung hoch, damit Ansichten sich aktualisieren. */
  readonly version = signal(0);

  private readonly cache = new Map<string, number[][]>();

  private rows(id: string): number[][] {
    let rows = this.cache.get(id);
    if (!rows) {
      rows = load<number[][]>(KEY_PREFIX + id, []);
      this.cache.set(id, rows);
    }
    return rows;
  }

  record(id: string, temp: number, hum: number): void {
    const rows = this.rows(id);
    const now = Date.now();
    const last = rows[rows.length - 1];
    if (last && now - last[0] < INTERVAL_MS) return;

    rows.push([now, temp, hum]);
    const cutoff = now - KEEP_MS;
    while (rows.length > 0 && rows[0][0] < cutoff) rows.shift();
    save(KEY_PREFIX + id, rows);
    this.version.update((v) => v + 1);
  }

  series(id: string, sinceMs: number): { temp: Pt[]; hum: Pt[] } {
    const from = Date.now() - sinceMs;
    const temp: Pt[] = [];
    const hum: Pt[] = [];
    for (const row of this.rows(id)) {
      if (row[0] < from) continue;
      temp.push({ t: row[0], v: row[1] });
      hum.push({ t: row[0], v: row[2] });
    }
    return { temp, hum };
  }

  /** Übernimmt den Verlauf unter einem neuen Schlüssel (z. B. von der Geräte-ID auf die MAC-Adresse). */
  move(from: string, to: string): void {
    if (from === to) return;
    const source = this.rows(from);
    if (source.length === 0) return;
    const merged = [...source, ...this.rows(to)].sort((a, b) => a[0] - b[0]);
    this.cache.set(to, merged);
    save(KEY_PREFIX + to, merged);
    this.cache.delete(from);
    removeKey(KEY_PREFIX + from);
    this.version.update((v) => v + 1);
  }

  clear(id: string): void {
    this.cache.delete(id);
    removeKey(KEY_PREFIX + id);
    this.version.update((v) => v + 1);
  }

  clearAll(): void {
    for (const id of [...this.cache.keys()]) this.clear(id);
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith(KEY_PREFIX)) localStorage.removeItem(key);
      }
    } catch {
      /* ignorieren */
    }
    this.cache.clear();
    this.version.update((v) => v + 1);
  }
}
