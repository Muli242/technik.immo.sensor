import { Injectable, signal } from '@angular/core';
import { load, save } from './storage';

export interface Prefs {
  tempMin: number;
  tempMax: number;
  humMin: number;
  humMax: number;
}

const DEFAULTS: Prefs = { tempMin: 18, tempMax: 24, humMin: 40, humMax: 60 };
const KEY = 'raumklima.prefs';

@Injectable({ providedIn: 'root' })
export class SettingsService {
  readonly prefs = signal<Prefs>({ ...DEFAULTS, ...load<Partial<Prefs>>(KEY, {}) });

  /** Liefert false, wenn der Wert nicht zulässig ist (Minimum muss unter dem Maximum liegen). */
  set(key: keyof Prefs, value: number): boolean {
    const next: Prefs = { ...this.prefs(), [key]: value };
    if (next.tempMin >= next.tempMax || next.humMin >= next.humMax) return false;
    if (next.humMin < 0 || next.humMax > 100) return false;
    this.prefs.set(next);
    save(KEY, next);
    return true;
  }

  reset(): void {
    this.prefs.set({ ...DEFAULTS });
    save(KEY, DEFAULTS);
  }
}
