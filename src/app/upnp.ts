/**
 * Minimaler UPnP-Client (SOAP) für Audio-Geräte, getestet mit dem Linn-DSM-Aufbau:
 *  - OpenHome-Dienste (Transport, Playlist, Volume, Info, Time)
 *  - UPnP AV (AVTransport, RenderingControl)
 * Die Netzwerkzugriffe laufen über ein austauschbares Transport-Objekt (native Brücke der Android-App).
 */

export interface SsdpDevice {
  ip: string;
  location: string;
  st: string;
  usn: string;
  server: string;
}

export interface UpnpTransport {
  search(o: { host?: string; st?: string; timeout?: number }): Promise<{ devices: SsdpDevice[] }>;
  request(o: {
    url: string;
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    timeout?: number;
  }): Promise<{ status: number; body: string }>;
}

export interface UpnpService {
  type: string;
  controlUrl: string;
}

export const OH = 'urn:av-openhome-org:service:';
export const AV = 'urn:schemas-upnp-org:service:';

export function unescapeXml(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&');
}

/** Liest Gerätenamen und Dienste (Typ + Steuer-Adresse) aus einer UPnP-Gerätebeschreibung. */
export function parseDescription(xml: string, location: string): { names: string[]; services: UpnpService[] } {
  const names = [...xml.matchAll(/<friendlyName>([^<]*)<\/friendlyName>/g)].map((m) => unescapeXml(m[1]).trim());
  const base = /<URLBase>([^<]+)<\/URLBase>/.exec(xml)?.[1]?.trim() ?? location;
  const services: UpnpService[] = [];
  for (const block of xml.matchAll(/<service>([\s\S]*?)<\/service>/g)) {
    const type = /<serviceType>([^<]+)<\/serviceType>/.exec(block[1])?.[1]?.trim();
    const control = /<controlURL>([^<]+)<\/controlURL>/.exec(block[1])?.[1]?.trim();
    if (type && control) services.push({ type, controlUrl: new URL(control, base).toString() });
  }
  return { names, services };
}

/** Flache Antwortwerte einer SOAP-Antwort: Elementname -> Text (mit aufgelösten Zeichen wie &lt;). */
export function parseSoapResponse(xml: string): Record<string, string> {
  const body = /<(?:\w+:)?Body[^>]*>([\s\S]*)<\/(?:\w+:)?Body>/.exec(xml)?.[1] ?? xml;
  const out: Record<string, string> = {};
  for (const m of body.matchAll(/<([A-Za-z_][\w.-]*)(?:\s[^>]*)?>([^<]*)<\/\1>/g)) {
    out[m[1]] = unescapeXml(m[2]);
  }
  return out;
}

export interface TrackInfo {
  /** Bei Radio: der aktuelle Titel (aus den Stream-Daten), sonst der Titel des Stücks. */
  title: string | null;
  /** Bei Radio: der Sendername. */
  station: string | null;
  artist: string | null;
  album: string | null;
  art: string | null;
}

/** Titel, Interpret, Album und Cover aus DIDL-Lite-Metadaten. */
export function parseDidl(didl: string | undefined | null): TrackInfo {
  const text = (tag: string): string | null => {
    const m = new RegExp(`<${tag}(?:\\s[^>]*)?>([^<]*)</${tag}>`).exec(didl ?? '');
    const v = m ? unescapeXml(m[1]).trim() : '';
    return v === '' ? null : v;
  };
  return {
    station: null,
    title: text('dc:title'),
    artist: text('upnp:artist') ?? text('dc:creator'),
    album: text('upnp:album'),
    art: text('upnp:albumArtURI'),
  };
}

/** "0:03:25" oder "00:03:25.000" in Sekunden. */
export function parseClock(value: string | undefined | null): number | null {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})/.exec(value ?? '');
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : null;
}

export class UpnpClient {
  services: UpnpService[] = [];
  names: string[] = [];

  constructor(
    private readonly transport: UpnpTransport,
    readonly address: string,
  ) {}

