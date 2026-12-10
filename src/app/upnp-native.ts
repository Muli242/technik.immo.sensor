import { registerPlugin } from '@capacitor/core';
import type { UpnpTransport } from './upnp';

/** Android-Brücke (native/UpnpPlugin.java): SSDP-Suche und HTTP-Aufrufe ohne Browser-Einschränkungen. */
export const Upnp = registerPlugin<UpnpTransport>('Upnp');
