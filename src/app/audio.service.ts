import { Injectable, computed, inject, signal } from '@angular/core';
import { isNative } from './ble-native';
import { load, save } from './storage';
import { SwitchbotService } from './switchbot.service';
import { Command, TrackInfo, TransportState, UpnpClient, UpnpTransport, readStatus, runCommand, setVolume } from './upnp';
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
}

const AUDIO_KEY = 'raumklima.audio';
const POLL_MS = 3000;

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
  };
}

/** Audio-Geräte der Räume (Linn per UPnP): Adresse je Raum, Zustand, Befehle. Nur in der Android-App. */
@Injectable({ providedIn: 'root' })
export class AudioService {
  readonly available = isNative;
  /** Adresse (IP) des Audio-Geräts je Raum (Sensor-ID). */
  readonly config = signal<Record<string, string>>(load<Record<string, string>>(AUDIO_KEY, {}));
  readonly states = signal<Record<string, AudioState>>({});

  private readonly bt = inject(SwitchbotService);
  private readonly clients = new Map<string, UpnpClient>();
  private transport: UpnpTransport = Upnp;
  private busy = new Set<string>();

  /** Adresse des Audio-Geräts des gewählten Raums, sonst null. */
  readonly selectedIp = computed(() => {
    const s = this.bt.selected();
    return this.available && s && !this.bt.showAll() ? (this.config()[s.id] ?? null) : null;
  });

  constructor() {
    if (this.available) {
      setInterval(() => {
        const s = this.bt.selected();
        if (s && this.selectedIp() && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
          void this.refresh(s.id);
        }
      }, POLL_MS);
    }
  }

  /** Nur für Tests: eigenes Transportobjekt. */
  useTransport(t: UpnpTransport): void {
    this.transport = t;
    this.clients.clear();
  }

  ipOf(roomId: string): string | null {
    return this.config()[roomId] ?? null;
  }

  stateOf(roomId: string): AudioState | null {
    return this.states()[roomId] ?? null;
  }

  setIp(roomId: string, ip: string): void {
    const value = ip.trim();
    const next = { ...this.config() };
    if (value === '') delete next[roomId];
    else next[roomId] = value;
    this.config.set(next);
    save(AUDIO_KEY, next);
    this.clients.delete(roomId);
    this.states.update((s) => {
      const copy = { ...s };
      delete copy[roomId];
      return copy;
    });
    if (value !== '') void this.refresh(roomId);
  }

  /** Verbindung prüfen, ohne etwas zu speichern. */
  async test(address: string): Promise<{ name: string; services: string[] }> {
    const client = new UpnpClient(this.transport, address.trim());
    await client.connect();
    return { name: client.names[0] ?? 'UPnP-Gerät', services: client.services.map((s) => s.type) };
  }

  private patch(roomId: string, changes: Partial<AudioState>): void {
    this.states.update((all) => ({ ...all, [roomId]: { ...(all[roomId] ?? empty('connecting')), ...changes } }));
  }

  private async clientFor(roomId: string): Promise<UpnpClient> {
    const existing = this.clients.get(roomId);
    if (existing) return existing;
    const ip = this.ipOf(roomId);
    if (!ip) throw new Error('Kein Audio-Gerät eingetragen.');
    const client = new UpnpClient(this.transport, ip);
    await client.connect();
    this.clients.set(roomId, client);
    this.patch(roomId, { name: client.names[0] ?? null, services: client.services.map((s) => s.type) });
    return client;
  }

  /** Zustand des Geräts abfragen (Wiedergabe, Lautstärke, Titel). */
  async refresh(roomId: string): Promise<void> {
    if (this.busy.has(roomId) || !this.ipOf(roomId)) return;
    this.busy.add(roomId);
    try {
      if (!this.states()[roomId]) this.patch(roomId, { phase: 'connecting' });
      const client = await this.clientFor(roomId);
      const status = await readStatus(client);
      if (!status.answered) {
        this.clients.delete(roomId);
        this.patch(roomId, { phase: 'error', error: 'Das Gerät antwortet nicht auf Abfragen.' });
        return;
      }
      this.patch(roomId, {
        phase: 'ok',
        error: null,
        transport: status.transport,
        volume: status.volume,
        track: status.track,
        position: status.position,
        duration: status.duration,
        raw: status.raw,
      });
    } catch (e: any) {
      this.clients.delete(roomId);
      this.patch(roomId, { phase: 'error', error: e?.message ?? String(e) });
    } finally {
      this.busy.delete(roomId);
    }
  }

  /** Sendet einen Befehl und liest danach den Zustand neu. */
  async command(roomId: string, cmd: Command): Promise<void> {
    try {
      const client = await this.clientFor(roomId);
      await runCommand(client, cmd);
      // Das Gerät braucht einen Moment, bis der neue Zustand gemeldet wird.
      setTimeout(() => void this.refresh(roomId), 400);
    } catch (e: any) {
      this.clients.delete(roomId);
      this.patch(roomId, { phase: 'error', error: e?.message ?? String(e) });
    }
  }

  /** Stellt die Lautstärke direkt ein. */
  async setVolume(roomId: string, value: number): Promise<void> {
    try {
      const client = await this.clientFor(roomId);
      await setVolume(client, value);
      this.patch(roomId, { volume: Math.round(value) });
      setTimeout(() => void this.refresh(roomId), 400);
    } catch (e: any) {
      this.patch(roomId, { phase: 'error', error: e?.message ?? String(e) });
    }
  }

  /** Play/Pause je nach aktuellem Zustand. */
  async togglePlay(roomId: string): Promise<void> {
    const playing = this.stateOf(roomId)?.transport === 'playing';
    await this.command(roomId, playing ? 'pause' : 'play');
  }
}
