import { Capacitor } from '@capacitor/core';
import { BleClient } from '@capacitor-community/bluetooth-le';

/**
 * Bluetooth der nativen Android-App (Capacitor-Plugin "bluetooth-le").
 * Im Browser (PWA) wird dieses Modul nicht benutzt, dort arbeitet Web Bluetooth.
 */
export const isNative: boolean = Capacitor.isNativePlatform();

/** Ein empfangenes Bluetooth-Paket, bereits auf Bytes reduziert. */
export interface NativeAdvertisement {
  /** Geräte-Adresse laut Android (die MAC-Adresse). */
  deviceId: string;
  rssi: number | null;
  /** Hersteller-Daten (SwitchBot 0x0969) ohne die Hersteller-Kennung. */
  manufacturer: Uint8Array | null;
  /** Service-Daten (FD3D). */
  service: Uint8Array | null;
}

const SB_COMPANY = 0x0969;
const SB_GATT = 'cba20d00-224d-11e6-9fb8-0002a5d5c51b';
const SB_TX = 'cba20002-224d-11e6-9fb8-0002a5d5c51b';
const SB_RX = 'cba20003-224d-11e6-9fb8-0002a5d5c51b';

function bytes(dv: DataView | undefined | null): Uint8Array | null {
  return dv ? new Uint8Array(dv.buffer, dv.byteOffset, dv.byteLength) : null;
}

/** Wandelt ein Scan-Ergebnis des Plugins in ein NativeAdvertisement um. */
export function convertScanResult(result: any): NativeAdvertisement {
  let manufacturer: Uint8Array | null = null;
  for (const [key, value] of Object.entries(result.manufacturerData ?? {})) {
    if (Number(key) === SB_COMPANY) manufacturer = bytes(value as DataView);
  }
  let service: Uint8Array | null = null;
  for (const [key, value] of Object.entries(result.serviceData ?? {})) {
    if (key.toLowerCase().startsWith('0000fd3d')) service = bytes(value as DataView);
  }
  return {
    deviceId: result.device?.deviceId as string,
    rssi: typeof result.rssi === 'number' ? result.rssi : null,
    manufacturer,
    service,
  };
}

export async function nativeScanStart(onAdvertisement: (a: NativeAdvertisement) => void): Promise<void> {
  // Ohne Standortfreigabe: Die App sucht nur nach Geräten, nicht nach Orten.
  await BleClient.initialize({ androidNeverForLocation: true });
  await BleClient.requestLEScan({ allowDuplicates: true, scanMode: 2 }, (result) =>
    onAdvertisement(convertScanResult(result)),
  );
}

export async function nativeScanStop(): Promise<void> {
  try {
    await BleClient.stopLEScan();
  } catch {
    /* lief nicht */
  }
}

/** Fragt die Firmware-Version ab: kurze Verbindung, Antwort 01 <Batterie> <Version*10> 77 00. */
export async function nativeReadVersionBytes(deviceId: string): Promise<Uint8Array> {
  await BleClient.connect(deviceId);
  try {
    return await new Promise<Uint8Array>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('keine Antwort vom Sensor')), 6000);
      BleClient.startNotifications(deviceId, SB_GATT, SB_RX, (value) => {
        clearTimeout(timer);
        resolve(bytes(value) as Uint8Array);
      })
        .then(() => BleClient.write(deviceId, SB_GATT, SB_TX, new DataView(new Uint8Array([0x57, 0x02]).buffer)))
        .catch((err: unknown) => {
          clearTimeout(timer);
          reject(err);
        });
    });
  } finally {
    try {
      await BleClient.disconnect(deviceId);
    } catch {
      /* bereits getrennt */
    }
  }
}
