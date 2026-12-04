/**
 * Auswertung der Bluetooth-Pakete des SwitchBot Indoor/Outdoor Thermo-Hygrometers (W3400010).
 *
 * Service-Daten (FD3D), 3 Bytes:  [Typ] [Status] [Batterie]
 * Hersteller-Daten (0969):        6 Bytes Adresse, 2 Bytes Zähler/Status, dann 3 Bytes Messwerte
 *   Byte 8:  untere 4 Bit = Zehntelgrad
 *   Byte 9:  Bit 7 = Vorzeichen (1 = plus), untere 7 Bit = ganze Grad
 *   Byte 10: untere 7 Bit = relative Luftfeuchtigkeit in Prozent
 */
export interface Reading {
  temp: number | null;
  hum: number | null;
  battery: number | null;
  typeByte: number | null;
}

/** Die ersten 6 Bytes der Hersteller-Daten sind die MAC-Adresse des Sensors, z. B. "FE:B6:47:AC:70:1A". */
export function macFromManufacturer(manufacturer: Uint8Array | null): string | null {
  if (!manufacturer || manufacturer.length < 6) return null;
  return Array.from(manufacturer.slice(0, 6))
    .map((b) => b.toString(16).padStart(2, '0').toUpperCase())
    .join(':');
}

export function macToBytes(mac: string): Uint8Array {
  return new Uint8Array(mac.split(':').map((h) => parseInt(h, 16)));
}

export function decodeAdvertisement(
  service: Uint8Array | null,
  manufacturer: Uint8Array | null,
): Reading {
  const r: Reading = { temp: null, hum: null, battery: null, typeByte: null };

  if (service && service.length >= 3) {
    r.typeByte = service[0] & 0x7f;
    r.battery = service[2] & 0x7f;
  }

  if (manufacturer && manufacturer.length >= 11) {
    const b0 = manufacturer[8];
    const b1 = manufacturer[9];
    const b2 = manufacturer[10];
    const sign = b1 & 0x80 ? 1 : -1;
    const temp = sign * ((b1 & 0x7f) + (b0 & 0x0f) / 10);
    const hum = b2 & 0x7f;
    if (hum <= 100) {
      r.temp = Math.round(temp * 10) / 10;
      r.hum = hum;
    }
  }

  return r;
}
