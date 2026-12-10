import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal } from '@angular/core';
import { AudioService } from './audio.service';
import { SettingsService } from './settings.service';

/**
 * Audio-Gerät eines Raums. mode "card": kompakte Bedienung für die Raum-Seite,
 * mode "page": Detailseite mit Titel, Album, Fortschritt und Geräteinfos.
 */
@Component({
  selector: 'app-audio',
  standalone: true,
  imports: [NgTemplateOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #controls>
      <div class="ctl">
        <button type="button" class="rb" aria-label="Vorheriger Titel" (click)="audio.command(roomId(), 'prev')">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M6 5v14M19 5v14l-10-7z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>
        </button>
        <button type="button" class="rb" aria-label="Stopp" (click)="audio.command(roomId(), 'stop')">
          <svg viewBox="0 0 24 24" width="20" height="20"><rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor"/></svg>
        </button>
        <button type="button" class="rb main" [attr.aria-label]="playing() ? 'Pause' : 'Wiedergabe'" (click)="audio.togglePlay(roomId())">
          @if (playing()) {
            <svg viewBox="0 0 24 24" width="26" height="26"><rect x="6" y="5" width="4" height="14" rx="1.2" fill="currentColor"/><rect x="14" y="5" width="4" height="14" rx="1.2" fill="currentColor"/></svg>
          } @else {
            <svg viewBox="0 0 24 24" width="26" height="26"><path d="M8 5l11 7-11 7z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/></svg>
          }
        </button>
        <button type="button" class="rb" aria-label="Nächster Titel" (click)="audio.command(roomId(), 'next')">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M18 5v14M5 5v14l10-7z" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="vol">
        <button type="button" class="rb small" aria-label="Leiser" (click)="audio.command(roomId(), 'volDown')">
          <svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 10v4h4l5 4V6L8 10z" fill="currentColor"/><path d="M16 10.5a2.5 2.5 0 0 1 0 3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
        <select class="volsel" aria-label="Lautstärke wählen" (change)="pickVolume($event)">
          @if (!isPreset()) {
            <option value="" selected>Lautstärke {{ state()?.volume ?? '–' }}</option>
          }
          @for (v of settings.volPresets(); track $index) {
            <option [value]="v" [selected]="v === state()?.volume">Lautstärke {{ v }}</option>
          }
        </select>
        <button type="button" class="rb small" aria-label="Lauter" (click)="audio.command(roomId(), 'volUp')">
          <svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 10v4h4l5 4V6L8 10z" fill="currentColor"/><path d="M16 9a4.5 4.5 0 0 1 0 6M18.5 6.5a8 8 0 0 1 0 11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </div>
    </ng-template>

    @if (mode() === 'card') {
      <section class="card box">
        <button type="button" class="head" (click)="open.emit()" aria-label="Audio-Details öffnen">
          <span class="title">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="6" y="3" width="12" height="18" rx="2.5" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="14.5" r="3" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="12" cy="7.5" r="1" fill="currentColor"/></svg>
            Audio · {{ state()?.name ?? 'Linn' }}
          </span>
          <span class="more">Details ›</span>
        </button>
        @if (state()?.phase === 'error') {
          <p class="err">{{ state()?.error }}</p>
          <button type="button" class="editbtn" (click)="edit.emit()">IP-Adresse ändern oder Gerät entfernen</button>
        } @else if (!state() || state()?.phase === 'connecting') {
          <p class="hint">Verbinde mit dem Audio-Gerät …</p>
        }
        <ng-container *ngTemplateOutlet="controls" />
      </section>
    } @else {
      <section class="card box page">
        <div class="cover">
          @if (state()?.track?.art; as art) {
            <img [src]="art" alt="Cover" />
          } @else {
            <svg viewBox="0 0 24 24" width="56" height="56" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="12" r="2.6" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>
          }
        </div>
        <div class="titles">
          <div class="t1">{{ state()?.track?.title ?? (state()?.transport === 'stopped' ? 'Wiedergabe gestoppt' : 'Kein Titel') }}</div>
          <div class="t2">{{ trackLine() }}</div>
          @if (state()?.track?.station; as st) { <div class="t2">📻 {{ st }}</div> }
        </div>
        @if (progress() !== null) {
          <div class="bar"><div class="fill" [style.width.%]="progress()"></div></div>
          <div class="times"><span>{{ clock(state()?.position) }}</span><span>{{ clock(state()?.duration) }}</span></div>
        }
        <ng-container *ngTemplateOutlet="controls" />
        <div class="slider">
          <input type="range" min="0" max="100" step="1" aria-label="Lautstärke-Regler"
                 [value]="state()?.volume ?? 0" (input)="sliding.set(+$any($event.target).value)" (change)="setVol(+$any($event.target).value)" />
          <span>{{ sliding() ?? state()?.volume ?? '–' }}</span>
        </div>
      </section>
      <section class="card box info">
        <div class="irow"><span>Gerät</span><span>{{ state()?.name ?? '–' }}</span></div>
        <div class="irow"><span>Adresse</span><span>{{ ip() ?? '–' }}</span></div>
        <div class="irow"><span>Status</span><span>{{ statusText() }}</span></div>
        @if (state()?.error; as err) { <p class="err">{{ err }}</p> }
        <button type="button" class="editbtn" (click)="edit.emit()">Audio-Gerät bearbeiten / entfernen</button>
        @if (services().length > 0) {
          <details>
            <summary>Technische Details</summary>
            @if (state()?.raw) { <pre class="raw">{{ state()?.raw }}</pre> }
            @for (s of services(); track s) { <div class="svc">{{ s }}</div> }
          </details>
        }
      </section>
    }
  `,
  styles: [
    `
      :host { display: block; }
      .box { margin-top: 10px; padding: 12px; }
      .head { display: flex; width: 100%; justify-content: space-between; align-items: center; background: none; border: 0; color: var(--mut); font-size: 11px; padding: 0 0 8px; text-align: left; }
      .title { display: inline-flex; align-items: center; gap: 6px; }
      .more { color: var(--mut); }
      .ctl { display: flex; justify-content: space-between; align-items: center; padding: 2px 4px 0; }
      .rb { width: 46px; height: 46px; border-radius: 50%; border: 0; background: var(--card-2); color: var(--txt); display: flex; align-items: center; justify-content: center; }
      .rb.main { width: 56px; height: 56px; background: var(--acc); color: #0b1626; }
      .rb.small { width: 46px; height: 38px; border-radius: 19px; }
      .rb:active { transform: scale(0.96); }
      .vol { display: flex; align-items: center; justify-content: center; gap: 12px; margin-top: 12px; }
      .volval { min-width: 120px; text-align: center; font-size: 12px; color: var(--mut); }
      .err { margin: 6px 0; font-size: 12px; color: #ff9a8f; }
      .hint { margin: 6px 0; font-size: 12px; color: var(--mut); }
      .page { text-align: center; padding: 16px 12px; }
      .cover { width: 150px; height: 150px; margin: 0 auto 12px; border-radius: 14px; background: var(--card-2); color: var(--mut); display: flex; align-items: center; justify-content: center; overflow: hidden; }
      .cover img { width: 100%; height: 100%; object-fit: cover; }
      .t1 { font-size: 16px; font-weight: 500; }
      .t2 { color: var(--mut); font-size: 13px; min-height: 18px; }
      .bar { height: 4px; border-radius: 2px; background: #223754; margin: 14px 6px 4px; }
      .fill { height: 4px; border-radius: 2px; background: var(--acc); }
      .times { display: flex; justify-content: space-between; font-size: 11px; color: var(--mut); padding: 0 6px 8px; }
      .info { font-size: 12px; }
      .irow { display: flex; justify-content: space-between; padding: 4px 0; }
      .irow span:first-child { color: var(--mut); }
      details { margin-top: 6px; color: var(--mut); }
      .volsel { min-width: 150px; height: 38px; border-radius: 19px; border: 0; background: var(--card-2); color: var(--txt); font-size: 13px; text-align: center; text-align-last: center; padding: 0 10px; }
      .editbtn { margin-top: 8px; width: 100%; height: 38px; border-radius: 10px; border: 1px solid #2a4468; background: transparent; color: var(--acc); font-size: 13px; }
      .slider { display: flex; align-items: center; gap: 10px; margin-top: 14px; }
      .slider input { flex: 1; accent-color: var(--acc); height: 28px; }
      .slider span { width: 28px; text-align: right; font-size: 12px; color: var(--mut); }
      .raw { font-size: 10px; white-space: pre-wrap; word-break: break-all; text-align: left; }
      .svc { font-size: 10px; word-break: break-all; }
    `,
  ],
})
export class AudioComponent {
  readonly audio = inject(AudioService);
  readonly roomId = input.required<string>();
  readonly mode = input<'card' | 'page'>('card');
  readonly open = output<void>();
  readonly edit = output<void>();
  readonly settings = inject(SettingsService);
  readonly sliding = signal<number | null>(null);

  readonly isPreset = computed(() => this.settings.volPresets().includes(this.state()?.volume ?? -1));

  pickVolume(event: Event): void {
    const v = Number((event.target as HTMLSelectElement).value);
    if (Number.isFinite(v) && (event.target as HTMLSelectElement).value !== '') void this.audio.setVolume(this.roomId(), v);
  }

  setVol(v: number): void {
    this.sliding.set(null);
    void this.audio.setVolume(this.roomId(), v);
  }

  readonly state = computed(() => this.audio.states()[this.roomId()] ?? null);
  readonly ip = computed(() => this.audio.config()[this.roomId()] ?? null);
  readonly services = computed(() => this.state()?.services ?? []);
  readonly playing = computed(() => this.state()?.transport === 'playing');

  readonly progress = computed(() => {
    const s = this.state();
    if (!s || s.position === null || s.duration === null || s.duration <= 0) return null;
    return Math.max(0, Math.min(100, (s.position / s.duration) * 100));
  });

  readonly trackLine = computed(() => {
    const t = this.state()?.track;
    return [t?.artist, t?.album].filter((x) => !!x).join(' · ');
  });

  readonly statusText = computed(() => {
    const s = this.state();
    if (!s) return 'nicht verbunden';
    if (s.phase === 'error') return 'Fehler';
    if (s.phase === 'connecting') return 'verbinde …';
    return { playing: 'spielt', paused: 'pausiert', stopped: 'gestoppt', other: 'bereit' }[s.transport ?? 'other'];
  });

  clock(seconds: number | null | undefined): string {
    if (seconds === null || seconds === undefined) return '';
    const m = Math.floor(seconds / 60);
    const s = Math.floor(seconds % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
  }
}
