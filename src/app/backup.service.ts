import { Injectable } from '@angular/core';
import { freezeSaves } from './storage';

const PREFIX = 'raumklima.';
const HISTORY_PREFIX = 'raumklima.history.';
const IMAGE_PREFIX = 'raumklima.img.';
const FORMAT = 1;
const MAX_BYTES = 8 * 1024 * 1024;

export interface BackupOptions {
  history?: boolean;
  images?: boolean;
}

/**
 * Liest Bytes einer Sicherungsdatei, egal wie sie gespeichert wurde:
 * UTF-8 (auch mit BOM), UTF-16 oder Windows-ANSI (Editor-Standard unter Windows). So gehen Umlaute nicht verloren.
 */
export function decodeBytes(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, '');
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** Repariert Text, der als UTF-8 gespeichert, aber als Windows-ANSI/Latin-1 gelesen wurde ("KÃ¼che" statt "Küche"). */
export function repairMojibake(text: string): string {
  if (!/[ÃÂ][\u0080-\u00bf\u2018-\u203a\u0152\u0153\u0160\u0161\u0178\u017d\u017e\u0192\u02c6\u02dc]/.test(text)) return text;
  const cp1252: Record<number, number> = {
    0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
    0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
    0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
    0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f,
  };
  const bytes: number[] = [];
  for (const ch of text) {
    const c = ch.codePointAt(0)!;
    const b = cp1252[c] ?? c;
    if (b > 0xff) return text; // enthält echte Zeichen außerhalb von ANSI: nichts reparieren
    bytes.push(b);
  }
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes));
  } catch {
    return text;
  }
}

/** JSON nur mit ASCII-Zeichen: Umlaute als \\uXXXX. Übersteht jede Textkodierung (Zwischenablage, E-Mail, Editor). */
export function toAsciiJson(value: unknown): string {
  return JSON.stringify(value, null, 2).replace(/[\u0080-\uffff]/g, (c) => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0'));
}

export interface BackupResult {
  ok: boolean;
  message: string;
  count?: number;
}

/** Sichern und Wiederherstellen aller Einstellungen als Text (JSON). */
@Injectable({ providedIn: 'root' })
export class BackupService {
  /** Alle gespeicherten Schlüssel der App; der Verlauf nur auf Wunsch (er ist groß). */
  keys(opts: BackupOptions): string[] {
    const out: string[] = [];
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (!key || !key.startsWith(PREFIX)) continue;
        if (key.startsWith(HISTORY_PREFIX) && !opts.history) continue;
        if (key.startsWith(IMAGE_PREFIX) && !opts.images) continue;
        out.push(key);
      }
    } catch {
      /* Speicher nicht lesbar */
    }
    return out.sort();
  }

  export(opts: BackupOptions): string {
    const data: Record<string, string> = {};
    for (const key of this.keys(opts)) {
      const value = localStorage.getItem(key);
      if (value !== null) data[key] = value;
    }
    return toAsciiJson({ app: 'room-control', format: FORMAT, exportedAt: new Date().toISOString(), data });
  }

  /** Prüft den Text, ohne etwas zu verändern. */
  parse(text: string): { ok: true; data: Record<string, string> } | { ok: false; message: string } {
    if (text.length > MAX_BYTES) return { ok: false, message: 'Die Sicherung ist zu groß.' };
    let obj: any;
    try {
      obj = JSON.parse(repairMojibake(text.replace(/^\uFEFF/, '').trim()));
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
    const hasImages = Object.keys(parsed.data).some((k) => k.startsWith(IMAGE_PREFIX));
    freezeSaves();
    try {
      for (const key of this.keys({ history: hasHistory, images: hasImages })) localStorage.removeItem(key);
      for (const [key, value] of Object.entries(parsed.data)) localStorage.setItem(key, value);
    } catch {
      return { ok: false, message: 'Die Einstellungen konnten nicht gespeichert werden.' };
    }
    return { ok: true, message: 'Wiederhergestellt.', count: Object.keys(parsed.data).length };
  }
}
