import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { HistoryComponent } from './history.component';
import { RingComponent } from './ring.component';
import { SettingsComponent } from './settings.component';
import { SettingsService } from './settings.service';
import { Sensor, SwitchbotService } from './switchbot.service';

type View = 'overview' | 'history' | 'settings';

const COLOR_COLD = '#5aa9ff';
const COLOR_OK = '#3fd0c0';
const COLOR_WARM = '#ff9a4d';
const COLOR_WARN = '#ffb84d';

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
  private readonly settings = inject(SettingsService);

  readonly view = signal<View>('overview');
  readonly sel = this.bt.selected;

  readonly ageSec = computed(() => {
    const s = this.sel();
    if (!s || s.lastSeen === null) return null;
    return Math.max(0, Math.round((this.bt.now() - s.lastSeen) / 1000));
  });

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

  fmt(value: number | null, decimals = 1): string {
    return value === null ? '–' : value.toFixed(decimals).replace('.', ',');
  }

  onSelect(event: Event): void {
    this.bt.select((event.target as HTMLSelectElement).value);
  }

  rename(sensor: Sensor): void {
    const name = window.prompt('Name des Geräts', sensor.name);
    if (name !== null && name.trim() !== '') {
      this.bt.rename(sensor.id, name.trim());
    }
  }
}