  /** Findet das Gerät (per SSDP gezielt an die IP, oder über eine eingetragene Beschreibungs-Adresse). */
  async connect(): Promise<void> {
    let locations: string[] = [];
    if (/^https?:\/\//i.test(this.address)) {
      locations = [this.address];
    } else {
      for (const st of ['upnp:rootdevice', 'ssdp:all']) {
        const { devices } = await this.transport.search({ host: this.address, st, timeout: 3000 });
        locations = [...new Set(devices.filter((d) => d.ip === this.address).map((d) => d.location))];
        if (locations.length > 0) break;
      }
    }
    if (locations.length === 0) {
      throw new Error('Kein UPnP-Gerät unter dieser Adresse gefunden. Gerät eingeschaltet und im selben WLAN?');
    }
    this.services = [];
    this.names = [];
    for (const location of locations) {
      try {
        const res = await this.transport.request({ url: location, method: 'GET', timeout: 5000 });
        if (res.status !== 200) continue;
        const parsed = parseDescription(res.body, location);
        this.names.push(...parsed.names);
        this.services.push(...parsed.services);
      } catch {
        /* nächste Beschreibung versuchen */
      }
    }
    if (this.services.length === 0) throw new Error('Das Gerät meldet keine steuerbaren Dienste.');
  }

  has(prefix: string): boolean {
    return this.services.some((s) => s.type.startsWith(prefix));
  }

  async call(prefix: string, action: string, args: Record<string, string | number> = {}): Promise<Record<string, string>> {
    const service = this.services.find((s) => s.type.startsWith(prefix));
    if (!service) throw new Error('Dienst nicht vorhanden: ' + prefix);
    const argXml = Object.entries(args)
      .map(([k, v]) => `<${k}>${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</${k}>`)
      .join('');
    const body =
      '<?xml version="1.0"?>' +
      '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">' +
      `<s:Body><u:${action} xmlns:u="${service.type}">${argXml}</u:${action}></s:Body></s:Envelope>`;
    const res = await this.transport.request({
      url: service.controlUrl,
      method: 'POST',
      headers: { 'Content-Type': 'text/xml; charset="utf-8"', SOAPACTION: `"${service.type}#${action}"` },
      body,
      timeout: 5000,
    });
    const values = parseSoapResponse(res.body);
    if (res.status !== 200) {
      throw new Error(`${action}: ${values['errorDescription'] ?? 'Fehler ' + res.status}`);
    }
    return values;
  }
}

export type Command = 'play' | 'pause' | 'stop' | 'next' | 'prev' | 'volUp' | 'volDown';

const VOLUME_STEP = 2;

type Attempt = [prefix: string, action: string, args?: Record<string, string | number>];

const ATTEMPTS: Record<Exclude<Command, 'volUp' | 'volDown'>, Attempt[]> = {
  play: [[OH + 'Transport:', 'Play'], [OH + 'Playlist:', 'Play'], [AV + 'AVTransport:', 'Play', { InstanceID: 0, Speed: 1 }]],
  pause: [[OH + 'Transport:', 'Pause'], [OH + 'Playlist:', 'Pause'], [AV + 'AVTransport:', 'Pause', { InstanceID: 0 }]],
  stop: [[OH + 'Transport:', 'Stop'], [OH + 'Playlist:', 'Stop'], [AV + 'AVTransport:', 'Stop', { InstanceID: 0 }]],
  next: [[OH + 'Transport:', 'SkipNext'], [OH + 'Playlist:', 'Next'], [AV + 'AVTransport:', 'Next', { InstanceID: 0 }]],
  prev: [[OH + 'Transport:', 'SkipPrevious'], [OH + 'Playlist:', 'Previous'], [AV + 'AVTransport:', 'Previous', { InstanceID: 0 }]],
};

