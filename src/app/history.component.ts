import { ChangeDetectionStrategy, Component, computed, inject, input, signal } from '@angular/core';
import { ChartComponent } from './chart.component';
import { HistoryService, Pt } from './history.service';
import { SwitchbotService } from './switchbot.service';

type Range = '6h' | '24h' | '7d';

interface RangeDef {
  id: Range;
  label: string;
  ms: number;
}

const HOUR = 60 * 60 * 1000;
const RANGES: RangeDef[] = [
  { id: '6h', label: '6 Std.', ms: 6 * HOUR },
  { id: '24h', label: '24 Std.', ms: 24 * HOUR },
  { id: '7d', label: '7 Tage', ms: 7 * 24 * HOUR },
];

interface Stats {
  min: number;
  avg: number;
  max: number;
}

function stats(points: Pt[]): Stats | null {
  if (points.length === 0) return null;
  let min = Infinity;
  let max = -Infinity;
  let sum = 0;
  for (const p of points) {
    if (p.v < min) min = p.v;
    if (p.v > max) max = p.v;
    sum += p.v;
  }
  return { min, max, avg: sum / points.length };
}

@Component({
  selector: 'app-history',
  standalone: true,
  imports: [ChartComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './history.component.html',
  styleUrl: './history.component.css',
})
export class HistoryComponent {
  readonly bt = inject(SwitchbotService);
  private readonly history = inject(HistoryService);

  /** Sensor, dessen Verlauf gezeigt wird. */
  readonly sensorId = input.required<string>();
  private readonly sensor = computed(() => this.bt.sensors().find((s) => s.id === this.sensorId()) ?? null);

  readonly ranges = RANGES;
  readonly range = signal<Range>('24h');

  readonly rangeMs = computed(() => RANGES.find((r) => r.id === this.range())?.ms ?? 24 * HOUR);

  readonly data = computed(() => {
    this.history.version();
    const sensor = this.sensor();
    const end = Date.now();
    if (!sensor) return { temp: [] as Pt[], hum: [] as Pt[], end };
    const series = this.history.series(sensor.id, this.rangeMs());
    return { temp: series.temp, hum: series.hum, end };
  });

  readonly tempStats = computed(() => stats(this.data().temp));
  readonly humStats = computed(() => stats(this.data().hum));

  fmt(value: number, decimals: number): string {
    return value.toFixed(decimals).replace('.', ',');
  }

  exportCsv(): void {
    const sensor = this.sensor();
    if (!sensor) return;
    const { temp, hum } = this.history.series(sensor.id, 7 * 24 * HOUR);
    const rows = ['Zeit;Temperatur (°C);Luftfeuchtigkeit (%)'];
    temp.forEach((p, i) => {
      const h = hum[i] ? String(hum[i].v) : '';
      rows.push(`${new Date(p.t).toLocaleString('de-DE')};${String(p.v).replace('.', ',')};${h}`);
    });
    const blob = new Blob(['﻿' + rows.join('\r\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'raumklima-' + sensor.name.replace(/[^\w-]+/g, '_') + '.csv';
    link.click();
    URL.revokeObjectURL(url);
  }
}
