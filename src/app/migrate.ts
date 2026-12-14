/**
 * Einmalige Umstellung der gespeicherten Daten auf das Raum-/Geräte-Modell (ab 0.11).
 * Früher war "der Sensor" der Raum, Audio-Adresse und TV hingen an der Sensor-ID.
 * Läuft vor dem Start der App (main.ts). Ist "raumklima.rooms" schon da, passiert nichts.
 * Das gilt auch nach dem Wiederherstellen einer alten Sicherung: dort fehlt der Schlüssel, die Umstellung läuft dann beim Neuladen.
 */

export const ROOMS_KEY = 'raumklima.rooms';
export const AUDIO_DEVICES_KEY = 'raumklima.devices.audio';
export const TV_DEVICES_KEY = 'raumklima.devices.tv';
const KNOWN_KEY = 'raumklima.known';
const SELECTED_SENSOR_KEY = 'raumklima.selected';
const SELECTED_ROOM_KEY = 'raumklima.selectedroom';
const OLD_AUDIO_KEY = 'raumklima.audio';
const OLD_TV_KEY = 'raumklima.tv';

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw === null ? fallback : (JSON.parse(raw) as T);
  } catch {
    return fallback;
  }
}

function write(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Speicher voll oder gesperrt */
  }
}

export function newId(prefix: string): string {
  return prefix + Math.random().toString(36).slice(2, 8) + Date.now().toString(36).slice(-3);
}

export function migrateLegacy(): boolean {
  try {
    if (localStorage.getItem(ROOMS_KEY) !== null) return false;
  } catch {
    return false;
  }

  const known = read<Array<{ mac?: string; name?: string }>>(KNOWN_KEY, []).filter((k) => typeof k?.mac === 'string');
  const oldAudio = read<Record<string, string>>(OLD_AUDIO_KEY, {});
  const oldTv = read<Record<string, any>>(OLD_TV_KEY, {});

  const sensorIds = known.map((k) => k.mac as string);
  for (const id of [...Object.keys(oldAudio), ...Object.keys(oldTv)]) if (!sensorIds.includes(id)) sensorIds.push(id);

  const audioDevices: Record<string, { name: string; ip: string }> = {};
  const tvDevices: Record<string, any> = {};
  const rooms: any[] = [];
  const roomOfSensor: Record<string, string> = {};

  sensorIds.forEach((sensorId, i) => {
    const info = known.find((k) => k.mac === sensorId);
    const name = (info?.name ?? '').trim() || 'Raum ' + (i + 1);
    const room = { id: newId('r'), name, image: null as string | null, sensor: info ? sensorId : null, audio: null as string | null, tv: null as string | null };
    const ip = oldAudio[sensorId];
    if (typeof ip === 'string' && ip.trim() !== '') {
      const id = newId('a');
      audioDevices[id] = { name: 'Audio ' + name, ip: ip.trim() };
      room.audio = id;
    }
    const tv = oldTv[sensorId];
    if (tv && typeof tv.ip === 'string' && tv.ip !== '') {
      const id = newId('t');
      tvDevices[id] = { ...tv, name: 'TV ' + name };
      room.tv = id;
    }
    rooms.push(room);
    roomOfSensor[sensorId] = room.id;
  });

  write(AUDIO_DEVICES_KEY, audioDevices);
  write(TV_DEVICES_KEY, tvDevices);
  write(ROOMS_KEY, rooms);
  const selectedSensor = read<string | null>(SELECTED_SENSOR_KEY, null);
  const selectedRoom = (selectedSensor && roomOfSensor[selectedSensor]) || rooms[0]?.id || null;
  write(SELECTED_ROOM_KEY, selectedRoom);
  try {
    localStorage.removeItem(OLD_AUDIO_KEY);
    localStorage.removeItem(OLD_TV_KEY);
  } catch {
    /* ignorieren */
  }
  return true;
}
