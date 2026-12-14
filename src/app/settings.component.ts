import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { BackupService, decodeBytes } from './backup.service';
import { APP_VERSION } from './build-info';
import { UpdateService } from './update.service';
import { HistoryService } from './history.service';
import { Prefs, SettingsService } from './settings.service';
import { Sensor, SwitchbotService } from './switchbot.service';
import { AudioService } from './audio.service';
import { RoomsService } from './rooms.service';
import { TvService } from './tv.service';
import { FAVORITE_SLOTS, TvFavorite } from './tv';

type SheetKind = 'room' | 'audio' | 'tv';
type Check = { kind: 'idle' | 'busy' | 'ok' | 'error'; text: string };

@Component({
  selector: 'app-settings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.css',
})
export class SettingsComponent {
  readonly bt = inject(SwitchbotService);
  readonly settings = inject(SettingsService);
  readonly update = inject(UpdateService);
  readonly appVersion = APP_VERSION;
  readonly rooms = inject(RoomsService);
  readonly audio = inject(AudioService);
  readonly tv = inject(TvService);
  readonly slots = FAVORITE_SLOTS;

  /** Offener Dialog (Raum, Audio-Gerät oder Fernseher); id null = neu anlegen. */
  readonly sheet = signal<{ kind: SheetKind; id: string | null } | null>(null);
  readonly fName = signal('');
  readonly fIp = signal('');
  readonly fMac = signal('');
  readonly fSensor = signal('');
  readonly fAudio = signal('');
  readonly fTv = signal('');
  readonly fFavs = signal<TvFavorite[]>([]);
  /** Raumbild im Dialog: undefined = unverändert, null = entfernen, sonst neues Bild. */
  readonly fImage = signal<string | null | undefined>(undefined);
  readonly check = signal<Check>({ kind: 'idle', text: '' });
  private pairedToken: { ip: string; token: string | null } | null = null;
  private readonly backup = inject(BackupService);

  readonly includeHistory = signal(false);
  readonly includeImages = signal(false);
  readonly exportText = signal('');
  readonly importText = signal('');
  readonly backupMsg = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  readonly canShare = typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function';

  toggleHistory(event: Event): void {
    this.includeHistory.set((event.target as HTMLInputElement).checked);
    if (this.exportText() !== '') this.makeExport();
  }

  toggleImages(event: Event): void {
    this.includeImages.set((event.target as HTMLInputElement).checked);
    if (this.exportText() !== '') this.makeExport();
  }

  makeExport(): void {
    this.exportText.set(this.backup.export({ history: this.includeHistory(), images: this.includeImages() }));
    this.backupMsg.set(null);
  }

  async copyExport(): Promise<void> {
    const text = this.exportText();
    try {
      await navigator.clipboard.writeText(text);
      this.backupMsg.set({ kind: 'ok', text: 'In die Zwischenablage kopiert. Jetzt z. B. in eine Notiz oder Nachricht einfügen.' });
    } catch {
      this.backupMsg.set({ kind: 'error', text: 'Kopieren hat nicht geklappt. Den Text lange antippen und selbst kopieren.' });
    }
  }

  async shareExport(): Promise<void> {
    try {
      await (navigator as any).share({ title: 'Room Control Sicherung', text: this.exportText() });
    } catch {
      /* abgebrochen */
    }
  }

  onImportText(event: Event): void {
    this.importText.set((event.target as HTMLTextAreaElement).value);
  }

