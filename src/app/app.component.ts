import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RingComponent } from './ring.component';
import { Sensor, SwitchbotService } from './switchbot.service';

const COLOR_COLD = '#5aa9ff';
const COLOR_OK = '#3fd0c0';
const COLOR_WARM = '#ff9a4d';
const COLOR_WARN = '#ffb84d';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RingComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent {
  readonly bt = inject(SwitchbotService);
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
    if (t === null) return COLOR_OK;
    return t < 18 ? COLOR_COLD : t > 24 ? COLOR_WARM : COLOR_OK;
  });

  readonly tempText = computed(() => {
    const t = this.sel()?.temp ?? null;
    if (t === null) return '';
    return t < 18 ? 'eher kühl' : t > 24 ? 'warm' : 'angenehm';
  });

  readonly humColor = computed(() => {
    const h = this.sel()?.hum ?? null;
    if (h === null) return COLOR_OK;
    return h >= 40 && h <= 60 ? COLOR_OK : COLOR_WARN;
  });

  readonly humText = computed(() => {
    const h = this.sel()?.hum ?? null;
    if (h === null) return '';
    return h < 40 ? 'zu trocken' : h > 60 ? 'zu feucht' : 'im Komfortbereich';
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