/** Führt einen Befehl aus: erst OpenHome, dann UPnP AV; der erste funktionierende Weg gewinnt. */
export async function runCommand(client: UpnpClient, cmd: Command): Promise<void> {
  let lastError: Error | null = null;
  const tryCall = async (prefix: string, action: string, args?: Record<string, string | number>): Promise<boolean> => {
    if (!client.has(prefix)) return false;
    try {
      await client.call(prefix, action, args);
      return true;
    } catch (e: any) {
      lastError = e instanceof Error ? e : new Error(String(e));
      return false;
    }
  };

  if (cmd === 'volUp' || cmd === 'volDown') {
    if (await tryCall(OH + 'Volume:', cmd === 'volUp' ? 'VolumeInc' : 'VolumeDec')) return;
    if (client.has(AV + 'RenderingControl:')) {
      try {
        const cur = Number((await client.call(AV + 'RenderingControl:', 'GetVolume', { InstanceID: 0, Channel: 'Master' }))['CurrentVolume']);
        const next = Math.max(0, Math.min(100, cur + (cmd === 'volUp' ? VOLUME_STEP : -VOLUME_STEP)));
        await client.call(AV + 'RenderingControl:', 'SetVolume', { InstanceID: 0, Channel: 'Master', DesiredVolume: next });
        return;
      } catch (e: any) {
        lastError = e instanceof Error ? e : new Error(String(e));
      }
    }
  } else {
    for (const [prefix, action, args] of ATTEMPTS[cmd]) {
      if (await tryCall(prefix, action, args)) return;
    }
  }
  throw lastError ?? new Error('Das Gerät unterstützt diesen Befehl nicht.');
}

export type TransportState = 'playing' | 'paused' | 'stopped' | 'other';

export interface DeviceStatus {
  transport: TransportState | null;
  volume: number | null;
  track: TrackInfo | null;
  position: number | null;
  duration: number | null;
  /** Mindestens eine Abfrage hat geantwortet. */
  answered: boolean;
  /** Rohdaten der Titelabfrage, zur Fehlersuche. */
  raw: string;
  /** Zusatzzustände (null = Gerät kennt es nicht). */
  mute: boolean | null;
  standby: boolean | null;
  shuffle: boolean | null;
  repeat: boolean | null;
  sourceIndex: number | null;
}

/** Stellt die Lautstärke direkt ein (0 bis 100). */
export async function setVolume(client: UpnpClient, value: number): Promise<void> {
  const v = Math.max(0, Math.min(100, Math.round(value)));
  if (client.has(OH + 'Volume:')) {
    try {
      await client.call(OH + 'Volume:', 'SetVolume', { Value: v });
      return;
    } catch (e) {
      if (!client.has(AV + 'RenderingControl:')) throw e;
    }
  }
  if (client.has(AV + 'RenderingControl:')) {
    await client.call(AV + 'RenderingControl:', 'SetVolume', { InstanceID: 0, Channel: 'Master', DesiredVolume: v });
    return;
  }
  throw new Error('Das Gerät unterstützt keine Lautstärke-Einstellung.');
}

function normalizeState(value: string | undefined): TransportState | null {
  if (!value) return null;
  const v = value.toLowerCase();
  if (v.startsWith('play')) return 'playing';
  if (v.startsWith('pause')) return 'paused';
  if (v.startsWith('stop') || v === 'no_media_present') return 'stopped';
  return 'other';
}