  async onImportFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      this.importText.set(decodeBytes(await file.arrayBuffer()));
      this.backupMsg.set({ kind: 'ok', text: 'Datei geladen. Mit „Wiederherstellen“ übernehmen.' });
    } catch {
      this.backupMsg.set({ kind: 'error', text: 'Die Datei konnte nicht gelesen werden.' });
    }
    input.value = '';
  }

  async pasteImport(): Promise<void> {
    try {
      this.importText.set(await navigator.clipboard.readText());
    } catch {
      this.backupMsg.set({ kind: 'error', text: 'Einfügen hat nicht geklappt. Den Text ins Feld einfügen (lange antippen).' });
    }
  }

  restore(): void {
    const check = this.backup.parse(this.importText());
    if (!check.ok) {
      this.backupMsg.set({ kind: 'error', text: check.message });
      return;
    }
    const n = Object.keys(check.data).length;
    if (!window.confirm(`Die aktuellen Einstellungen werden durch die Sicherung ersetzt (${n} Einträge). Fortfahren?`)) return;
    const result = this.backup.restore(this.importText());
    this.backupMsg.set({ kind: result.ok ? 'ok' : 'error', text: result.message });
    if (result.ok) setTimeout(() => location.reload(), 600);
  }

  lastCheckText(): string {
    const t = this.update.lastCheck();
    return t === null ? '' : new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
  }
  private readonly history = inject(HistoryService);

  onField(target: { set(v: string): void }, event: Event): void {
    target.set((event.target as HTMLInputElement | HTMLSelectElement).value);
  }

  closeSheet(): void {
    this.sheet.set(null);
  }

  // ---------------------------------------------------------------- Räume

  openRoom(id: string | null): void {
    const room = id ? this.rooms.get(id) : null;
    this.fName.set(room?.name ?? '');
    this.fSensor.set(room?.sensor ?? '');
    this.fAudio.set(room?.audio ?? '');
    this.fTv.set(room?.tv ?? '');
    this.fImage.set(undefined);
    this.check.set({ kind: 'idle', text: '' });
    this.sheet.set({ kind: 'room', id });
  }

  currentImage(): string | null {
    const change = this.fImage();
    if (change !== undefined) return change;
    const s = this.sheet();
    return s?.id ? this.rooms.imageOf(s.id) : null;
  }

  async pickImage(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    try {
      this.fImage.set(await this.rooms.imageDataUrl(file));
      this.check.set({ kind: 'idle', text: '' });
    } catch (e: any) {
      this.check.set({ kind: 'error', text: 'Das Bild konnte nicht gelesen werden.' });
    }
  }

  saveRoom(): void {
    const s = this.sheet();
    if (!s || s.kind !== 'room') return;
    const name = this.fName().trim();
    if (name === '') {
      this.check.set({ kind: 'error', text: 'Bitte einen Namen eingeben.' });
      return;
    }
    const refs = {
      sensor: this.fSensor() || null,
      audio: this.fAudio() || null,
      tv: this.fTv() || null,
    };
    let id = s.id;
    if (id) {
      this.rooms.update(id, { name, ...refs });
    } else {
      id = this.rooms.add(name).id;
      this.rooms.update(id, refs);
    }
    const image = this.fImage();
    if (image !== undefined) this.rooms.setImage(id, image);
    this.closeSheet();
  }

  deleteRoom(): void {
    const s = this.sheet();
    const room = s?.id ? this.rooms.get(s.id) : null;
    if (!room) return;
    if (window.confirm(`Raum „${room.name}“ löschen? Die Geräte bleiben erhalten.`)) {
      this.rooms.remove(room.id);
      this.closeSheet();
    }
  }

  moveRoom(id: string, delta: 1 | -1): void {
    this.rooms.move(id, delta);
  }

  roomSummary(id: string): string {
    const r = this.rooms.get(id);
    if (!r) return '';
    const parts: string[] = [];
    const sensor = r.sensor ? this.bt.sensors().find((x) => x.id === r.sensor) : null;
    if (sensor) parts.push(sensor.name);
    if (r.audio && this.audio.config()[r.audio]) parts.push(this.audio.nameOf(r.audio));
    if (r.tv && this.tv.config()[r.tv]) parts.push(this.tv.config()[r.tv].name);
    return parts.length ? parts.join(' · ') : 'noch keine Geräte';
  }

  usedIn(type: 'sensor' | 'audio' | 'tv', deviceId: string): string {
    const names = this.rooms.roomsUsing(type, deviceId).map((r) => r.name);
    return names.length ? 'in ' + names.join(', ') : 'in keinem Raum';
  }

  // ---------------------------------------------------------------- Audio-Geräte

  openAudio(id: string | null): void {
    this.fName.set(id ? this.audio.nameOf(id) : '');
    this.fIp.set(id ? (this.audio.ipOf(id) ?? '') : '');
    this.check.set({ kind: 'idle', text: '' });
    this.sheet.set({ kind: 'audio', id });
  }

  async testAudio(): Promise<void> {
    const ip = this.fIp().trim();
    if (ip === '') {
      this.check.set({ kind: 'error', text: 'Bitte zuerst die IP-Adresse eintragen.' });
      return;
    }
    this.check.set({ kind: 'busy', text: 'Suche das Gerät …' });
    try {
      const r = await this.audio.test(ip);
      const modes = [
        r.services.some((x) => x.includes('av-openhome-org')) ? 'OpenHome' : null,
        r.services.some((x) => x.includes('AVTransport')) ? 'UPnP AV' : null,
      ].filter((x) => x !== null);
      this.check.set({ kind: 'ok', text: `${r.name} gefunden${modes.length ? ' (' + modes.join(', ') + ')' : ''}` });
    } catch (e: any) {
      this.check.set({ kind: 'error', text: e?.message ?? String(e) });
    }
  }

  saveAudio(): void {
    const s = this.sheet();
    if (!s || s.kind !== 'audio') return;
    const ip = this.fIp().trim();
    if (ip === '') {
      this.check.set({ kind: 'error', text: 'Bitte die IP-Adresse eintragen.' });
      return;
    }
    const value = { name: this.fName().trim() || 'Audio', ip };
    if (s.id) this.audio.setDevice(s.id, value);
    else this.audio.add(value);
    this.closeSheet();
  }

  deleteAudio(): void {
    const s = this.sheet();
    if (!s?.id) return;
    if (window.confirm(`Audio-Gerät „${this.audio.nameOf(s.id)}“ löschen? Es wird aus allen Räumen entfernt.`)) {
      this.rooms.unlink('audio', s.id);
      this.audio.removeDevice(s.id);
      this.closeSheet();
    }
  }

  // ---------------------------------------------------------------- Fernseher

  openTv(id: string | null): void {
    const c = id ? this.tv.cfg(id) : null;
    this.fName.set(c?.name ?? '');
    this.fIp.set(c?.ip ?? '');
    this.fMac.set(c?.mac ?? '');
    this.fFavs.set(Array.from({ length: FAVORITE_SLOTS }, (_, i) => ({ ...(c?.favorites[i] ?? { name: '', nr: '' }) })));
    this.pairedToken = null;
    this.check.set({ kind: 'idle', text: '' });
    this.sheet.set({ kind: 'tv', id });
  }

  setFav(index: number, field: 'name' | 'nr', event: Event): void {
    const value = (event.target as HTMLInputElement).value;
    this.fFavs.update((list) =>
      list.map((f, i) => (i === index ? { ...f, [field]: field === 'nr' ? value.replace(/\D/g, '').slice(0, 5) : value } : f)),
    );
  }

  /** Verbindet mit dem Fernseher (beim ersten Mal muss dort "Zugriff erlauben" bestätigt werden). */
  async pairTv(): Promise<void> {
    const ip = this.fIp().trim();
    if (ip === '') {
      this.check.set({ kind: 'error', text: 'Bitte zuerst die IP-Adresse eintragen.' });
      return;
    }
    const id = this.sheet()?.id ?? null;
    const known = id ? this.tv.cfg(id) : null;
    this.check.set({ kind: 'busy', text: 'Verbinde … Falls der Fernseher fragt, „Zugriff erlauben“ mit der Fernbedienung bestätigen.' });
    try {
      const token = await this.tv.pair(ip, known && known.ip === ip ? known.token : null);
      this.pairedToken = { ip, token };
      this.check.set({ kind: 'ok', text: 'Fernseher verbunden und gekoppelt.' });
    } catch (e: any) {
      this.check.set({ kind: 'error', text: e?.message ?? String(e) });
    }
  }

  saveTv(): void {
    const s = this.sheet();
    if (!s || s.kind !== 'tv') return;
    const ip = this.fIp().trim();
    if (ip === '') {
      this.check.set({ kind: 'error', text: 'Bitte die IP-Adresse eintragen.' });
      return;
    }
    const paired = this.pairedToken && this.pairedToken.ip === ip ? this.pairedToken.token : undefined;
    const value = { name: this.fName().trim() || 'TV', ip, mac: this.fMac(), token: paired };
    let id = s.id;
    if (id) this.tv.setConfig(id, value);
    else id = this.tv.add(value);
    this.fFavs().forEach((f, i) => this.tv.setFavorite(id!, i, f));
    this.closeSheet();
  }

  deleteTv(): void {
    const s = this.sheet();
    if (!s?.id) return;
    const name = this.tv.cfg(s.id)?.name ?? 'TV';
    if (window.confirm(`Fernseher „${name}“ löschen? Er wird aus allen Räumen entfernt.`)) {
      this.rooms.unlink('tv', s.id);
      this.tv.remove(s.id);
      this.closeSheet();
    }
  }

  // ---------------------------------------------------------------- Sensoren

  rename(sensor: Sensor): void {
    const name = window.prompt('Name des Geräts', sensor.name);
    if (name !== null && name.trim() !== '') {
      this.bt.rename(sensor.id, name.trim());
    }
  }

  remove(sensor: Sensor): void {
    const ok = window.confirm(
      `„${sensor.name}“ aus der App entfernen? Der gespeicherte Verlauf dieses Geräts wird gelöscht und der Sensor aus allen Räumen entfernt.`,
    );
    if (ok) {
      this.rooms.unlink('sensor', sensor.id);
      this.bt.remove(sensor.id);
    }
  }

  setPref(key: keyof Prefs, event: Event): void {
    const input = event.target as HTMLInputElement;
    const raw = input.value.trim().replace(',', '.');
    const value = Number(raw);
    if (raw !== '' && Number.isFinite(value)) {
      this.settings.set(key, value);
    }
    input.value = String(this.settings.prefs()[key]);
  }

  setVolPreset(index: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = Number(input.value.trim());
    if (input.value.trim() !== '') this.settings.setVolPreset(index, value);
    input.value = String(this.settings.volPresets()[index]);
  }

  resetVolPresets(): void {
    this.settings.resetVolPresets();
  }

  resetPrefs(): void {
    this.settings.reset();
  }

  clearHistory(): void {
    if (window.confirm('Den gesamten gespeicherten Verlauf aller Geräte löschen?')) {
      this.history.clearAll();
    }
  }
}
