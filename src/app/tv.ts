/**
 * Samsung-Fernseher (Tizen, ab 2016) im Heimnetz: Fernbedienung per WebSocket.
 * Dieses Modul enthält nur das Protokoll und ist unabhängig von Angular und Android testbar.
 */

export const TV_PORT = 8002;
export const TV_APP_NAME = 'Room Control';

/** Verbindung zum Fernseher. In der App ist das die Android-Brücke (tv-native.ts). */
export interface TvTransport {
  open(id: string, url: string): Promise<void>;
  send(id: string, text: string): Promise<void>;
  close(id: string): Promise<void>;
  /** Wake-on-LAN. */
  wake(mac: string, host: string): Promise<void>;
  onMessage(callback: (id: string, text: string) => void): void;
  onClose(callback: (id: string) => void): void;
}

export interface TvApp {
  id: string;
  name: string;
}

/** Häufige Apps; die Kennungen sind bei Samsung-Fernsehern einheitlich. */
export const DEFAULT_APPS: TvApp[] = [
  { id: '11101200001', name: 'Netflix' },
  { id: '111299001912', name: 'YouTube' },
  { id: '3201910019365', name: 'Prime Video' },
  { id: '3201901017640', name: 'Disney+' },
];

export interface TvFavorite {
  name: string;
  /** Programmnummer, nur Ziffern. */
  nr: string;
}

export const FAVORITE_SLOTS = 10;

export function tvUrl(host: string, token: string | null): string {
  const name = btoa(TV_APP_NAME);
  return `wss://${host}:${TV_PORT}/api/v2/channels/samsung.remote.control?name=${name}${token ? '&token=' + encodeURIComponent(token) : ''}`;
}

export function keyMessage(key: string): string {
  return JSON.stringify({
    method: 'ms.remote.control',
    params: { Cmd: 'Click', DataOfCmd: key, Option: 'false', TypeOfRemote: 'SendRemoteKey' },
  });
}

export function launchMessage(appId: string): string {
  return JSON.stringify({
    method: 'ms.channel.emit',
    params: { event: 'ed.apps.launch', to: 'host', data: { action_type: 'DEEP_LINK', appId } },
  });
}

export function appsMessage(): string {
  return JSON.stringify({ method: 'ms.channel.emit', params: { event: 'ed.installedApp.get', to: 'host' } });
}

/** Tasten für eine Programmnummer, z. B. "12" → 1, 2, OK. Leer, wenn die Nummer ungültig ist. */
export function channelKeys(nr: string): string[] {
  const digits = nr.trim();
  if (!/^\d{1,5}$/.test(digits)) return [];
  return [...digits].map((d) => 'KEY_' + d).concat('KEY_ENTER');
}

export interface TvMessage {
  event: string;
  data: any;
}

export function parseMessage(text: string): TvMessage | null {
  try {
    const obj = JSON.parse(text);
    return typeof obj?.event === 'string' ? { event: obj.event, data: obj.data } : null;
  } catch {
    return null;
  }
}

/** Antwort von http://<ip>:8001/api/v2/: "on" oder "standby" (älteres Gerät ohne Angabe gilt als an). */
export function parsePowerState(body: string): 'on' | 'standby' | null {
  try {
    const device = JSON.parse(body)?.device;
    if (!device || typeof device !== 'object') return null;
    return String(device.PowerState ?? 'on').toLowerCase() === 'standby' ? 'standby' : 'on';
  } catch {
    return null;
  }
}

export function parseApps(data: any): TvApp[] {
  const list: any[] = Array.isArray(data?.data) ? data.data : Array.isArray(data) ? data : [];
  return list
    .filter((a) => a && typeof a.appId === 'string' && typeof a.name === 'string')
    .map((a) => ({ id: a.appId as string, name: a.name as string }));
}

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

type Waiter = { event: string; resolve: (m: TvMessage) => void; reject: (e: Error) => void };

/** Eine Verbindung zu einem Fernseher. */
export class TvClient {
  private opened = false;
  private waiters: Waiter[] = [];
  /** Zuletzt bekanntes Token (nach dem ersten Bestätigen am Fernseher). */
  token: string | null = null;