/** Liest Zustand, Lautstärke, Titel und Zeit; was das Gerät nicht kennt, bleibt leer. */
export async function readStatus(client: UpnpClient): Promise<DeviceStatus> {
  const status: DeviceStatus = { transport: null, volume: null, track: null, position: null, duration: null, answered: false, raw: '', mute: null, standby: null, shuffle: null, repeat: null, sourceIndex: null };
  const attempt = async <T>(fn: () => Promise<T | null>): Promise<T | null> => {
    try {
      const r = await fn();
      if (r !== null) status.answered = true;
      return r;
    } catch {
      return null;
    }
  };

  status.transport =
    (await attempt(async () =>
      client.has(OH + 'Transport:') ? normalizeState((await client.call(OH + 'Transport:', 'TransportState')).State) : null,
    )) ??
    (await attempt(async () =>
      client.has(OH + 'Playlist:') ? normalizeState((await client.call(OH + 'Playlist:', 'TransportState')).Value) : null,
    )) ??
    (await attempt(async () =>
      client.has(AV + 'AVTransport:')
        ? normalizeState((await client.call(AV + 'AVTransport:', 'GetTransportInfo', { InstanceID: 0 })).CurrentTransportState)
        : null,
    ));

  const vol = await attempt(async () => {
    if (client.has(OH + 'Volume:')) return Number((await client.call(OH + 'Volume:', 'Volume')).Value);
    if (client.has(AV + 'RenderingControl:')) {
      return Number((await client.call(AV + 'RenderingControl:', 'GetVolume', { InstanceID: 0, Channel: 'Master' })).CurrentVolume);
    }
    return null;
  });
  status.volume = vol !== null && Number.isFinite(vol) ? vol : null;

  if (client.has(OH + 'Info:')) {
    const oh = await attempt(async () => {
      const r = await client.call(OH + 'Info:', 'Track');
      status.raw = 'Track: ' + (r.Metadata ?? '').slice(0, 400);
      return parseDidl(r.Metadata);
    });
    if (oh) {
      status.track = oh;
      // Radio (z. B. Airable): "Track" nennt den Sender, der aktuelle Titel steht in "Metatext".
      const meta = await attempt(async () => {
        const r = await client.call(OH + 'Info:', 'Metatext');
        const value = r.Value ?? '';
        status.raw += '\nMetatext: ' + value.slice(0, 400);
        return value.includes('<') ? parseDidl(value).title : value.trim() || null;
      });
      if (meta) status.track = { ...oh, station: oh.title, title: meta };
    }
  }
  if (client.has(OH + 'Time:')) {
    const t = await attempt(async () => await client.call(OH + 'Time:', 'Time'));
    if (t) {
      status.position = Number.isFinite(Number(t.Seconds)) ? Number(t.Seconds) : null;
      status.duration = Number.isFinite(Number(t.Duration)) ? Number(t.Duration) : null;
    }
  }
  if ((!status.track || !status.track.title) && client.has(AV + 'AVTransport:')) {
    const p = await attempt(async () => await client.call(AV + 'AVTransport:', 'GetPositionInfo', { InstanceID: 0 }));
    if (p) {
      status.track = parseDidl(p.TrackMetaData);
      status.position = parseClock(p.RelTime);
      status.duration = parseClock(p.TrackDuration);
    }
  }
  if (status.duration === 0) status.duration = null;

  // Zusatzzustände: jeder darf einzeln fehlen
  status.mute = await attempt(async () => {
    if (client.has(OH + 'Volume:')) return toBool((await client.call(OH + 'Volume:', 'Mute')).Value);
    if (client.has(AV + 'RenderingControl:')) {
      return toBool((await client.call(AV + 'RenderingControl:', 'GetMute', { InstanceID: 0, Channel: 'Master' })).CurrentMute);
    }
    return null;
  });
  if (client.has(OH + 'Product:')) {
    status.standby = await attempt(async () => toBool((await client.call(OH + 'Product:', 'Standby')).Value));
    const idx = await attempt(async () => Number((await client.call(OH + 'Product:', 'SourceIndex')).Value));
    status.sourceIndex = idx !== null && Number.isFinite(idx) ? idx : null;
  }
  for (const prefix of [OH + 'Transport:', OH + 'Playlist:']) {
    if (!client.has(prefix) || (status.shuffle !== null && status.repeat !== null)) continue;
    status.shuffle ??= await attempt(async () => toBool((await client.call(prefix, 'Shuffle')).Value));
    status.repeat ??= await attempt(async () => toBool((await client.call(prefix, 'Repeat')).Value));
  }
  return status;
}


// ---------------------------------------------------------------------------------------------
// Zusatzfunktionen: Stumm, Standby, Quelle, Spulen, Zufall/Wiederholen, Radio-Favoriten

