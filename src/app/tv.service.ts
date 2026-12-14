import { Injectable, computed, inject, signal } from '@angular/core';
import { isNative } from './ble-native';
import { load, save } from './storage';
import { newId } from './migrate';
import { RoomsService } from './rooms.service';
import {
  FAVORITE_SLOTS,
  TvApp,
  TvClient,
  TvFavorite,
  TvTransport,
  channelKeys,
  parsePowerState,
} from './tv';
import { nativeTvTransport } from './tv-native';
import type { UpnpTransport } from './upnp';
import { Upnp } from './upnp-native';

const TV_KEY = 'raumklima.devices.tv';
const POLL_MS = 6000;
/** Nach so langer Ruhe wird die Verbindung zum Fernseher wieder geschlossen. */
const IDLE_MS = 90_000;

export interface TvConfig {
  name: string;
  ip: string;
  mac: string;
  token: string | null;
  favorites: TvFavorite[];
}

export type TvPower = 'on' | 'standby' | 'off';

export interface TvState {
  /** Letzter Fehler eines Befehls (leer, wenn alles gut ist). */
  error: string;
  power: TvPower | null;
  busy: boolean;
  /** Installierte Apps, sobald geladen. */
  apps: TvApp[] | null;
}

const EMPTY_STATE: TvState = { error: '', power: null, busy: false, apps: null };

function emptyFavorites(): TvFavorite[] {
  return Array.from({ length: FAVORITE_SLOTS }, () => ({ name: '', nr: '' }));
}

function normalize(raw: Partial<TvConfig> | undefined): TvConfig | null {
  if (!raw || typeof raw.ip !== 'string' || raw.ip === '') return null;
  const favs = emptyFavorites();
  (Array.isArray(raw.favorites) ? raw.favorites : []).slice(0, FAVORITE_SLOTS).forEach((f, i) => {
    favs[i] = { name: String(f?.name ?? ''), nr: String(f?.nr ?? '').replace(/\D/g, '') };
  });
  return { name: String(raw.name ?? '').trim() || 'TV', ip: raw.ip, mac: String(raw.mac ?? ''), token: typeof raw.token === 'string' ? raw.token : null, favorites: favs };
}

/** Samsung-Fernseher der Räume: Adresse, Zustand und Fernbedienung. Nur in der Android-App. */
@Injectable({ providedIn: 'root' })
export class TvService {
  readonly available = isNative;
  readonly config = signal<Record<string, TvConfig>>(this.readConfig());
  readonly states = signal<Record<string, TvState>>({});

  private readonly rooms = inject(RoomsService);
  private transport: TvTransport = nativeTvTransport;
  private http: UpnpTransport['request'] = (o) => Upnp.request(o);
  private readonly clients = new Map<string, TvClient>();
  private readonly idle = new Map<string, ReturnType<typeof setTimeout>>();

  /** TV des gewählten Raums, sonst null. */
  readonly selectedDevice = computed(() => {
    const id = this.rooms.selected()?.tv ?? null;
    return this.available && id && this.config()[id] ? id : null;
  });

  readonly devices = computed(() => Object.entries(this.config()).map(([id, c]) => ({ id, ...c })));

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

  private readConfig(): Record<string, TvConfig> {
    const raw = load<Record<string, Partial<TvConfig>>>(TV_KEY, {});
    const out: Record<string, TvConfig> = {};
    for (const [id, value] of Object.entries(raw ?? {})) {
      const c = normalize(value);
      if (c) out[id] = c;
    }
    return out;
  }

  /** Nur für Tests. */
  useTransport(t: TvTransport, http: UpnpTransport['request']): void {
    this.transport = t;
    this.http = http;
    this.clients.clear();
  }

  cfg(deviceId: string): TvConfig | null {
    return this.config()[deviceId] ?? null;
  }

  stateOf(deviceId: string): TvState | null {
    return this.states()[deviceId] ?? null;
  }

  private patch(deviceId: string, change: Partial<TvState>): void {
    this.states.update((all) => ({
      ...all,
      [deviceId]: { ...(all[deviceId] ?? EMPTY_STATE), ...change },
    }));
  }

  private persist(next: Record<string, TvConfig>): void {
    this.config.set(next);
    save(TV_KEY, next);
  }

  /** Legt den Fernseher eines Raums an oder ändert ihn. Eine neue IP-Adresse macht das Token ungültig. */
  setConfig(deviceId: string, change: { name?: string; ip: string; mac: string; token?: string | null }): void {
    const ip = change.ip.trim();
    if (ip === '') {
      this.remove(deviceId);
      return;
    }
    const old = this.config()[deviceId];
    const token = change.token !== undefined ? change.token : old && old.ip === ip ? old.token : null;
    this.persist({
      ...this.config(),
      [deviceId]: {
        name: (change.name ?? old?.name ?? '').trim() || 'TV',
        ip,
        mac: change.mac.trim(),
        token,
        favorites: old?.favorites ?? emptyFavorites(),
      },
    });
    if (!old || old.ip !== ip) void this.dropClient(deviceId);
    void this.refresh(deviceId);
  }

  add(value: { name: string; ip: string; mac: string; token?: string | null }): string {
    const id = newId('t');
    this.setConfig(id, value);
    return id;
  }

  remove(deviceId: string): void {
    const next = { ...this.config() };
    delete next[deviceId];
    this.persist(next);
    void this.dropClient(deviceId);
    this.states.update((s) => {
      const copy = { ...s };
      delete copy[deviceId];
      return copy;
    });
  }

