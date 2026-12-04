import { Injectable, computed, inject, signal } from '@angular/core';
import { decodeAdvertisement } from './decode';
import { HistoryService } from './history.service';
import { load, save } from './storage';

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
const HIDDEN_KEY = 'raumklima.hidden';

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

  private readonly history = inject(HistoryService);
  private readonly handles = new Map<string, any>();
  private readonly listeners = new Map<string, (e: any) => void>();
  private readonly names = load<Record<string, string>>(NAMES_KEY, {});
  private readonly versions = load<Record<string, string>>(VERSIONS_KEY, {});
  private hidden = load<string[]>(HIDDEN_KEY, []);

  constructor() {
    setInterval(() => this.now.set(Date.now()), 1000);
    void this.restore();
  }

  isLive(sensor: Sensor): boolean {
    return sensor.lastSeen !== null && this.now() - sensor.lastSeen < 120000;
  }

  /** Zuvor freigegebene Sensoren wieder aufnehmen (falls der Browser getDevices() anbietet). */
  private async restore(): Promise<void> {
    const bt = (navigator as any).bluetooth;
    if (!bt || typeof bt.getDevices !== 'function') return;
    try {
      const devices: any[] = await bt.getDevices();
      for (const device of devices) {
        if (this.hidden.includes(device.id as string)) continue;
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
      const id = device.id as string;
      if (this.hidden.includes(id)) {
        this.hidden = this.hidden.filter((h) => h !== id);
        save(HIDDEN_KEY, this.hidden);
      }
      await this.attach(device, true);
      this.select(id);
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

  /** Entfernt einen Sensor aus der App (Verlauf und Namen werden gelöscht). */
  remove(id: string): void {
    const device = this.handles.get(id);
    const listener = this.listeners.get(id);
    if (device && listener) device.removeEventListener('advertisementreceived', listener);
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
    this.handles.delete(id);
    this.listeners.delete(id);

    if (!this.hidden.includes(id)) {
      this.hidden.push(id);
      save(HIDDEN_KEY, this.hidden);
    }
    delete this.names[id];
    delete this.versions[id];
    save(NAMES_KEY, this.names);
    save(VERSIONS_KEY, this.versions);
    this.history.clear(id);

    this.sensors.update((list) => list.filter((s) => s.id !== id));
    if (this.selectedId() === id) {
      const first = this.sensors()[0];
      if (first) {
        this.select(first.id);
      } else {
        this.selectedId.set(null);
        save(SELECTED_KEY, null);
      }
    }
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
      const listener = (e: any) => this.onAdvertisement(id, e);
      this.listeners.set(id, listener);
      device.addEventListener('advertisementreceived', listener);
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
    if (!this.handles.has(id)) return;
    const reading = decodeAdvertisement(
      toBytes(e.serviceData?.get(SB_SERVICE)),
      toBytes(e.manufacturerData?.get(SB_COMPANY)),
    );
    const patch: Partial<Sensor> = { rssi: typeof e.rssi === 'number' ? e.rssi : null };
    if (reading.temp !== null && reading.hum !== null) {
      patch.temp = reading.temp;
      patch.hum = reading.hum;
      patch.lastSeen = Date.now();
      this.history.record(id, reading.temp, reading.hum);
    }
    if (reading.battery !== null) patch.battery = reading.battery;
    this.patch(id, patch);
  }

  private patch(id: string, changes: Partial<Sensor>): void {
    this.sensors.update((list) => list.map((s) => (s.id === id ? { ...s, ...changes } : s)));
  }
}