/** OpenHome meldet Wahrheitswerte als "true"/"false" oder "1"/"0". */
export function toBool(value: string | undefined | null): boolean | null {
  const v = (value ?? '').trim().toLowerCase();
  if (v === 'true' || v === '1') return true;
  if (v === 'false' || v === '0') return false;
  return null;
}

/** Probiert die Aufrufe der Reihe nach; der erste erfolgreiche gewinnt, sonst der letzte Fehler. */
async function firstOf(client: UpnpClient, attempts: Attempt[]): Promise<void> {
  let last: Error | null = null;
  for (const [prefix, action, args] of attempts) {
    if (!client.has(prefix)) continue;
    try {
      await client.call(prefix, action, args);
      return;
    } catch (e: any) {
      last = e instanceof Error ? e : new Error(String(e));
    }
  }
  throw last ?? new Error('Das Gerät unterstützt diese Funktion nicht.');
}

export async function setMute(client: UpnpClient, on: boolean): Promise<void> {
  await firstOf(client, [
    [OH + 'Volume:', 'SetMute', { Value: on ? 'true' : 'false' }],
    [AV + 'RenderingControl:', 'SetMute', { InstanceID: 0, Channel: 'Master', DesiredMute: on ? 1 : 0 }],
  ]);
}

export async function setStandby(client: UpnpClient, on: boolean): Promise<void> {
  await firstOf(client, [[OH + 'Product:', 'SetStandby', { Value: on ? 'true' : 'false' }]]);
}

