import { registerPlugin } from '@capacitor/core';
import type { TvTransport } from './tv';

interface TvPlugin {
  open(o: { id: string; url: string }): Promise<void>;
  send(o: { id: string; text: string }): Promise<void>;
  close(o: { id: string }): Promise<void>;
  wake(o: { mac: string; host: string }): Promise<void>;
  addListener(event: 'tvMessage', cb: (e: { id: string; text: string }) => void): Promise<unknown>;
  addListener(event: 'tvClose', cb: (e: { id: string }) => void): Promise<unknown>;
}

/** Android-Brücke (native/TvPlugin.java): WebSocket zum Fernseher und Wake-on-LAN. */
const Tv = registerPlugin<TvPlugin>('Tv');

const messageHandlers: Array<(id: string, text: string) => void> = [];
const closeHandlers: Array<(id: string) => void> = [];
let listening = false;

function listen(): void {
  if (listening) return;
  listening = true;
  void Tv.addListener('tvMessage', (e) => messageHandlers.forEach((h) => h(e.id, e.text)));
  void Tv.addListener('tvClose', (e) => closeHandlers.forEach((h) => h(e.id)));
}

export const nativeTvTransport: TvTransport = {
  open: (id, url) => {
    listen();
    return Tv.open({ id, url });
  },
  send: (id, text) => Tv.send({ id, text }),
  close: (id) => Tv.close({ id }),
  wake: (mac, host) => Tv.wake({ mac, host }),
  onMessage: (cb) => {
    listen();
    messageHandlers.push(cb);
  },
  onClose: (cb) => {
    listen();
    closeHandlers.push(cb);
  },
};
