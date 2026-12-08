import { Injectable, computed, inject, signal } from '@angular/core';
import { decodeAdvertisement, macFromManufacturer, macToBytes } from './decode';
import { HistoryService } from './history.service';
import { load, save } from './storage';

/**
 * Ein Sensor der App.
 * `id` ist die MAC-Adresse des Sensors (stabil). Bis das erste Bluetooth-Paket eintrifft und die MAC
 * bekannt ist, steht dort vorübergehend "pending:<Geräte-ID von Chrome>".
 */
export interface Sensor {
  id: string;
  name: string;
  /** Chrome-interne Geräte-ID des zuletzt verwendeten Zugriffs (wechselt, die MAC nicht). */
  deviceId: string | null;
  /** true, solange die App aktiv auf Pakete dieses Sensors lauscht (auch wenn er gerade nicht in Reichweite ist). */
  watching: boolean;
  temp: number | null;
  hum: number | null;
  battery: number | null;
  rssi: number | null;
  version: string | null;
  versionBusy: boolean;
  lastSeen: number | null;
}

/** Eintrag der dauerhaft gespeicherten Tabelle gemerkter Sensoren. */
interface Known {
  mac: string;
  name: string;
  version: string | null;
  deviceId: string | null;
}

const SB_COMPANY = 0x0969;
const SB_SERVICE = '0000fd3d-0000-1000-8000-00805f9b34fb';
const SB_GATT = 'cba20d00-224d-11e6-9fb8-0002a5d5c51b';
const SB_TX = 'cba20002-224d-11e6-9fb8-0002a5d5c51b';
const SB_RX = 'cba20003-224d-11e6-9fb8-0002a5d5c51b';

const PENDING = 'pending:';
const LIVE_MS = 120000;
const RETRY_MS = 20000;
const KNOWN_KEY = 'raumklima.known';
const SELECTED_KEY = 'raumklima.selected';
const HIDDEN_KEY = 'raumklima.hidden';
// Schlüssel der Vorversion (Zuordnung über die Chrome-Geräte-ID), nur noch zum Übernehmen
const LEGACY_NAMES_KEY = 'raumklima.names';
const LEGACY_VERSIONS_KEY = 'raumklima.versions';

function toBytes(dv: DataView | null | undefined): Uint8Array | null {
  return dv ? new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength) : null;
}

@Injectable({ providedIn: 'root' })
export class SwitchbotService {
  readonly supported = typeof navigator !== 'undefined' && !!(navigator as any).bluetooth;
  /** Ob Chrome zuvor freigegebene Sensoren ohne neuen Auswahldialog wieder herausgibt (getDevices). */
  readonly autoSupported =
    typeof navigator !== 'undefined' && typeof (navigator as any).bluetooth?.getDevices === 'function';

  readonly sensors = signal<Sensor[]>([]);
  readonly selectedId = signal<string | null>(load<string | null>(SELECTED_KEY, null));
  readonly error = signal<string | null>(null);
  /** Anzahl der von Chrome freigegebenen Geräte beim letzten Suchlauf (null = noch nicht geprüft oder nicht möglich). */
  readonly granted = signal<number | null>(null);
  readonly canWatch = typeof (globalThis as any).BluetoothDevice !== 'undefined' &&
    'watchAdvertisements' in (globalThis as any).BluetoothDevice.prototype;
  readonly now = signal(Date.now());

  readonly selected = computed(() => {
    const list = this.sensors();
    return list.find((s) => s.id === this.selectedId()) ?? list[0] ?? null;
  });

  private readonly history = inject(HistoryService);
  private readonly handles = new Map<string, any>();
  private readonly listeners = new Map<string, (e: any) => void>();
  private readonly watchers = new Map<string, AbortController>();
  private readonly legacyNames = load<Record<string, string>>(LEGACY_NAMES_KEY, {});
  private readonly legacyVersions = load<Record<string, string>>(LEGACY_VERSIONS_KEY, {});
  private hidden = load<string[]>(HIDDEN_KEY, []);
  private connecting = false;

