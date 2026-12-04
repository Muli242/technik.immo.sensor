import { Injectable, computed, signal } from '@angular/core';
import { decodeAdvertisement } from './decode';

export interface Sensor {
  id: string;
  name: string;
  deviceName: string;
  temp: number | null;
  hum: number | null;
  battery: number | null;
  rssi: number | null;
  version: string | null;
  versionBusy: boolean;
  lastSeen: number | null;
}

const SB_COMPANY = 0x0969;
const SB_SERVICE = '0000fd3d-0000-1000-8000-00805f9b34fb';
const SB_GATT = 'cba20d00-224d-11e6-9fb8-0002a5d5c51b';
const SB_TX = 'cba20002-224d-11e6-9fb8-0002a5d5c51b';
const SB_RX = 'cba20003-224d-11e6-9fb8-0002a5d5c51b';

const NAMES_KEY = 'raumklima.names';
const VERSIONS_KEY = 'raumklima.versions';
const SELECTED_KEY = 'raumklima.selected';

function load<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function save(key: string, value: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* Speichern ist optional */
  }
}

function toBytes(dv: DataView | null | undefined): Uint8Array | null {
  return dv ? new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength) : null;
}

@Injectable({ providedIn: 'root' })
export class SwitchbotService {
  readonly supported = typeof navigator !== 'undefined' && !!(navigator as any).bluetooth;

  readonly sensors = signal<Sensor[]>([]);
  readonly selectedId = signal<string | null>(load<string | null>(SELECTED_KEY, null));
  readonly error = signal<string | null>(null);
  readonly now = signal(Date.now());

  readonly selected = computed(() => {
    const list = this.sensors();
    return list.find((s) => s.id === this.selectedId()) ?? list[0] ?? null;
  });

  private readonly handles = new Map<string, any>();
  private readonly names = load<Record<string, string>>(NAMES_KEY, {});
  private readonly versions = load<Record<string, string>>(VERSIONS_KEY, {});

  constructor() {
    setInterval(() => this.now.set(Date.now()), 1000);
    void this.restore();
  }

  /** Zuvor freigegebene Sensoren wieder aufnehmen (falls der Browser getDevices() anbietet). */
  private async restore(): Promise<void> {
    const bt = (navigator as any).bluetooth;
    if (!bt || typeof bt.getDevices !== 'function') return;
    try {
      const devices: any[] = await bt.getDevices();
      for (const device of devices) {
        await this.attach(device, false);
      }
    } catch {
      /* Kein Problem: dann einmalig über "Sensor hinzufügen" auswählen */
    }
  }

  async addSensor(): Promise<void> {
    this.error.set(null);
    const bt = (navigator as any).bluetooth;
    if (!bt) {
      this.error.set('Dieser Browser unterstützt kein Web Bluetooth. Bitte Chrome auf Android verwenden.');
      return;
    }
    try {
      const device = await bt.requestDevice({
        filters: [{ manufacturerData: [{ companyIdentifier: SB_COMPANY }] }],
        optionalServices: [0xfd3d, SB_GATT],
        optionalManufacturerData: [SB_COMPANY],
      });
      await this.attach(device, true);
      this.select(device.id as string);
    } catch (e: any) {
      if (e?.name !== 'NotFoundError') {
        this.error.set('Sensor konnte nicht hinzugefügt werden: ' + (e?.message ?? e));
      }
    }
  }

  select(id: string): void {
    this.selectedId.set(id);
    save(SELECTED_KEY, id);
  }

  rename(id: string, name: string): void {
    this.names[id] = name;
    save(NAMES_KEY, this.names);
    this.patch(id, { name });
  }

  /** Fragt die Firmware-Version per GATT ab (kurze Verbindung, danach wieder getrennt). */
  async readVersion(id: string): Promise<void> {
    const device = this.handles.get(id);
    if (!device?.gatt) return;
    this.patch(id, { versionBusy: true });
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
        this.versions[id] = version;
        save(VERSIONS_KEY, this.versions);
        this.patch(id, { version, battery: response[1] & 0x7f });
      }
    } catch (e: any) {
      this.error.set('Version konnte nicht gelesen werden: ' + (e?.message ?? e));
    } finally {
      try {
        device.gatt.disconnect();
      } catch {
        /* bereits getrennt */
      }
      this.patch(id, { versionBusy: false });
    }
  }

  private async attach(device: any, queryVersion: boolean): Promise<void> {
    const id = device.id as string;

    if (!this.handles.has(id)) {
      this.handles.set(id, device);
      if (!this.sensors().some((s) => s.id === id)) {
        this.sensors.update((list) => [
          ...list,
          {
            id,
            name: this.names[id] ?? device.name ?? 'Sensor ' + (list.length + 1),
            deviceName: device.name ?? '',
            temp: null,
            hum: null,
            battery: null,
            rssi: null,
            version: this.versions[id] ?? null,
            versionBusy: false,
            lastSeen: null,
          },
        ]);
      }
      device.addEventListener('advertisementreceived', (e: any) => this.onAdvertisement(id, e));
    }

    if (typeof device.watchAdvertisements !== 'function') {
      this.error.set(
        'Dieser Browser kann keine Bluetooth-Pakete mitlesen. In Chrome unter chrome://flags die Option "Experimental Web Platform features" aktivieren.',
      );
      return;
    }
    try {
      await device.watchAdvertisements();
    } catch (e: any) {
      this.error.set('Bluetooth-Lauschen fehlgeschlagen: ' + (e?.message ?? e));
    }

    if (queryVersion && !this.versions[id]) {
      void this.readVersion(id);
    }
  }

  private onAdvertisement(id: string, e: any): void {
    const reading = decodeAdvertisement(
      toBytes(e.serviceData?.get(SB_SERVICE)),
      toBytes(e.manufacturerData?.get(SB_COMPANY)),
    );
    const patch: Partial<Sensor> = { rssi: typeof e.rssi === 'number' ? e.rssi : null };
    if (reading.temp !== null && reading.hum !== null) {
      patch.temp = reading.temp;
      patch.hum = reading.hum;
      patch.lastSeen = Date.now();
    }
    if (reading.battery !== null) patch.battery = reading.battery;
    this.patch(id, patch);
  }

  private patch(id: string, changes: Partial<Sensor>): void {
    this.sensors.update((list) => list.map((s) => (s.id === id ? { ...s, ...changes } : s)));
  }
}