/** Spult im aktuellen Titel zu einer Sekunde (nicht bei Radio). */
export async function seekTo(client: UpnpClient, seconds: number): Promise<void> {
  const s = Math.max(0, Math.round(seconds));
  const clock = `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
  await firstOf(client, [
    [OH + 'Transport:', 'SeekSecondAbsolute', { Value: s }],
    [OH + 'Playlist:', 'SeekSecondAbsolute', { Value: s }],
    [AV + 'AVTransport:', 'Seek', { InstanceID: 0, Unit: 'REL_TIME', Target: clock }],
  ]);
}

export async function setShuffle(client: UpnpClient, on: boolean): Promise<void> {
  const v = on ? 'true' : 'false';
  await firstOf(client, [[OH + 'Transport:', 'SetShuffle', { Value: v }], [OH + 'Playlist:', 'SetShuffle', { Value: v }]]);
}

export async function setRepeat(client: UpnpClient, on: boolean): Promise<void> {
  const v = on ? 'true' : 'false';
  await firstOf(client, [[OH + 'Transport:', 'SetRepeat', { Value: v }], [OH + 'Playlist:', 'SetRepeat', { Value: v }]]);
}

export interface SourceInfo {
  index: number;
  name: string;
  /** OpenHome-Typ, z. B. "Playlist", "Radio", "Analog", "Digital", "UpnpAv", "Spotify". */
  type: string;
}

/** Sichtbare Quellen des Geräts (OpenHome "Product"). Leer, wenn das Gerät den Dienst nicht hat. */
export async function readSources(client: UpnpClient): Promise<SourceInfo[]> {
  if (!client.has(OH + 'Product:')) return [];
  const count = Number((await client.call(OH + 'Product:', 'SourceCount')).Value);
  const out: SourceInfo[] = [];
  for (let i = 0; i < (Number.isFinite(count) ? Math.min(count, 40) : 0); i++) {
    try {
      const r = await client.call(OH + 'Product:', 'Source', { Index: i });
      if (toBool(r.Visible) === false) continue;
      out.push({ index: i, name: (r.Name || r.SystemName || 'Quelle ' + (i + 1)).trim(), type: (r.Type ?? '').trim() });
    } catch {
      /* diese Quelle überspringen */
    }
  }
  return out;
}

export async function setSource(client: UpnpClient, index: number): Promise<void> {
  await firstOf(client, [[OH + 'Product:', 'SetSourceIndex', { Value: index }]]);
}

export interface RadioStation {
  id: number;
  uri: string;
  name: string;
  art: string | null;
}

/** Ids stehen als Base64 von 32-Bit-Zahlen (Big Endian) in "IdArray". */
export function decodeIdArray(base64: string | undefined | null): number[] {
  if (!base64) return [];
  try {
    const bin = atob(base64.trim());
    const ids: number[] = [];
    for (let i = 0; i + 3 < bin.length; i += 4) {
      ids.push(((bin.charCodeAt(i) << 24) | (bin.charCodeAt(i + 1) << 16) | (bin.charCodeAt(i + 2) << 8) | bin.charCodeAt(i + 3)) >>> 0);
    }
    return ids;
  } catch {
    return [];
  }
}

/** Liest die Sender-Liste aus der Antwort von "ReadList". */
export function parseChannelList(xml: string | undefined | null): RadioStation[] {
  const out: RadioStation[] = [];
  for (const m of (xml ?? '').matchAll(/<Entry>([\s\S]*?)<\/Entry>/g)) {
    const id = Number(/<Id>(\d+)<\/Id>/.exec(m[1])?.[1]);
    const didl = unescapeXml(/<Metadata>([^<]*)<\/Metadata>/.exec(m[1])?.[1] ?? '');
    const meta = parseDidl(didl);
    // Manche Geräte (z. B. Airable-Sender) tragen die Adresse nur im Metadaten-Eintrag <res> ein.
    const res = unescapeXml(/<res(?:\s[^>]*)?>([^<]*)<\/res>/.exec(didl)?.[1] ?? '').trim();
    const uri = unescapeXml(/<Uri>([^<]*)<\/Uri>/.exec(m[1])?.[1] ?? '').trim() || res;
    if (Number.isFinite(id)) out.push({ id, uri, name: meta.title ?? '', art: meta.art });
  }
  return out;
}

/**
 * Entfernt Platzhalter am Listenende: Einträge ohne Adresse, ohne Namen, ohne Id sowie Doppelte.
 * (Das Gerät meldet in der Id-Liste auch freie oder gelöschte Plätze.)
 */
export function cleanStations(list: RadioStation[]): RadioStation[] {
  const seen = new Set<string>();
  const out: RadioStation[] = [];
  for (const s of list) {
    // Freie Plätze haben weder Namen noch Adresse; Einträge mit Namen gelten als echte Sender.
    if ((s.name ?? '').trim() === '' || s.id === 0) continue;
    const key = s.id + '|' + s.name;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

/** Radio-Favoriten (OpenHome "Radio"). Leer, wenn das Gerät den Dienst nicht hat. */
export async function readRadio(client: UpnpClient, info?: { text: string }): Promise<RadioStation[]> {
  if (!client.has(OH + 'Radio:')) {
    if (info) info.text = 'Das Gerät meldet keinen Radio-Dienst (OpenHome Radio).';
    return [];
  }
  const ids = decodeIdArray((await client.call(OH + 'Radio:', 'IdArray')).Array);
  if (ids.length === 0) {
    if (info) info.text = 'Die Id-Liste des Geräts ist leer.';
    return [];
  }
  const list = await client.call(OH + 'Radio:', 'ReadList', { IdList: ids.slice(0, 200).join(' ') });
  const parsed = parseChannelList(list.ChannelList);
  const kept = cleanStations(parsed);
  if (info) info.text = `Ids: ${ids.length}, gelesen: ${parsed.length}, angezeigt: ${kept.length}. Antwort: ${String(list.ChannelList ?? '').slice(0, 300)}`;
  return kept;
}

/** Schaltet auf die Radio-Quelle (falls nötig) und spielt den Sender. */
export async function playStation(client: UpnpClient, station: RadioStation, radioSource: SourceInfo | null, currentIndex: number | null): Promise<void> {
  if (radioSource && radioSource.index !== currentIndex) await setSource(client, radioSource.index);
  await client.call(OH + 'Radio:', 'SetId', { Value: station.id, Uri: station.uri });
  await client.call(OH + 'Radio:', 'Play');
}
