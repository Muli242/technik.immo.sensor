import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { AudioComponent } from './audio.component';
import { AudioService } from './audio.service';
import { HistoryComponent } from './history.component';
import { RingComponent } from './ring.component';
import { SettingsComponent } from './settings.component';
import { TvComponent } from './tv.component';
import { TvService } from './tv.service';
import { SettingsService } from './settings.service';
import { swipeDirection } from './swipe';
import { ALL_ID, Sensor, SwitchbotService } from './switchbot.service';
import { UpdateService } from './update.service';

type View = 'overview' | 'settings';
type Page = 'room' | 'sensor' | 'audio' | 'tv';

const COLOR_COLD = '#5aa9ff';
const COLOR_OK = '#3fd0c0';
const COLOR_WARM = '#ff9a4d';
const COLOR_WARN = '#ffb84d';
/** Batterie unter diesem Wert (in Prozent) gilt als schwach. */
const BATTERY_MIN = 15;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RingComponent, HistoryComponent, SettingsComponent, AudioComponent, TvComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly bt = inject(SwitchbotService);
  readonly update = inject(UpdateService);
  readonly audio = inject(AudioService);
  readonly tv = inject(TvService);
  private readonly settings = inject(SettingsService);
  private swipeStartPoint: { x: number; y: number; t: number } | null = null;

  readonly view = signal<View>('overview');
  /** Unterseite des gewählten Raums: Übersicht, Sensor-Details oder Audio-Details. */
  readonly page = signal<Page>('room');

  /** Raum bearbeiten (Name, Audio-Gerät). */
  readonly editing = signal<Sensor | null>(null);
  readonly editName = signal('');
  readonly editIp = signal('');
  readonly editTvIp = signal('');
  readonly editTvMac = signal('');
  /** Token aus einer erfolgreichen Kopplung im Dialog (wird beim Speichern übernommen). */
  private editTvToken: { ip: string; token: string | null } | null = null;
  readonly tvTest = signal<{ kind: 'idle' | 'busy' | 'ok' | 'error'; text: string }>({ kind: 'idle', text: '' });
  readonly testState = signal<{ kind: 'idle' | 'busy' | 'ok' | 'error'; text: string }>({ kind: 'idle', text: '' });
  readonly sel = this.bt.selected;
  /** Richtung der Einblend-Animation nach dem Wischen. */
  readonly slide = signal<'next' | 'prev' | null>(null);
  readonly allId = ALL_ID;
  readonly selectedIndex = computed(() =>
    this.bt.cycle().indexOf(this.bt.showAll() ? ALL_ID : (this.sel()?.id ?? '')),
  );
  readonly anyLive = computed(() => this.bt.sensors().some((s) => this.bt.isLive(s)));

  readonly ageSec = computed(() => {
    const s = this.sel();
    if (!s || s.lastSeen === null) return null;
    return Math.max(0, Math.round((this.bt.now() - s.lastSeen) / 1000));
  });

  /** Statusanzeige oben: bei "Alle" live, sobald irgendein Sensor Daten liefert. */
  readonly live = computed(() => {
    if (this.bt.showAll()) return this.anyLive();
    const age = this.ageSec();
    return age !== null && age < 120;
  });

  readonly ageText = computed(() => {
    const age = this.ageSec();
    if (age === null) return 'Noch keine Messwerte empfangen';
    if (age < 60) return `Zuletzt aktualisiert vor ${age} Sek.`;
    return `Zuletzt aktualisiert vor ${Math.floor(age / 60)} Min.`;
  });

  readonly tempColor = computed(() => {
    const t = this.sel()?.temp ?? null;
    const p = this.settings.prefs();
    if (t === null) return COLOR_OK;
    return t < p.tempMin ? COLOR_COLD : t > p.tempMax ? COLOR_WARM : COLOR_OK;
  });

  readonly tempText = computed(() => {
    const t = this.sel()?.temp ?? null;
    const p = this.settings.prefs();
    if (t === null) return '';
    return t < p.tempMin ? 'eher kühl' : t > p.tempMax ? 'warm' : 'angenehm';
  });

  readonly humColor = computed(() => {
    const h = this.sel()?.hum ?? null;
    const p = this.settings.prefs();
    if (h === null) return COLOR_OK;
    return h >= p.humMin && h <= p.humMax ? COLOR_OK : COLOR_WARN;
  });

  readonly humText = computed(() => {
    const h = this.sel()?.hum ?? null;
    const p = this.settings.prefs();
    if (h === null) return '';
    return h < p.humMin ? 'zu trocken' : h > p.humMax ? 'zu feucht' : 'im Komfortbereich';
  });

  batteryLow(b: number | null): boolean {
    return b !== null && b < BATTERY_MIN;
  }

  /** Farbe des Warnpunkts, wenn die Temperatur außerhalb des Komfortbereichs liegt (sonst null). */
  tempFlag(t: number | null): string | null {
    const p = this.settings.prefs();
    if (t === null || (t >= p.tempMin && t <= p.tempMax)) return null;
    return t < p.tempMin ? COLOR_COLD : COLOR_WARM;
  }

  /** Farbe des Warnpunkts, wenn die Luftfeuchtigkeit außerhalb des Komfortbereichs liegt (sonst null). */
  humFlag(h: number | null): string | null {
    const p = this.settings.prefs();
    return h === null || (h >= p.humMin && h <= p.humMax) ? null : COLOR_WARN;
  }

  fmt(value: number | null, decimals = 1): string {
    return value === null ? '–' : value.toFixed(decimals).replace('.', ',');
  }

  onSelect(event: Event): void {
    this.slide.set(null);
    this.leavePage();
    this.bt.select((event.target as HTMLSelectElement).value);
  }

  constructor() {
    // Zurück-Taste und Zurück-Geste von Android führen von einer Detailseite zurück zum Raum.
    window.addEventListener('popstate', (e) => this.page.set((e.state?.page as Page | undefined) ?? 'room'));
  }

  go(view: View): void {
    this.leavePage();
    this.view.set(view);
  }

  openPage(page: Page): void {
    history.pushState({ page }, '');
    this.page.set(page);
  }

  back(): void {
    if (this.page() !== 'room') history.back();
  }

  private leavePage(): void {
    if (this.page() !== 'room') {
      this.page.set('room');
      history.back();
    }
  }

  /** Öffnet den Dialog zum Bearbeiten des Raums. */
  edit(sensor: Sensor): void {
    this.editing.set(sensor);
    this.editName.set(sensor.name);
    this.editIp.set(this.audio.ipOf(sensor.id) ?? '');
    this.testState.set({ kind: 'idle', text: '' });
    this.editTvIp.set(this.tv.cfg(sensor.id)?.ip ?? '');
    this.editTvMac.set(this.tv.cfg(sensor.id)?.mac ?? '');
    this.editTvToken = null;
    this.tvTest.set({ kind: 'idle', text: '' });
  }

  /** Verbindet mit dem Fernseher (beim ersten Mal muss dort "Zugriff erlauben" bestätigt werden). */
  async testTv(): Promise<void> {
    const ip = this.editTvIp().trim();
    if (ip === '') {
      this.tvTest.set({ kind: 'error', text: 'Bitte zuerst die IP-Adresse eintragen.' });
      return;
    }
    const known = this.editing() ? this.tv.cfg(this.editing()!.id) : null;
    this.tvTest.set({ kind: 'busy', text: 'Verbinde … Falls der Fernseher fragt, „Zugriff erlauben“ mit der Fernbedienung bestätigen.' });
    try {
      const token = await this.tv.pair(ip, known && known.ip === ip ? known.token : null);
      this.editTvToken = { ip, token };
      this.tvTest.set({ kind: 'ok', text: 'Fernseher verbunden und gekoppelt.' });
    } catch (e: any) {
      this.tvTest.set({ kind: 'error', text: e?.message ?? String(e) });
    }
  }

  removeTv(): void {
    const sensor = this.editing();
    if (!sensor) return;
    this.tv.remove(sensor.id);
    this.editing.set(null);
    if (this.page() === 'tv') this.leavePage();
  }

  async testAudio(): Promise<void> {
    const ip = this.editIp().trim();
    if (ip === '') {
      this.testState.set({ kind: 'error', text: 'Bitte zuerst die IP-Adresse eintragen.' });
      return;
    }
    this.testState.set({ kind: 'busy', text: 'Suche das Gerät …' });
    try {
      const r = await this.audio.test(ip);
      const modes = [
        r.services.some((s) => s.includes('av-openhome-org')) ? 'OpenHome' : null,
        r.services.some((s) => s.includes('AVTransport')) ? 'UPnP AV' : null,
      ].filter((x) => x !== null);
      this.testState.set({ kind: 'ok', text: `${r.name} gefunden${modes.length ? ' (' + modes.join(', ') + ')' : ''}` });
    } catch (e: any) {
      this.testState.set({ kind: 'error', text: e?.message ?? String(e) });
    }
  }

  /** Entfernt das Audio-Gerät des Raums; der Raum selbst bleibt. */
  removeAudio(): void {
    const sensor = this.editing();
    if (!sensor) return;
    this.audio.setIp(sensor.id, '');
    this.editIp.set('');
    this.testState.set({ kind: 'idle', text: '' });
    this.editing.set(null);
    if (this.page() === 'audio') this.leavePage();
  }

  saveEdit(): void {
    const sensor = this.editing();
    if (!sensor) return;
    const name = this.editName().trim();
    if (name !== '' && name !== sensor.name) this.bt.rename(sensor.id, name);
    if (this.audio.available) {
      const ip = this.editIp().trim();
      if (ip !== (this.audio.ipOf(sensor.id) ?? '')) this.audio.setIp(sensor.id, ip);
    }
    if (this.tv.available) {
      const tvIp = this.editTvIp().trim();
      const old = this.tv.cfg(sensor.id);
      const paired = this.editTvToken && this.editTvToken.ip === tvIp ? this.editTvToken.token : undefined;
      if (tvIp !== (old?.ip ?? '') || this.editTvMac().trim() !== (old?.mac ?? '') || paired !== undefined) {
        this.tv.setConfig(sensor.id, { ip: tvIp, mac: this.editTvMac(), token: paired });
      }
    }
    this.editing.set(null);
  }

  onField(signalRef: { set(v: string): void }, event: Event): void {
    signalRef.set((event.target as HTMLInputElement).value);
  }

  swipeStart(e: PointerEvent): void {
    // Zweiter Finger (Zoom-Geste): kein Wisch
    if (!e.isPrimary) {
      this.swipeStartPoint = null;
      return;
    }
    this.swipeStartPoint = { x: e.clientX, y: e.clientY, t: Date.now() };
  }

  swipeEnd(e: PointerEvent): void {
    const start = this.swipeStartPoint;
    this.swipeStartPoint = null;
    if (!start) return;
    const dir = swipeDirection(e.clientX - start.x, e.clientY - start.y, Date.now() - start.t);
    if (dir === 0 || this.bt.sensors().length < 2) return;
    this.slide.set(dir === 1 ? 'next' : 'prev');
    this.bt.step(dir);
  }

  swipeCancel(): void {
    this.swipeStartPoint = null;
  }
}
