import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HistoryComponent } from './history.component';
import { RingComponent } from './ring.component';
import { SettingsComponent } from './settings.component';
import { SettingsService } from './settings.service';
import { swipeDirection } from './swipe';
import { ALL_ID, Sensor, SwitchbotService } from './switchbot.service';
import { UpdateService } from './update.service';

type View = 'overview' | 'history' | 'settings';

const COLOR_COLD = '#5aa9ff';
const COLOR_OK = '#3fd0c0';
const COLOR_WARM = '#ff9a4d';
const COLOR_WARN = '#ffb84d';
/** Batterie unter diesem Wert (in Prozent) gilt als schwach. */
const BATTERY_MIN = 15;

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RingComponent, HistoryComponent, SettingsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly bt = inject(SwitchbotService);
  readonly update = inject(UpdateService);
  private readonly settings = inject(SettingsService);
  private swipeStartPoint: { x: number; y: number; t: number } | null = null;

  readonly view = signal<View>('overview');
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
    this.bt.select((event.target as HTMLSelectElement).value);
  }

  rename(sensor: Sensor): void {
    const name = window.prompt('Name des Geräts', sensor.name);
    if (name !== null && name.trim() !== '') {
      this.bt.rename(sensor.id, name.trim());
    }
  }

  swipeStart(e: PointerEvent): void {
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