  constructor(
    private readonly transport: TvTransport,
    readonly id: string,
  ) {
    transport.onMessage((id, text) => {
      if (id !== this.id) return;
      const message = parseMessage(text);
      if (!message) return;
      const index = this.waiters.findIndex((w) => w.event === message.event);
      if (index >= 0) this.waiters.splice(index, 1)[0].resolve(message);
    });
    transport.onClose((id) => {
      if (id !== this.id) return;
      this.opened = false;
      const waiters = this.waiters;
      this.waiters = [];
      for (const w of waiters) w.reject(new Error('Die Verbindung zum Fernseher wurde beendet.'));
    });
  }

  get isOpen(): boolean {
    return this.opened;
  }

  private wait(event: string, ms: number): Promise<TvMessage> {
    return new Promise((resolve, reject) => {
      const waiter: Waiter = {
        event,
        resolve: (m) => {
          clearTimeout(timer);
          resolve(m);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      };
      const timer = setTimeout(() => {
        this.waiters = this.waiters.filter((w) => w !== waiter);
        reject(new Error('timeout'));
      }, ms);
      this.waiters.push(waiter);
    });
  }

  /**
   * Verbindet. Ohne Token zeigt der Fernseher ein Fenster "Zugriff erlauben", das mit der Fernbedienung bestätigt werden muss.
   * Gibt das Token zurück (neu oder das bisherige).
   */
  async connect(host: string, token: string | null): Promise<string | null> {
    if (this.opened) return this.token;
    this.token = token;
    const connected = this.wait('ms.channel.connect', token ? 8000 : 45000);
    const refused = this.wait('ms.channel.unauthorized', token ? 8000 : 45000);
    const timedOut = this.wait('ms.channel.timeout', token ? 8000 : 45000);
    // Nur eines davon zählt; die übrigen Wartenden werden beim Schließen/Timeout aufgeräumt
    for (const p of [connected, refused, timedOut]) p.catch(() => undefined);
    try {
      await this.transport.open(this.id, tvUrl(host, token));
    } catch (e: any) {
      this.dropWaiters();
      throw new Error(
        'Keine Verbindung zum Fernseher. Ist er eingeschaltet und die Adresse richtig? ' + (e?.message ? '(' + e.message + ')' : ''),
      );
    }
    const first = await Promise.race([
      connected.then((m) => ({ ok: true as const, m })),
      refused.then(() => ({ ok: false as const, why: 'refused' })),
      timedOut.then(() => ({ ok: false as const, why: 'timeout' })),
    ]).catch((e: Error) => ({ ok: false as const, why: e.message === 'timeout' ? 'silent' : 'closed' }));
    this.dropWaiters();
    if (!first.ok) {
      await this.transport.close(this.id).catch(() => undefined);
      throw new Error(
        first.why === 'refused'
          ? 'Der Fernseher hat den Zugriff abgelehnt. Am TV unter Einstellungen → Allgemein → Externer Geräte-Manager → Geräteverbindungsmanager prüfen.'
          : first.why === 'timeout'
            ? 'Zeit abgelaufen: Bitte am Fernseher „Zugriff erlauben“ mit der Fernbedienung bestätigen und es noch einmal versuchen.'
            : first.why === 'closed'
              ? 'Der Fernseher hat die Verbindung beendet.'
              : 'Der Fernseher antwortet nicht. Bitte am Fernseher „Zugriff erlauben“ bestätigen.',
      );
    }
    this.opened = true;
    const newToken = first.m.data?.token;
    if (typeof newToken === 'string' && newToken !== '') this.token = newToken;
    return this.token;
  }

  private dropWaiters(): void {
    this.waiters = [];
  }

  async close(): Promise<void> {
    this.opened = false;
    await this.transport.close(this.id).catch(() => undefined);
  }

  async sendKey(key: string): Promise<void> {
    await this.transport.send(this.id, keyMessage(key));
  }

  /** Mehrere Tasten hintereinander, mit kurzer Pause (der Fernseher verschluckt sonst Tasten). */
  async sendKeys(keys: string[], gapMs = 180): Promise<void> {
    for (let i = 0; i < keys.length; i++) {
      if (i > 0) await sleep(gapMs);
      await this.sendKey(keys[i]);
    }
  }

  async launchApp(appId: string): Promise<void> {
    await this.transport.send(this.id, launchMessage(appId));
  }

  async listApps(): Promise<TvApp[]> {
    const answer = this.wait('ed.installedApp.get', 6000);
    answer.catch(() => undefined);
    await this.transport.send(this.id, appsMessage());
    try {
      return parseApps((await answer).data);
    } catch {
      return [];
    }
  }
}
