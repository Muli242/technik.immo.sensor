import { Injectable, computed, inject, signal } from '@angular/core';
import { isNative } from './ble-native';
import { load, save } from './storage';
import { SwitchbotService } from './switchbot.service';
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

const TV_KEY = 'raumklima.tv';
const POLL_MS = 6000;
/** Nach so langer Ruhe wird die Verbindung zum Fernseher wieder geschlossen. */
const IDLE_MS = 90_000;

export interface TvConfig {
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
  return { ip: raw.ip, mac: String(raw.mac ?? ''), token: typeof raw.token === 'string' ? raw.token : null, favorites: favs };
}

/** Samsung-Fernseher der Räume: Adresse, Zustand und Fernbedienung. Nur in der Android-App. */
@Injectable({ providedIn: 'root' })
export class TvService {
  readonly available = isNative;
  readonly config = signal<Record<string, TvConfig>>(this.readConfig());
  readonly states = signal<Record<string, TvState>>({});

  private readonly bt = inject(SwitchbotService);
  private transport: TvTransport = nativeTvTransport;
  private http: UpnpTransport['request'] = (o) => Upnp.request(o);
  private readonly clients = new Map<string, TvClient>();
  private readonly idle = new Map<string, ReturnType<typeof setTimeout>>();

  readonly selectedHasTv = computed(() => {
    const s = this.bt.selected();
    return this.available && !!s && !this.bt.showAll() && !!this.config()[s.id];
  });

