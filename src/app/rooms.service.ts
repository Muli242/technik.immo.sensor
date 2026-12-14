import { Injectable, computed, signal } from '@angular/core';
import { ROOMS_KEY, newId } from './migrate';
import { load, removeKey, save } from './storage';

export type DeviceType = 'sensor' | 'audio' | 'tv';

/** Ein Raum. Er verweist auf höchstens ein Gerät je Typ; dasselbe Gerät darf in mehreren Räumen vorkommen. */
export interface Room {
  /** Interne Kennung, ändert sich nie. */
  id: string;
  name: string;
  /** Sensor (MAC-Adresse), Audio- und TV-Gerät (interne Gerätekennung). */
  sensor: string | null;
  audio: string | null;
  tv: string | null;
}

const SELECTED_KEY = 'raumklima.selectedroom';
export const IMAGE_PREFIX = 'raumklima.img.';
const MAX_IMAGE_SIDE = 960;

function clean(raw: any): Room | null {
  if (!raw || typeof raw.id !== 'string' || raw.id === '') return null;
  const ref = (v: unknown) => (typeof v === 'string' && v !== '' ? v : null);
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name.trim() !== '' ? raw.name.trim() : 'Raum',
    sensor: ref(raw.sensor),
    audio: ref(raw.audio),
    tv: ref(raw.tv),
  };
}

/** Räume (übergeordnet) mit Bild und der Zuordnung ihrer Geräte. */
@Injectable({ providedIn: 'root' })
export class RoomsService {
  readonly rooms = signal<Room[]>(
    (load<unknown[]>(ROOMS_KEY, []) ?? []).map(clean).filter((r): r is Room => r !== null),
  );
  readonly selectedId = signal<string | null>(load<string | null>(SELECTED_KEY, null));
  /** Bilder (Data-URL) je Raum-Kennung. */
  readonly images = signal<Record<string, string>>(this.loadImages());

  readonly selected = computed(() => {
    const list = this.rooms();
    return list.find((r) => r.id === this.selectedId()) ?? list[0] ?? null;
  });

  private loadImages(): Record<string, string> {
    const out: Record<string, string> = {};
    const ids = new Set<string>();
    for (const room of load<Room[]>(ROOMS_KEY, []) ?? []) {
      if (typeof room?.id !== 'string') continue;
      ids.add(room.id);
      const img = load<string | null>(IMAGE_PREFIX + room.id, null);
      if (typeof img === 'string' && img.startsWith('data:image/')) out[room.id] = img;
    }
    // Bilder gelöschter Räume (z. B. nach einer Wiederherstellung) aufräumen
    try {
      for (let i = localStorage.length - 1; i >= 0; i--) {
        const key = localStorage.key(i);
        if (key && key.startsWith(IMAGE_PREFIX) && !ids.has(key.slice(IMAGE_PREFIX.length))) localStorage.removeItem(key);
      }
    } catch {
      /* Speicher nicht lesbar */
    }
    return out;
  }

  private persist(list: Room[]): void {
    this.rooms.set(list);
    save(ROOMS_KEY, list);
  }

  imageOf(id: string): string | null {
    return this.images()[id] ?? null;
  }

  get(id: string): Room | null {
    return this.rooms().find((r) => r.id === id) ?? null;
  }

  select(id: string): void {
    if (!this.get(id)) return;
    this.selectedId.set(id);
    save(SELECTED_KEY, id);
  }

  step(delta: 1 | -1): void {
    const list = this.rooms();
    if (list.length < 2) return;
    const i = Math.max(0, list.findIndex((r) => r.id === this.selected()?.id));
    this.select(list[(i + delta + list.length) % list.length].id);
  }

  add(name: string): Room {
    const room: Room = { id: newId('r'), name: name.trim() || 'Raum', sensor: null, audio: null, tv: null };
    this.persist([...this.rooms(), room]);
    if (!this.selectedId()) this.select(room.id);
    return room;
  }

  update(id: string, change: Partial<Omit<Room, 'id'>>): void {
    this.persist(
      this.rooms().map((r) => {
        if (r.id !== id) return r;
        const next = { ...r, ...change };
        next.name = next.name.trim() || r.name;
        return next;
      }),
    );
  }

  remove(id: string): void {
    this.persist(this.rooms().filter((r) => r.id !== id));
    this.setImage(id, null);
    if (this.selectedId() === id) {
      const first = this.rooms()[0]?.id ?? null;
      this.selectedId.set(first);
      save(SELECTED_KEY, first);
    }
  }

  move(id: string, delta: 1 | -1): void {
    const list = [...this.rooms()];
    const i = list.findIndex((r) => r.id === id);
    const j = i + delta;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    this.persist(list);
  }

  /** Räume, die dieses Gerät verwenden. */
  roomsUsing(type: DeviceType, deviceId: string): Room[] {
    return this.rooms().filter((r) => r[type] === deviceId);
  }

  /** Löst ein Gerät aus allen Räumen (beim Löschen des Geräts). */
  unlink(type: DeviceType, deviceId: string): void {
    if (!this.rooms().some((r) => r[type] === deviceId)) return;
    this.persist(this.rooms().map((r) => (r[type] === deviceId ? { ...r, [type]: null } : r)));
  }

  setImage(id: string, dataUrl: string | null): void {
    const next = { ...this.images() };
    if (dataUrl === null) {
      delete next[id];
      removeKey(IMAGE_PREFIX + id);
    } else {
      next[id] = dataUrl;
      save(IMAGE_PREFIX + id, dataUrl);
    }
    this.images.set(next);
  }

  /** Verkleinert ein Foto (längste Seite 960 px, JPEG) und liefert es als Data-URL (noch nicht gespeichert). */
  async imageDataUrl(file: File): Promise<string> {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Das Bild konnte nicht verarbeitet werden.');
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close?.();
    return canvas.toDataURL('image/jpeg', 0.78);
  }
}
