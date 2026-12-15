import { Injectable, computed, inject, signal } from '@angular/core';
import { isNative } from './ble-native';
import { load, save } from './storage';
import { newId } from './migrate';
import { RoomsService } from './rooms.service';
import {
  Command,
  RadioStation,
  SourceInfo,
  TrackInfo,
  TransportState,
  UpnpClient,
  UpnpTransport,
  playStation,
  readRadio,
  readSources,
  readStatus,
  runCommand,
  seekTo,
  setMute,
  setRepeat,
  setShuffle,
  setSource,
  setStandby,
  setVolume,
} from './upnp';
import { Upnp } from './upnp-native';

export interface AudioState {
  phase: 'connecting' | 'ok' | 'error';
  error: string | null;
  /** Gerätename laut Gerät (z. B. "Linn Majik DSM"). */
  name: string | null;
  transport: TransportState | null;
  volume: number | null;
  track: TrackInfo | null;
  position: number | null;
  duration: number | null;
  /** Gefundene Dienste, zur Fehlersuche. */
  services: string[];
  /** Rohdaten der Titelabfrage, zur Fehlersuche. */
  raw: string;
  mute: boolean | null;
  standby: boolean | null;
  shuffle: boolean | null;
  repeat: boolean | null;
  sourceIndex: number | null;
  /** Wählbare Quellen (leer, solange nicht geladen oder nicht unterstützt). */
  sources: SourceInfo[];
  /** Radio-Favoriten; null = noch nicht geladen. */
  radio: RadioStation[] | null;
  radioInfo: string | null;
}

const AUDIO_KEY = 'raumklima.devices.audio';
const POLL_MS = 3000;

/** Ein Audio-Gerät (Linn) mit eigenem Namen und Adresse. */
export interface AudioConfig {
  name: string;
  ip: string;
}

function readConfig(): Record<string, AudioConfig> {
  const raw = load<Record<string, Partial<AudioConfig>>>(AUDIO_KEY, {}) ?? {};
  const out: Record<string, AudioConfig> = {};
  for (const [id, v] of Object.entries(raw)) {
    if (v && typeof v.ip === 'string' && v.ip.trim() !== '') out[id] = { name: String(v.name ?? '').trim() || 'Audio', ip: v.ip.trim() };
  }
  return out;
}

function empty(phase: AudioState['phase']): AudioState {
  return {
    phase,
    error: null,
    name: null,
    transport: null,
    volume: null,
    track: null,
    position: null,
    duration: null,
    services: [],
    raw: '',
    mute: null,
    standby: null,
    shuffle: null,
    repeat: null,
    sourceIndex: null,
    sources: [],
    radio: null,
    radioInfo: null,
  };
}

/** Audio-Geräte der Räume (Linn per UPnP): Adresse je Raum, Zustand, Befehle. Nur in der Android-App. */
@Injectable({ providedIn: 'root' })
export class AudioService {
  readonly available = isNative;
  /** Alle Audio-Geräte nach Geräte-Kennung. */
  readonly config = signal<Record<string, AudioConfig>>(readConfig());
  readonly states = signal<Record<string, AudioState>>({});

  private readonly rooms = inject(RoomsService);
  private readonly clients = new Map<string, UpnpClient>();
  private transport: UpnpTransport = Upnp;
  private busy = new Set<string>();
  private sourcesTried = new Set<string>();

  /** Audio-Gerät des gewählten Raums, sonst null. */
  readonly selectedDevice = computed(() => {
    const id = this.rooms.selected()?.audio ?? null;
    return this.available && id && this.config()[id] ? id : null;
  });

  readonly devices = computed(() =>
    Object.entries(this.config()).map(([id, c]) => ({ id, ...c })),
  );

  constructor() {
    if (this.available) {
      setInterval(() => {
        const id = this.selectedDevice();
        if (id && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
          void this.refresh(id);
        }
      }, POLL_MS);
    }
  }

  /** Nur für Tests: eigenes Transportobjekt. */
  useTransport(t: UpnpTransport): void {
    this.transport = t;
    this.clients.clear();
  }