  constructor() {
    // Gemerkte Sensoren stehen sofort in der Liste, auch bevor sie wiedergefunden wurden.
    const known = load<Known[]>(KNOWN_KEY, []);
    this.sensors.set(known.map((k) => this.blank(k.mac, k.name, k.deviceId, k.version)));
    setInterval(() => this.now.set(Date.now()), 1000);

    // Automatisch koppeln: beim Start, beim Zurückkehren in die App und solange der gewählte Sensor fehlt.
    void this.autoConnect();
    setInterval(() => {
      const s = this.selected();
      if (s && !this.isLive(s)) void this.autoConnect();
    }, RETRY_MS);
    if (typeof document !== 'undefined') {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') void this.autoConnect();
      });
      window.addEventListener('pageshow', () => void this.autoConnect());
    }
  }

  isLive(sensor: Sensor): boolean {
    return sensor.lastSeen !== null && this.now() - sensor.lastSeen < LIVE_MS;
  }

  /** MAC-Adresse des Sensors, oder null solange sie noch nicht empfangen wurde. */
  macOf(sensor: Sensor): string | null {
    return sensor.id.startsWith(PENDING) ? null : sensor.id;
  }

  private blank(id: string, name: string, deviceId: string | null, version: string | null): Sensor {
    return {
      id,
      name,
      deviceId,
      watching: false,
      temp: null,
      hum: null,
      battery: null,
      rssi: null,
      version,
      versionBusy: false,
      lastSeen: null,
    };
  }

  /** Speichert die Tabelle der gemerkten Sensoren (MAC, Name, Version, letzte Geräte-ID). */
  private persistKnown(): void {
    const known: Known[] = this.sensors()
      .filter((s) => !s.id.startsWith(PENDING))
      .map((s) => ({ mac: s.id, name: s.name, version: s.version, deviceId: s.deviceId }));
    save(KNOWN_KEY, known);
  }

  /**
   * Nimmt alle Sensoren wieder auf, für die Chrome noch eine Freigabe hat, und lauscht auf ihre Pakete.
   * Der gewählte Sensor kommt zuerst dran, bereits aktive Sensoren werden nicht gestört.
   * Läuft ohne Auswahldialog; was Chrome nicht herausgibt, bleibt über "Verbinden" erreichbar.
   */
  async autoConnect(): Promise<void> {
    const bt = (navigator as any).bluetooth;
    if (!bt || typeof bt.getDevices !== 'function' || this.connecting) return;
    this.connecting = true;
    try {
      const devices: any[] = await bt.getDevices();
      this.granted.set(devices.length);
      const first = this.selected()?.deviceId ?? null;
      devices.sort((a, b) => Number(b.id === first) - Number(a.id === first));
      for (const device of devices) {
        const id = device.id as string;
        if (this.hidden.includes(id)) continue;
        const sensor = this.sensors().find((s) => s.deviceId === id);
        if (sensor && this.isLive(sensor)) continue;
        await this.attach(device, { silent: true });
      }
    } catch {
      /* Dann bleibt "Verbinden" bei den gemerkten Sensoren */
    } finally {
      this.connecting = false;
    }
  }

  private unhide(deviceId: string): void {
    if (this.hidden.includes(deviceId)) {
      this.hidden = this.hidden.filter((h) => h !== deviceId);
      save(HIDDEN_KEY, this.hidden);
    }
  }

  /** Neuen Sensor über den Auswahldialog von Chrome hinzufügen. */
  async addSensor(): Promise<void> {
    this.error.set(null);
    const bt = (navigator as any).bluetooth;
    if (!bt) {
      this.error.set('Dieser Browser unterstützt kein Web Bluetooth. Bitte Chrome auf Android verwenden.');
      return;
    }
    // Bereits aktive Sensoren werden im Dialog ausgeblendet.
    const exclusionFilters = this.sensors()
      .filter((s) => s.watching && !s.id.startsWith(PENDING))
      .map((s) => ({ manufacturerData: [{ companyIdentifier: SB_COMPANY, dataPrefix: macToBytes(s.id) }] }));
    try {
      const options: any = {
        filters: [{ manufacturerData: [{ companyIdentifier: SB_COMPANY }] }],
        optionalServices: [0xfd3d, SB_GATT],
        optionalManufacturerData: [SB_COMPANY],
      };
      if (exclusionFilters.length > 0) options.exclusionFilters = exclusionFilters;
      const device = await bt.requestDevice(options);
      this.unhide(device.id as string);
      const id = await this.attach(device, { queryVersion: true });
      this.setSelected(id);
    } catch (e: any) {
      if (e?.name !== 'NotFoundError') {
        this.error.set('Sensor konnte nicht hinzugefügt werden: ' + (e?.message ?? e));
      }
    }
  }

  /** Gemerkten Sensor erneut verbinden: Der Dialog zeigt nur dieses eine Gerät (Filter auf die MAC). */
  async reconnect(id: string): Promise<void> {
    this.error.set(null);
    const bt = (navigator as any).bluetooth;
    const sensor = this.sensors().find((s) => s.id === id);
    const mac = sensor ? this.macOf(sensor) : null;
    if (!bt || !mac) return;
    try {
      const device = await bt.requestDevice({
        filters: [{ manufacturerData: [{ companyIdentifier: SB_COMPANY, dataPrefix: macToBytes(mac) }] }],
        optionalServices: [0xfd3d, SB_GATT],
        optionalManufacturerData: [SB_COMPANY],
      });
      this.unhide(device.id as string);
      await this.attach(device, { linkTo: id });
    } catch (e: any) {
      if (e?.name !== 'NotFoundError') {
        this.error.set('Verbinden fehlgeschlagen: ' + (e?.message ?? e));
      }
    }
  }

  /** Wählt einen Sensor aus (Dropdown, Wischen) und versucht ihn automatisch zu koppeln, falls er fehlt. */
  select(id: string): void {
    this.setSelected(id);
    const sensor = this.sensors().find((s) => s.id === id);
    if (sensor && !this.isLive(sensor)) void this.autoConnect();
  }

  /** Wählt den nächsten (1) oder vorigen (-1) Sensor der Liste, am Ende geht es von vorn los. */
  step(delta: 1 | -1): void {
    const list = this.sensors();
    if (list.length < 2) return;
    const current = this.selected();
    const i = Math.max(0, list.findIndex((s) => s.id === current?.id));
    this.select(list[(i + delta + list.length) % list.length].id);
  }

  private setSelected(id: string): void {
    this.selectedId.set(id);
    save(SELECTED_KEY, id);
  }

  rename(id: string, name: string): void {
    this.patch(id, { name });
    this.persistKnown();
  }

  /** Entfernt einen Sensor aus der App (gemerkter Eintrag, Name und Verlauf werden gelöscht). */
  remove(id: string): void {
    const sensor = this.sensors().find((s) => s.id === id);
    if (!sensor) return;

    const deviceId = sensor.deviceId;
    if (deviceId) {
      const device = this.handles.get(deviceId);
      const listener = this.listeners.get(deviceId);
      if (device && listener) device.removeEventListener('advertisementreceived', listener);
      this.watchers.get(deviceId)?.abort();
      this.watchers.delete(deviceId);
      try {
        device?.gatt?.disconnect();
      } catch {
        /* bereits getrennt */
      }
      try {
        if (typeof device?.forget === 'function') {
          Promise.resolve(device.forget()).catch(() => undefined);
        }
      } catch {
        /* nicht unterstützt */
      }
      this.handles.delete(deviceId);
      this.listeners.delete(deviceId);
      if (!this.hidden.includes(deviceId)) {
        this.hidden.push(deviceId);
        save(HIDDEN_KEY, this.hidden);
      }
    }

    this.history.clear(id);
    this.sensors.update((list) => list.filter((s) => s.id !== id));
    this.persistKnown();

    if (this.selectedId() === id) {
      const first = this.sensors()[0];
      if (first) {
        this.setSelected(first.id);
      } else {
        this.selectedId.set(null);
        save(SELECTED_KEY, null);
      }
    }
  }

  /** Fragt die Firmware-Version per GATT ab (kurze Verbindung, danach wieder getrennt). */
  async readVersion(id: string): Promise<void> {
    const sensor = this.sensors().find((s) => s.id === id);
    const deviceId = sensor?.deviceId ?? null;
    const device = deviceId ? this.handles.get(deviceId) : null;
    if (!deviceId || !device?.gatt) {
      this.error.set('Version kann nur gelesen werden, wenn der Sensor verbunden ist.');
      return;
    }
    // Über die Geräte-ID patchen: Die Sensor-ID kann sich währenddessen von "pending" auf die MAC ändern.
    this.patchDevice(deviceId, { versionBusy: true });
    try {
      const server = await device.gatt.connect();
      const service = await server.getPrimaryService(SB_GATT);
      const rx = await service.getCharacteristic(SB_RX);
      const tx = await service.getCharacteristic(SB_TX);
      await rx.startNotifications();

      const response = await new Promise<Uint8Array>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error('keine Antwort vom Sensor')), 6000);
        rx.addEventListener(
          'characteristicvaluechanged',
          (ev: any) => {
            clearTimeout(timer);
            resolve(toBytes(ev.target.value as DataView) as Uint8Array);
          },
          { once: true },
        );
        tx.writeValue(new Uint8Array([0x57, 0x02])).catch((err: unknown) => {
          clearTimeout(timer);
          reject(err);
        });
      });

      if (response.length >= 3 && response[0] === 1) {
        const version = 'V' + (response[2] / 10).toFixed(1);
        this.patchDevice(deviceId, { version, battery: response[1] & 0x7f });
        this.persistKnown();
      }
    } catch (e: any) {
      this.error.set('Version konnte nicht gelesen werden: ' + (e?.message ?? e));
    } finally {
      try {
        device.gatt.disconnect();
      } catch {
        /* bereits getrennt */
      }
      this.patchDevice(deviceId, { versionBusy: false });
    }
  }

  /** Startet (oder erneuert) das Mitlesen der Pakete eines Geräts. */
  private async watch(device: any, silent: boolean): Promise<void> {
    const deviceId = device.id as string;
    if (typeof device.watchAdvertisements !== 'function') {
      if (!silent) {
        this.error.set(
          'Dieser Browser kann keine Bluetooth-Pakete mitlesen. In Chrome unter chrome://flags die Option "Experimental Web Platform features" aktivieren.',
        );
      }
      return;
    }
    this.watchers.get(deviceId)?.abort();
    const controller = new AbortController();
    this.watchers.set(deviceId, controller);
    try {
      await device.watchAdvertisements({ signal: controller.signal });
      this.patchDevice(deviceId, { watching: true });
    } catch (e: any) {
      if (e?.name === 'AbortError') return;
      this.patchDevice(deviceId, { watching: false });
      if (!silent) this.error.set('Bluetooth-Lauschen fehlgeschlagen: ' + (e?.message ?? e));
    }
  }

  /**
   * Nimmt ein von Chrome freigegebenes Gerät auf und lauscht auf seine Pakete.
   * Gibt die ID des zugehörigen Sensors zurück.
   */
  private async attach(
    device: any,
    options: { linkTo?: string; queryVersion?: boolean; silent?: boolean } = {},
  ): Promise<string> {
    const deviceId = device.id as string;

    // Zugehörigen Sensor suchen: ausdrücklich verknüpft, über die letzte Geräte-ID, sonst neu (vorläufig).
    let sensorId =
      options.linkTo ?? this.sensors().find((s) => s.deviceId === deviceId)?.id ?? null;
    if (sensorId === null) {
      sensorId = PENDING + deviceId;
      if (!this.sensors().some((s) => s.id === sensorId)) {
        const name =
          this.legacyNames[deviceId] ?? device.name ?? 'Sensor ' + (this.sensors().length + 1);
        this.sensors.update((list) => [
          ...list,
          this.blank(sensorId as string, name, deviceId, this.legacyVersions[deviceId] ?? null),
        ]);
      }
    }
    // Hat ein anderer Sensor noch dieselbe Geräte-ID, wird diese Verknüpfung gelöst
    // (vorläufige Einträge fallen dabei weg).
    const ownId = sensorId;
    this.sensors.update((l) =>
      l
        .filter((s) => !(s.id.startsWith(PENDING) && s.deviceId === deviceId && s.id !== ownId))
        .map((s) => (s.id !== ownId && s.deviceId === deviceId ? { ...s, deviceId: null, watching: false } : s)),
    );
    this.patch(sensorId, { deviceId });

    if (!this.handles.has(deviceId)) {
      this.handles.set(deviceId, device);
      const listener = (e: any) => this.onAdvertisement(deviceId, e);
      this.listeners.set(deviceId, listener);
      device.addEventListener('advertisementreceived', listener);
    }

    await this.watch(device, options.silent ?? false);
    this.persistKnown();

    const current = this.sensors().find((s) => s.deviceId === deviceId);
    if (options.queryVersion && current && !current.version) {
      void this.readVersion(current.id);
    }
    return current?.id ?? sensorId;
  }

  private onAdvertisement(deviceId: string, e: any): void {
    if (!this.handles.has(deviceId)) return;
    const manufacturer = toBytes(e.manufacturerData?.get(SB_COMPANY));
    const reading = decodeAdvertisement(toBytes(e.serviceData?.get(SB_SERVICE)), manufacturer);

    const mac = macFromManufacturer(manufacturer);
    if (mac) this.bind(deviceId, mac);

    const sensor = this.sensors().find((s) => s.deviceId === deviceId);
    if (!sensor) return;

    const patch: Partial<Sensor> = { rssi: typeof e.rssi === 'number' ? e.rssi : null, watching: true };
    if (reading.temp !== null && reading.hum !== null) {
      patch.temp = reading.temp;
      patch.hum = reading.hum;
      patch.lastSeen = Date.now();
      if (!sensor.id.startsWith(PENDING)) this.history.record(sensor.id, reading.temp, reading.hum);
    }
    if (reading.battery !== null) patch.battery = reading.battery;
    this.patch(sensor.id, patch);
  }

  /**
   * Ordnet ein Gerät anhand seiner MAC-Adresse dem richtigen Sensor zu.
   * - Ist die MAC schon gemerkt (auch wenn Chrome eine neue Geräte-ID vergeben hat), wird dieser Eintrag
   *   mit Name, Version und Verlauf wieder verwendet.
   * - Sonst bekommt der vorläufige Sensor die MAC als dauerhafte ID.
   */
  private bind(deviceId: string, mac: string): void {
    const list = this.sensors();
    const current = list.find((s) => s.deviceId === deviceId);
    if (!current || current.id === mac) return;

    const target = list.find((s) => s.id === mac);
    const currentPending = current.id.startsWith(PENDING);
    const wasSelected = this.selectedId() === current.id;

    if (currentPending && target) {
      // Gemerkter Sensor wiedergefunden: vorläufigen Eintrag verwerfen, gemerkten verbinden.
      this.sensors.update((l) =>
        l
          .filter((s) => s.id !== current.id)
          .map((s) => (s.id === mac ? { ...s, deviceId, watching: true } : s)),
      );
      this.history.move(deviceId, mac);
      if (wasSelected) this.setSelected(mac);
    } else if (currentPending) {
      // Neuer Sensor: die MAC wird zur dauerhaften ID.
      this.sensors.update((l) => l.map((s) => (s.id === current.id ? { ...s, id: mac } : s)));
      this.history.move(deviceId, mac);
      if (wasSelected) this.setSelected(mac);
    } else {
      // Das Gerät meldet eine andere MAC als gemerkt: alte Verknüpfung lösen.
      this.patch(current.id, { deviceId: null, watching: false });
      if (target) {
        this.patch(mac, { deviceId, watching: true });
      } else {
        this.sensors.update((l) => [
          ...l,
          { ...this.blank(mac, 'Sensor ' + (l.length + 1), deviceId, null), watching: true },
        ]);
      }
    }

    // Einträge der Vorversion (Zuordnung über die Geräte-ID) sind jetzt übernommen.
    if (deviceId in this.legacyNames || deviceId in this.legacyVersions) {
      delete this.legacyNames[deviceId];
      delete this.legacyVersions[deviceId];
      save(LEGACY_NAMES_KEY, this.legacyNames);
      save(LEGACY_VERSIONS_KEY, this.legacyVersions);
    }
    this.persistKnown();
  }

  private patch(id: string, changes: Partial<Sensor>): void {
    this.sensors.update((list) => list.map((s) => (s.id === id ? { ...s, ...changes } : s)));
  }

  private patchDevice(deviceId: string, changes: Partial<Sensor>): void {
    this.sensors.update((list) => list.map((s) => (s.deviceId === deviceId ? { ...s, ...changes } : s)));
  }
}