  constructor() {
    if (this.available) {
      setInterval(() => {
        const s = this.bt.selected();
        if (s && this.selectedHasTv() && (typeof document === 'undefined' || document.visibilityState === 'visible')) {
          void this.refresh(s.id);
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

  cfg(roomId: string): TvConfig | null {
    return this.config()[roomId] ?? null;
  }

  stateOf(roomId: string): TvState | null {
    return this.states()[roomId] ?? null;
  }

  private patch(roomId: string, change: Partial<TvState>): void {
    this.states.update((all) => ({
      ...all,
      [roomId]: { ...(all[roomId] ?? EMPTY_STATE), ...change },
    }));
  }

  private persist(next: Record<string, TvConfig>): void {
    this.config.set(next);
    save(TV_KEY, next);
  }

  /** Legt den Fernseher eines Raums an oder ändert ihn. Eine neue IP-Adresse macht das Token ungültig. */
  setConfig(roomId: string, change: { ip: string; mac: string; token?: string | null }): void {
    const ip = change.ip.trim();
    if (ip === '') {
      this.remove(roomId);
      return;
    }
    const old = this.config()[roomId];
    const token = change.token !== undefined ? change.token : old && old.ip === ip ? old.token : null;
    this.persist({
      ...this.config(),
      [roomId]: { ip, mac: change.mac.trim(), token, favorites: old?.favorites ?? emptyFavorites() },
    });
    if (!old || old.ip !== ip) void this.dropClient(roomId);
    void this.refresh(roomId);
  }

  remove(roomId: string): void {
    const next = { ...this.config() };
    delete next[roomId];
    this.persist(next);
    void this.dropClient(roomId);
    this.states.update((s) => {
      const copy = { ...s };
      delete copy[roomId];
      return copy;
    });
  }

  setFavorite(roomId: string, index: number, fav: TvFavorite): void {
    const c = this.config()[roomId];
    if (!c || index < 0 || index >= FAVORITE_SLOTS) return;
    const favorites = [...c.favorites];
    favorites[index] = { name: fav.name.trim(), nr: fav.nr.replace(/\D/g, '').slice(0, 5) };
    this.persist({ ...this.config(), [roomId]: { ...c, favorites } });
  }

  private async dropClient(roomId: string): Promise<void> {
    const client = this.clients.get(roomId);
    this.clients.delete(roomId);
    clearTimeout(this.idle.get(roomId));
    if (client) await client.close();
  }

  private clientFor(roomId: string): TvClient {
    let client = this.clients.get(roomId);
    if (!client) {
      client = new TvClient(this.transport, roomId);
      this.clients.set(roomId, client);
    }
    return client;
  }

  private touch(roomId: string): void {
    clearTimeout(this.idle.get(roomId));
    this.idle.set(
      roomId,
      setTimeout(() => void this.clients.get(roomId)?.close(), IDLE_MS),
    );
  }

  /** Fragt Ein/Standby/Aus ab (HTTP, ohne Anmeldung). */
  async refresh(roomId: string): Promise<void> {
    const c = this.config()[roomId];
    if (!c) return;
    try {
      const r = await this.http({ url: `http://${c.ip}:8001/api/v2/`, method: 'GET', timeout: 2500 });
      const power = r.status === 200 ? parsePowerState(r.body) : null;
      this.patch(roomId, { power: power ?? 'off' });
    } catch {
      this.patch(roomId, { power: 'off' });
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

  private async ensure(roomId: string): Promise<TvClient> {
    const c = this.config()[roomId];
    if (!c) throw new Error('Kein Fernseher eingerichtet.');
    const client = this.clientFor(roomId);
    if (!client.isOpen) {
      const token = await client.connect(c.ip, c.token);
      if (token && token !== c.token) this.persist({ ...this.config(), [roomId]: { ...this.config()[roomId], token } });
    }
    this.touch(roomId);
    return client;
  }

  /** Führt einen Befehl aus; Fehler erscheinen in der Karte. Bei abgebrochener Verbindung einmal neu verbinden. */
  private async act(roomId: string, fn: (client: TvClient) => Promise<void>): Promise<void> {
    this.patch(roomId, { busy: true, error: '' });
    try {
      const wasOpen = this.clients.get(roomId)?.isOpen ?? false;
      try {
        await fn(await this.ensure(roomId));
      } catch (first) {
        // Eine bisher offene Verbindung kann der Fernseher inzwischen beendet haben: einmal neu verbinden
        if (!wasOpen) throw first;
        await this.clients.get(roomId)?.close();
        await fn(await this.ensure(roomId));
      }
      this.patch(roomId, { busy: false });
    } catch (e: any) {
      await this.clients.get(roomId)?.close();
      this.patch(roomId, { busy: false, error: this.explain(roomId, e) });
    }
  }

  private explain(roomId: string, e: any): string {
    const text = e?.message ?? String(e);
    return this.stateOf(roomId)?.power === 'off' ? 'Der Fernseher ist aus oder nicht erreichbar.' : text;
  }

  key(roomId: string, key: string): Promise<void> {
    return this.act(roomId, (c) => c.sendKey(key));
  }

  /** Programmnummer eingeben (z. B. "12"). */
  channel(roomId: string, nr: string): Promise<void> {
    const keys = channelKeys(nr);
    if (keys.length === 0) {
      this.patch(roomId, { error: 'Bitte eine Programmnummer eingeben (nur Ziffern).' });
      return Promise.resolve();
    }
    return this.act(roomId, (c) => c.sendKeys(keys));
  }

  launch(roomId: string, appId: string): Promise<void> {
    return this.act(roomId, (c) => c.launchApp(appId));
  }

  async loadApps(roomId: string): Promise<void> {
    await this.act(roomId, async (c) => {
      const apps = await c.listApps();
      this.patch(roomId, { apps });
    });
  }

  /** Aus: Taste "Power". An oder Standby: Wake-on-LAN, danach Zustand neu abfragen. */
  async power(roomId: string): Promise<void> {
    const c = this.config()[roomId];
    if (!c) return;
    const power = this.stateOf(roomId)?.power ?? null;
    if (power === 'on') {
      await this.key(roomId, 'KEY_POWER');
      setTimeout(() => void this.refresh(roomId), 2500);
      return;
    }
    this.patch(roomId, { busy: true, error: '' });
    try {
      if (c.mac === '') throw new Error('Zum Einschalten fehlt die MAC-Adresse des Fernsehers (Raum bearbeiten).');
      await this.transport.wake(c.mac, c.ip);
      this.patch(roomId, { busy: false });
    } catch (e: any) {
      this.patch(roomId, { busy: false, error: e?.message ?? String(e) });
    }
    for (const ms of [2500, 6000, 12000]) setTimeout(() => void this.refresh(roomId), ms);
  }
}