  ipOf(deviceId: string): string | null {
    return this.config()[deviceId]?.ip ?? null;
  }

  nameOf(deviceId: string): string {
    return this.config()[deviceId]?.name ?? 'Audio';
  }

  stateOf(deviceId: string): AudioState | null {
    return this.states()[deviceId] ?? null;
  }

  /** Legt ein Audio-Gerät an oder ändert es. */
  setDevice(deviceId: string, value: { name: string; ip: string }): void {
    const ip = value.ip.trim();
    if (ip === '') {
      this.removeDevice(deviceId);
      return;
    }
    const next = { ...this.config(), [deviceId]: { name: value.name.trim() || 'Audio', ip } };
    this.config.set(next);
    save(AUDIO_KEY, next);
    this.clients.delete(deviceId);
    this.sourcesTried.delete(deviceId);
    this.states.update((s) => {
      const copy = { ...s };
      delete copy[deviceId];
      return copy;
    });
    void this.refresh(deviceId);
  }

  add(value: { name: string; ip: string }): string {
    const id = newId('a');
    this.setDevice(id, value);
    return id;
  }

  removeDevice(deviceId: string): void {
    const next = { ...this.config() };
    delete next[deviceId];
    this.config.set(next);
    save(AUDIO_KEY, next);
    this.clients.delete(deviceId);
    this.sourcesTried.delete(deviceId);
    this.states.update((s) => {
      const copy = { ...s };
      delete copy[deviceId];
      return copy;
    });
  }

  /** Verbindung prüfen, ohne etwas zu speichern. */
  async test(address: string): Promise<{ name: string; services: string[] }> {
    const client = new UpnpClient(this.transport, address.trim());
    await client.connect();
    return { name: client.names[0] ?? 'UPnP-Gerät', services: client.services.map((s) => s.type) };
  }

  private patch(deviceId: string, changes: Partial<AudioState>): void {
    this.states.update((all) => ({ ...all, [deviceId]: { ...(all[deviceId] ?? empty('connecting')), ...changes } }));
  }

  private async clientFor(deviceId: string): Promise<UpnpClient> {
    const existing = this.clients.get(deviceId);
    if (existing) return existing;
    const ip = this.ipOf(deviceId);
    if (!ip) throw new Error('Kein Audio-Gerät eingetragen.');
    const client = new UpnpClient(this.transport, ip);
    await client.connect();
    this.clients.set(deviceId, client);
    this.patch(deviceId, { name: client.names[0] ?? null, services: client.services.map((s) => s.type) });
    return client;
  }

  /** Zustand des Geräts abfragen (Wiedergabe, Lautstärke, Titel). */
  async refresh(deviceId: string): Promise<void> {
    if (this.busy.has(deviceId) || !this.ipOf(deviceId)) return;
    this.busy.add(deviceId);
    try {
      if (!this.states()[deviceId]) this.patch(deviceId, { phase: 'connecting' });
      const client = await this.clientFor(deviceId);
      const status = await readStatus(client);
      if (!status.answered) {
        this.clients.delete(deviceId);
        this.patch(deviceId, { phase: 'error', error: 'Das Gerät antwortet nicht auf Abfragen.' });
        return;
      }
      this.patch(deviceId, {
        phase: 'ok',
        error: null,
        transport: status.transport,
        volume: status.volume,
        track: status.track,
        position: status.position,
        duration: status.duration,
        raw: status.raw,
        mute: status.mute,
        standby: status.standby,
        shuffle: status.shuffle,
        repeat: status.repeat,
        sourceIndex: status.sourceIndex,
      });
      if (this.states()[deviceId]?.sources.length === 0 && !this.sourcesTried.has(deviceId)) {
        this.sourcesTried.add(deviceId);
        try {
          this.patch(deviceId, { sources: await readSources(client) });
        } catch {
          /* Quellen sind optional */
        }
      }
    } catch (e: any) {
      this.clients.delete(deviceId);
      this.patch(deviceId, { phase: 'error', error: e?.message ?? String(e) });
    } finally {
      this.busy.delete(deviceId);
    }
  }