  setFavorite(deviceId: string, index: number, fav: TvFavorite): void {
    const c = this.config()[deviceId];
    if (!c || index < 0 || index >= FAVORITE_SLOTS) return;
    const favorites = [...c.favorites];
    favorites[index] = { name: fav.name.trim(), nr: fav.nr.replace(/\D/g, '').slice(0, 5) };
    this.persist({ ...this.config(), [deviceId]: { ...c, favorites } });
  }

  private async dropClient(deviceId: string): Promise<void> {
    const client = this.clients.get(deviceId);
    this.clients.delete(deviceId);
    clearTimeout(this.idle.get(deviceId));
    if (client) await client.close();
  }

  private clientFor(deviceId: string): TvClient {
    let client = this.clients.get(deviceId);
    if (!client) {
      client = new TvClient(this.transport, deviceId);
      this.clients.set(deviceId, client);
    }
    return client;
  }

  private touch(deviceId: string): void {
    clearTimeout(this.idle.get(deviceId));
    this.idle.set(
      deviceId,
      setTimeout(() => void this.clients.get(deviceId)?.close(), IDLE_MS),
    );
  }

  /** Fragt Ein/Standby/Aus ab (HTTP, ohne Anmeldung). */
  async refresh(deviceId: string): Promise<void> {
    const c = this.config()[deviceId];
    if (!c) return;
    try {
      const r = await this.http({ url: `http://${c.ip}:8001/api/v2/`, method: 'GET', timeout: 2500 });
      const power = r.status === 200 ? parsePowerState(r.body) : null;
      this.patch(deviceId, { power: power ?? 'off' });
    } catch {
      this.patch(deviceId, { power: 'off' });
    }
  }

  /** Verbindet und gibt das Token zurück. Beim ersten Mal muss am Fernseher "Zugriff erlauben" bestätigt werden. */
  async pair(ip: string, token: string | null): Promise<string | null> {
    const client = new TvClient(this.transport, 'pair-' + ip);
    try {
      return await client.connect(ip.trim(), token);
    } finally {
      await client.close();
    }
  }

  private async ensure(deviceId: string): Promise<TvClient> {
    const c = this.config()[deviceId];
    if (!c) throw new Error('Kein Fernseher eingerichtet.');
    const client = this.clientFor(deviceId);
    if (!client.isOpen) {
      const token = await client.connect(c.ip, c.token);
      if (token && token !== c.token) this.persist({ ...this.config(), [deviceId]: { ...this.config()[deviceId], token } });
    }
    this.touch(deviceId);
    return client;
  }

  /** Führt einen Befehl aus; Fehler erscheinen in der Karte. Bei abgebrochener Verbindung einmal neu verbinden. */
  private async act(deviceId: string, fn: (client: TvClient) => Promise<void>): Promise<void> {
    this.patch(deviceId, { busy: true, error: '' });
    try {
      const wasOpen = this.clients.get(deviceId)?.isOpen ?? false;
      try {
        await fn(await this.ensure(deviceId));
      } catch (first) {
        // Eine bisher offene Verbindung kann der Fernseher inzwischen beendet haben: einmal neu verbinden
        if (!wasOpen) throw first;
        await this.clients.get(deviceId)?.close();
        await fn(await this.ensure(deviceId));
      }
      this.patch(deviceId, { busy: false });
    } catch (e: any) {
      await this.clients.get(deviceId)?.close();
      this.patch(deviceId, { busy: false, error: this.explain(deviceId, e) });
    }
  }

  private explain(deviceId: string, e: any): string {
    const text = e?.message ?? String(e);
    return this.stateOf(deviceId)?.power === 'off' ? 'Der Fernseher ist aus oder nicht erreichbar.' : text;
  }

  key(deviceId: string, key: string): Promise<void> {
    return this.act(deviceId, (c) => c.sendKey(key));
  }

  /** Programmnummer eingeben (z. B. "12"). */
  channel(deviceId: string, nr: string): Promise<void> {
    const keys = channelKeys(nr);
    if (keys.length === 0) {
      this.patch(deviceId, { error: 'Bitte eine Programmnummer eingeben (nur Ziffern).' });
      return Promise.resolve();
    }
    return this.act(deviceId, (c) => c.sendKeys(keys));
  }

  launch(deviceId: string, appId: string): Promise<void> {
    return this.act(deviceId, (c) => c.launchApp(appId));
  }

  async loadApps(deviceId: string): Promise<void> {
    await this.act(deviceId, async (c) => {
      const apps = await c.listApps();
      this.patch(deviceId, { apps });
    });
  }

  /** Aus: Taste "Power". An oder Standby: Wake-on-LAN, danach Zustand neu abfragen. */
  async power(deviceId: string): Promise<void> {
    const c = this.config()[deviceId];
    if (!c) return;
    const power = this.stateOf(deviceId)?.power ?? null;
    if (power === 'on') {
      await this.key(deviceId, 'KEY_POWER');
      setTimeout(() => void this.refresh(deviceId), 2500);
      return;
    }
    this.patch(deviceId, { busy: true, error: '' });
    try {
      if (c.mac === '') throw new Error('Zum Einschalten fehlt die MAC-Adresse des Fernsehers (Raum bearbeiten).');
      await this.transport.wake(c.mac, c.ip);
      this.patch(deviceId, { busy: false });
    } catch (e: any) {
      this.patch(deviceId, { busy: false, error: e?.message ?? String(e) });
    }
    for (const ms of [2500, 6000, 12000]) setTimeout(() => void this.refresh(deviceId), ms);
  }
}
