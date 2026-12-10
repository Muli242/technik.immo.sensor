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
const VOL_KEY = 'raumklima.volpresets';
export const VOLUME_PRESET_DEFAULTS = [15, 20, 25, 30, 35];

@Injectable({ providedIn: 'root' })
export class SettingsService {
  readonly prefs = signal<Prefs>({ ...DEFAULTS, ...load<Partial<Prefs>>(KEY, {}) });

  /** Fünf Lautstärke-Vorgaben für die Auswahl bei den Audio-Reglern. */
  readonly volPresets = signal<number[]>(
    (() => {
      const stored = load<unknown>(VOL_KEY, null);
      return Array.isArray(stored) && stored.length === 5 && stored.every((n) => Number.isFinite(n))
        ? (stored as number[])
        : [...VOLUME_PRESET_DEFAULTS];
    })(),
  );

  setVolPreset(index: number, value: number): boolean {
    if (!Number.isInteger(value) || value < 0 || value > 100 || index < 0 || index > 4) return false;
    const next = [...this.volPresets()];
    next[index] = value;
    this.volPresets.set(next);
    save(VOL_KEY, next);
    return true;
  }

  resetVolPresets(): void {
    this.volPresets.set([...VOLUME_PRESET_DEFAULTS]);
    save(VOL_KEY, VOLUME_PRESET_DEFAULTS);
  }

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
