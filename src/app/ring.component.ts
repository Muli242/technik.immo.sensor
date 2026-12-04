import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

const RADIUS = 50;
const CIRCUMFERENCE = 2 * Math.PI * RADIUS;

@Component({
  selector: 'app-ring',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <svg viewBox="0 0 120 120" role="img" [attr.aria-label]="label() + ': ' + display() + ' ' + unit()">
      <circle cx="60" cy="60" [attr.r]="radius" fill="none" stroke="#243751" stroke-width="10" />
      <circle
        class="progress"
        cx="60"
        cy="60"
        [attr.r]="radius"
        fill="none"
        stroke-width="10"
        stroke-linecap="round"
        transform="rotate(-90 60 60)"
        [attr.stroke]="color()"
        [attr.stroke-dasharray]="dash()"
      />
      <text x="60" y="64" text-anchor="middle" class="val">{{ display() }}</text>
      <text x="60" y="82" text-anchor="middle" class="unit">{{ unit() }}</text>
    </svg>
    <div class="label">{{ label() }}</div>
    <div class="state" [style.color]="color()">{{ stateText() }}</div>
  `,
  styles: [
    `
      :host { display: block; text-align: center; min-width: 0; }
      svg { width: 100%; max-width: 190px; height: auto; display: block; margin: 0 auto; }
      .progress { transition: stroke-dasharray 0.6s ease, stroke 0.3s ease; }
      .val { font-size: 27px; font-weight: 500; fill: #e8eef7; }
      .unit { font-size: 12px; fill: #8fa3bf; }
      .label { font-size: 13px; color: #8fa3bf; margin-top: 4px; }
      .state { font-size: 13px; font-weight: 500; margin-top: 2px; min-height: 18px; }
    `,
  ],
})
export class RingComponent {
  readonly value = input<number | null>(null);
  readonly min = input(0);
  readonly max = input(100);
  readonly color = input('#3fd0c0');
  readonly label = input('');
  readonly unit = input('');
  readonly stateText = input('');
  readonly decimals = input(1);

  readonly radius = RADIUS;

  readonly display = computed(() => {
    const v = this.value();
    return v === null ? '–' : v.toFixed(this.decimals()).replace('.', ',');
  });

  readonly dash = computed(() => {
    const v = this.value();
    const span = this.max() - this.min();
    const p = v === null || span <= 0 ? 0 : Math.min(1, Math.max(0, (v - this.min()) / span));
    return `${(p * CIRCUMFERENCE).toFixed(1)} ${CIRCUMFERENCE.toFixed(1)}`;
  });
}
