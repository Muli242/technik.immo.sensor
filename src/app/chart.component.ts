import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { Pt } from './history.service';

const W = 640;
const H = 220;
const L = 44;
const R = 12;
const T = 14;
const B = 26;
const PLOT_W = W - L - R;
const PLOT_H = H - T - B;
const MAX_POINTS = 320;

@Component({
  selector: 'app-chart',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg
      class="chart"
      [attr.viewBox]="'0 0 ' + W + ' ' + H"
      role="img"
      [attr.aria-label]="'Verlauf in ' + unit()"
      (pointermove)="onMove($event)"
      (pointerdown)="onMove($event)"
      (pointerleave)="hover.set(null)"
    >
      @for (t of yTicks(); track t.y) {
        <line class="grid" [attr.x1]="L" [attr.x2]="W - R" [attr.y1]="t.y" [attr.y2]="t.y" />
        <text class="axis" text-anchor="end" [attr.x]="L - 8" [attr.y]="t.y + 4">{{ t.label }}</text>
      }
      @for (t of xTicks(); track t.x) {
        <text class="axis" [attr.text-anchor]="t.anchor" [attr.x]="t.x" [attr.y]="H - 6">{{ t.label }}</text>
      }
      <path
        [attr.d]="path()"
        fill="none"
        [attr.stroke]="color()"
        stroke-width="2.5"
        stroke-linejoin="round"
        stroke-linecap="round"
      />
      @if (hov(); as h) {
        <line class="cursor" [attr.x1]="h.x" [attr.x2]="h.x" [attr.y1]="T" [attr.y2]="H - B" />
        <circle [attr.cx]="h.x" [attr.cy]="h.y" r="5" [attr.fill]="color()" stroke="#16263d" stroke-width="2" />
        <text class="readout" [attr.x]="h.rx" [attr.y]="T + 12" [attr.text-anchor]="h.anchor">{{ h.label }}</text>
      } @else {
        @if (last(); as p) {
          <circle [attr.cx]="p.x" [attr.cy]="p.y" r="4" [attr.fill]="color()" />
        }
      }
    </svg>
  `,
  styles: [
    `
      :host { display: block; }
      .chart { width: 100%; height: auto; display: block; touch-action: pan-y pinch-zoom; user-select: none; -webkit-user-select: none; }
      .grid { stroke: #243751; stroke-width: 1; }
      .axis { fill: #8fa3bf; font-size: 11px; }
      .cursor { stroke: #5b6b82; stroke-width: 1; stroke-dasharray: 3 3; }
      .readout { fill: #e8eef7; font-size: 13px; font-weight: 500; paint-order: stroke; stroke: #16263d; stroke-width: 4px; stroke-linejoin: round; }
    `,
  ],
})
export class ChartComponent {
  readonly points = input<Pt[]>([]);
  readonly end = input(Date.now());
  readonly rangeMs = input(24 * 60 * 60 * 1000);
  readonly color = input('#3fd0c0');
  readonly unit = input('');
  readonly decimals = input(1);
  readonly minSpan = input(2);

  readonly W = W;
  readonly H = H;
  readonly L = L;
  readonly R = R;
  readonly T = T;
  readonly B = B;

  readonly hover = signal<number | null>(null);

  private readonly start = computed(() => this.end() - this.rangeMs());

  private xOf(t: number): number {
    return L + ((t - this.start()) / this.rangeMs()) * PLOT_W;
  }

  /** Bei vielen Messpunkten werden Zeitfenster gemittelt, damit das Diagramm flüssig bleibt. */
  private readonly pts = computed<Pt[]>(() => {
    const src = this.points();
    if (src.length <= MAX_POINTS) return src;
    const bucket = this.rangeMs() / MAX_POINTS;
    const out: Pt[] = [];
    let key = -1;
    let sumT = 0;
    let sumV = 0;
    let n = 0;
    for (const p of src) {
      const k = Math.floor((p.t - this.start()) / bucket);
      if (k !== key && n > 0) {
        out.push({ t: sumT / n, v: sumV / n });
        sumT = 0;
        sumV = 0;
        n = 0;
      }
      key = k;
      sumT += p.t;
      sumV += p.v;
      n++;
    }
    if (n > 0) out.push({ t: sumT / n, v: sumV / n });
    return out;
  });

  private readonly domain = computed(() => {
    let lo = Infinity;
    let hi = -Infinity;
    for (const p of this.pts()) {
      if (p.v < lo) lo = p.v;
      if (p.v > hi) hi = p.v;
    }
    if (!isFinite(lo)) {
      lo = 0;
      hi = 1;
    }
    const span = Math.max(hi - lo, this.minSpan());
    const mid = (hi + lo) / 2;
    const pad = span * 0.12;
    return { min: mid - span / 2 - pad, max: mid + span / 2 + pad };
  });

  private yOf(v: number): number {
    const d = this.domain();
    return T + (1 - (v - d.min) / (d.max - d.min)) * PLOT_H;
  }

  readonly path = computed(() => {
    const gap = Math.max(10 * 60 * 1000, (this.rangeMs() / MAX_POINTS) * 3);
    let d = '';
    let prev: Pt | null = null;
    for (const p of this.pts()) {
      const cmd = prev === null || p.t - prev.t > gap ? 'M' : 'L';
      d += `${cmd}${this.xOf(p.t).toFixed(1)} ${this.yOf(p.v).toFixed(1)} `;
      prev = p;
    }
    return d;
  });

  readonly yTicks = computed(() => {
    const d = this.domain();
    const span = d.max - d.min;
    const dec = span < 6 ? 1 : 0;
    return [0, 1, 2].map((i) => {
      const v = d.min + (span * i) / 2;
      return { y: this.yOf(v), label: v.toFixed(dec).replace('.', ',') };
    });
  });

  readonly xTicks = computed(() => {
    const st = this.start();
    const r = this.rangeMs();
    const long = r > 36 * 60 * 60 * 1000;
    const fmt = long
      ? new Intl.DateTimeFormat('de-DE', { weekday: 'short', day: 'numeric' })
      : new Intl.DateTimeFormat('de-DE', { hour: '2-digit', minute: '2-digit' });
    return [0, 1 / 3, 2 / 3, 1].map((f, i) => ({
      x: L + f * PLOT_W,
      label: fmt.format(new Date(st + f * r)),
      anchor: i === 0 ? 'start' : i === 3 ? 'end' : 'middle',
    }));
  });

  readonly last = computed(() => {
    const p = this.pts();
    if (p.length === 0) return null;
    const pt = p[p.length - 1];
    return { x: this.xOf(pt.t), y: this.yOf(pt.v) };
  });

  readonly hov = computed(() => {
    const i = this.hover();
    const p = this.pts();
    if (i === null || !p[i]) return null;
    const pt = p[i];
    const x = this.xOf(pt.t);
    const time = new Intl.DateTimeFormat('de-DE', {
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(pt.t));
    const value = pt.v.toFixed(this.decimals()).replace('.', ',');
    return {
      x,
      y: this.yOf(pt.v),
      label: `${value} ${this.unit()} · ${time}`,
      rx: x > W / 2 ? L + 6 : W - R - 6,
      anchor: x > W / 2 ? 'start' : 'end',
    };
  });

  onMove(event: MouseEvent): void {
    const svg = event.currentTarget as SVGSVGElement;
    const rect = svg.getBoundingClientRect();
    if (rect.width === 0) return;
    const px = ((event.clientX - rect.left) / rect.width) * W;
    const pts = this.pts();
    let best = -1;
    let bestDist = Infinity;
    for (let i = 0; i < pts.length; i++) {
      const dist = Math.abs(this.xOf(pts[i].t) - px);
      if (dist < bestDist) {
        bestDist = dist;
        best = i;
      }
    }
    this.hover.set(best >= 0 ? best : null);
  }
}