  /** Sendet einen Befehl und liest danach den Zustand neu. */
  async command(deviceId: string, cmd: Command): Promise<void> {
    try {
      const client = await this.clientFor(deviceId);
      await runCommand(client, cmd);
      // Das Gerät braucht einen Moment, bis der neue Zustand gemeldet wird.
      setTimeout(() => void this.refresh(deviceId), 400);
    } catch (e: any) {
      this.clients.delete(deviceId);
      this.patch(deviceId, { phase: 'error', error: e?.message ?? String(e) });
    }
  }

  /** Stellt die Lautstärke direkt ein. */
  async setVolume(deviceId: string, value: number): Promise<void> {
    try {
      const client = await this.clientFor(deviceId);
      await setVolume(client, value);
      this.patch(deviceId, { volume: Math.round(value) });
      setTimeout(() => void this.refresh(deviceId), 400);
    } catch (e: any) {
      this.patch(deviceId, { phase: 'error', error: e?.message ?? String(e) });
    }
  }

  /** Führt eine Aktion aus und liest danach den Zustand neu; Fehler erscheinen in der Karte. */
  private async act(deviceId: string, fn: (client: UpnpClient) => Promise<void>): Promise<void> {
    try {
      const client = await this.clientFor(deviceId);
      await fn(client);
      setTimeout(() => void this.refresh(deviceId), 400);
    } catch (e: any) {
      this.patch(deviceId, { error: e?.message ?? String(e) });
    }
  }

  toggleMute(deviceId: string): Promise<void> {
    const next = !(this.stateOf(deviceId)?.mute ?? false);
    this.patch(deviceId, { mute: next });
    return this.act(deviceId, (c) => setMute(c, next));
  }

  toggleStandby(deviceId: string): Promise<void> {
    const next = !(this.stateOf(deviceId)?.standby ?? false);
    this.patch(deviceId, { standby: next });
    return this.act(deviceId, (c) => setStandby(c, next));
  }

  selectSource(deviceId: string, index: number): Promise<void> {
    this.patch(deviceId, { sourceIndex: index });
    return this.act(deviceId, (c) => setSource(c, index));
  }

  seek(deviceId: string, seconds: number): Promise<void> {
    return this.act(deviceId, (c) => seekTo(c, seconds));
  }

  toggleShuffle(deviceId: string): Promise<void> {
    const next = !(this.stateOf(deviceId)?.shuffle ?? false);
    this.patch(deviceId, { shuffle: next });
    return this.act(deviceId, (c) => setShuffle(c, next));
  }

  toggleRepeat(deviceId: string): Promise<void> {
    const next = !(this.stateOf(deviceId)?.repeat ?? false);
    this.patch(deviceId, { repeat: next });
    return this.act(deviceId, (c) => setRepeat(c, next));
  }

  /** Lädt die Radio-Favoriten (einmal je Raum; leer, wenn das Gerät keine hat). */
  async loadRadio(deviceId: string, force = false): Promise<void> {
    if (!force && this.stateOf(deviceId)?.radio) return;
    try {
      const client = await this.clientFor(deviceId);
      const info = { text: '' };
      const radio = await readRadio(client, info);
      this.patch(deviceId, { radio, radioInfo: info.text });
    } catch (e: any) {
      this.patch(deviceId, { radio: [], error: e?.message ?? String(e) });
    }
  }

  playStation(deviceId: string, station: RadioStation): Promise<void> {
    const st = this.stateOf(deviceId);
    const radioSource = st?.sources.find((s) => s.type.toLowerCase() === 'radio') ?? null;
    return this.act(deviceId, (c) => playStation(c, station, radioSource, st?.sourceIndex ?? null));
  }

  /** Play/Pause je nach aktuellem Zustand. */
  async togglePlay(deviceId: string): Promise<void> {
    const playing = this.stateOf(deviceId)?.transport === 'playing';
    await this.command(deviceId, playing ? 'pause' : 'play');
  }
}
