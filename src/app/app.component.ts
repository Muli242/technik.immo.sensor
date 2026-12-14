import { ChangeDetectionStrategy, Component, computed, effect, inject, signal, untracked } from '@angular/core';
import { AudioComponent } from './audio.component';
import { AudioService } from './audio.service';
import { HistoryComponent } from './history.component';
import { RingComponent } from './ring.component';
import { SettingsComponent } from './settings.component';
import { TvComponent } from './tv.component';
import { RoomsService } from './rooms.service';
import { TvService } from './tv.service';
import { SettingsService } from './settings.service';
import { swipeDirection } from './swipe';
import { SwitchbotService } from './switchbot.service';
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
  readonly rooms = inject(RoomsService);
  private readonly settings = inject(SettingsService);
  private swipeStartPoint: { x: number; y: number; t: number } | null = null;

  readonly view = signal<View>('overview');
  /** Unterseite des gewählten Raums: Übersicht, Sensor-, Audio- oder TV-Details. */
  readonly page = signal<Page>('room');

  /** Der angezeigte Raum und seine Geräte (nur lesen und bedienen; eingerichtet wird in den Einstellungen). */
  readonly room = this.rooms.selected;
  readonly sensor = computed(() => {
    const id = this.room()?.sensor;
    return id ? (this.bt.sensors().find((s) => s.id === id) ?? null) : null;
  });
  readonly audioId = computed(() => {
    const id = this.room()?.audio;
    return this.audio.available && id && this.audio.config()[id] ? id : null;
  });
  readonly tvId = computed(() => {
    const id = this.room()?.tv;
    return this.tv.available && id && this.tv.config()[id] ? id : null;
  });
  readonly hasDevices = computed(() => !!this.sensor() || !!this.audioId() || !!this.tvId());

  /** Richtung der Einblend-Animation nach dem Wischen. */
  readonly slide = signal<'next' | 'prev' | null>(null);
  readonly selectedIndex = computed(() => this.rooms.rooms().findIndex((r) => r.id === this.room()?.id));

  readonly ageSec = computed(() => {
    const s = this.sensor();
    if (!s || s.lastSeen === null) return null;
    return Math.max(0, Math.round((this.bt.now() - s.lastSeen) / 1000));
  });

  /** Statusanzeige oben: der Sensor des Raums liefert Daten. */
  readonly live = computed(() => {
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
    const t = this.sensor()?.temp ?? null;
    const p = this.settings.prefs();
    if (t === null) return COLOR_OK;
    return t < p.tempMin ? COLOR_COLD : t > p.tempMax ? COLOR_WARM : COLOR_OK;
  });

  readonly tempText = computed(() => {
    const t = this.sensor()?.temp ?? null;
    const p = this.settings.prefs();
    if (t === null) return '';
    return t < p.tempMin ? 'eher kühl' : t > p.tempMax ? 'warm' : 'angenehm';
  });

  readonly humColor = computed(() => {
    const h = this.sensor()?.hum ?? null;
    const p = this.settings.prefs();
    if (h === null) return COLOR_OK;
    return h >= p.humMin && h <= p.humMax ? COLOR_OK : COLOR_WARN;
  });

  readonly humText = computed(() => {
    const h = this.sensor()?.hum ?? null;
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
    this.rooms.select((event.target as HTMLSelectElement).value);
  }

  constructor() {
    // Die Bluetooth-Verwaltung merkt sich den Sensor des angezeigten Raums (automatisches Koppeln, wenn er fehlt).
    effect(() => {
      const s = this.sensor();
      if (s) untracked(() => this.bt.select(s.id));
    });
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
    if (dir === 0 || this.rooms.rooms().length < 2) return;
    this.slide.set(dir === 1 ? 'next' : 'prev');
    this.leavePage();
    this.rooms.step(dir);
  }

  swipeCancel(): void {
    this.swipeStartPoint = null;
  }
}
