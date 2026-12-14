import { NgTemplateOutlet } from '@angular/common';
import { ChangeDetectionStrategy, Component, computed, inject, input, output, signal, OnInit } from '@angular/core';
import { DEFAULT_APPS, FAVORITE_SLOTS } from './tv';
import { TvService } from './tv.service';

/**
 * Samsung-Fernseher eines Raums. mode "card": kompakte Bedienung für die Raum-Seite,
 * mode "page": Detailseite mit Programmnummer, Favoriten, Fernbedienung und Apps.
 */
@Component({
  selector: 'app-tv',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <ng-template #basics>
      <div class="ctl">
        <button type="button" class="rb pwr" [class.on]="state()?.power === 'on'" aria-label="Ein oder Aus" (click)="tv.power(roomId())">
          <svg viewBox="0 0 24 24" width="22" height="22"><path d="M12 3v8M7.5 6.5a7 7 0 1 0 9 0" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
        </button>
        <button type="button" class="rb" aria-label="Leiser" (click)="tv.key(roomId(), 'KEY_VOLDOWN')">
          <svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 10v4h4l5 4V6L8 10z" fill="currentColor"/><path d="M16 12h5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
        <button type="button" class="rb" aria-label="Stumm" (click)="tv.key(roomId(), 'KEY_MUTE')">
          <svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 10v4h4l5 4V6L8 10z" fill="currentColor"/><path d="M16 9l5 6M21 9l-5 6" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
        <button type="button" class="rb" aria-label="Lauter" (click)="tv.key(roomId(), 'KEY_VOLUP')">
          <svg viewBox="0 0 24 24" width="20" height="20"><path d="M4 10v4h4l5 4V6L8 10z" fill="currentColor"/><path d="M16 10.5a2.5 2.5 0 0 1 0 3M18.5 8a6 6 0 0 1 0 8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        </button>
      </div>
      <div class="chan">
        <button type="button" class="rb small" aria-label="Programm zurück" (click)="tv.key(roomId(), 'KEY_CHDOWN')">P −</button>
        <select class="favsel" aria-label="Sender wählen" (change)="pickFavorite($event)">
          <option value="" selected>{{ favorites().length ? 'Sender wählen …' : 'Keine Favoriten (Details)' }}</option>
          @for (f of favorites(); track f.nr + f.name) {
            <option [value]="f.nr">{{ f.name !== '' ? f.name + ' · ' + f.nr : 'Programm ' + f.nr }}</option>
          }
        </select>
        <button type="button" class="rb small" aria-label="Programm vor" (click)="tv.key(roomId(), 'KEY_CHUP')">P +</button>
      </div>
    </ng-template>

    @if (mode() === 'card') {
      <section class="card box">
        <button type="button" class="head" (click)="open.emit()" aria-label="TV-Details öffnen">
          <span class="title">
            <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><rect x="3" y="5" width="18" height="12" rx="2" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M9 20h6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
            TV · {{ statusText() }}
          </span>
          <span class="more">Details ›</span>
        </button>
        @if (state()?.error; as err) {
          <p class="err">{{ err }}</p>
        }
        <ng-container *ngTemplateOutlet="basics" />
      </section>
    } @else {
      <section class="card box">
        <div class="head static"><span class="title">Status</span><span>{{ statusText() }}</span></div>
        @if (state()?.error; as err) {
          <p class="err">{{ err }}</p>
        }
        <ng-container *ngTemplateOutlet="basics" />
      </section>

      <section class="card box">
        <div class="head static"><span class="title">Programm</span></div>
        <div class="nrrow">
          <input class="nr" type="text" inputmode="numeric" maxlength="5" placeholder="Nummer" aria-label="Programmnummer"
                 [value]="nr()" (input)="setNr($event)" (keydown.enter)="go()" />
          <button type="button" class="go" (click)="go()">Umschalten</button>
        </div>
        <div class="pad">
          @for (d of digits; track d) {
            <button type="button" (click)="addDigit(d)">{{ d }}</button>
          }
          <button type="button" class="clr" (click)="backspace()" aria-label="Eine Ziffer löschen">⌫</button>
        </div>
        @if (favorites().length) {
          <div class="favgrid">
            @for (f of favorites(); track f.nr + f.name) {
              <button type="button" class="fav" (click)="tv.channel(roomId(), f.nr)">
                <b>{{ f.nr }}</b><span>{{ f.name }}</span>
              </button>
            }
          </div>
        }
        <button type="button" class="editbtn" (click)="editFavs.set(!editFavs())">
          {{ editFavs() ? 'Favoriten fertig' : 'Favoriten bearbeiten' }}
        </button>
        @if (editFavs()) {
          <div class="favedit">
            @for (f of allFavorites(); track $index; let i = $index) {
              <div class="favrow">
                <span class="idx">{{ i + 1 }}</span>
                <input #n type="text" placeholder="Name, z. B. ZDF" [value]="f.name" (change)="saveFav(i, n.value, r.value)" />
                <input #r type="text" inputmode="numeric" maxlength="5" placeholder="Nr." [value]="f.nr" (change)="saveFav(i, n.value, r.value)" />
              </div>
            }
            <p class="hint">Bis zu {{ slots }} Sender mit Name und Programmnummer. Leere Zeilen werden nicht angezeigt.</p>
          </div>
        }
      </section>

      <section class="card box">
        <div class="head static"><span class="title">Fernbedienung</span></div>
        <div class="dpad">
          <span></span><button type="button" (click)="key('KEY_UP')" aria-label="Hoch">▲</button><span></span>
          <button type="button" (click)="key('KEY_LEFT')" aria-label="Links">◀</button>
          <button type="button" class="ok" (click)="key('KEY_ENTER')">OK</button>
          <button type="button" (click)="key('KEY_RIGHT')" aria-label="Rechts">▶</button>
          <span></span><button type="button" (click)="key('KEY_DOWN')" aria-label="Runter">▼</button><span></span>
        </div>
        <div class="keys">
          <button type="button" (click)="key('KEY_RETURN')">Zurück</button>
          <button type="button" (click)="key('KEY_HOME')">Home</button>
          <button type="button" (click)="key('KEY_EXIT')">Beenden</button>
          <button type="button" (click)="key('KEY_MENU')">Menü</button>
          <button type="button" (click)="key('KEY_SOURCE')">Quelle</button>
          <button type="button" (click)="key('KEY_TOOLS')">Tools</button>
          <button type="button" (click)="key('KEY_INFO')">Info</button>
          <button type="button" (click)="key('KEY_GUIDE')">Guide</button>
          <button type="button" (click)="key('KEY_PRECH')">Letzter Sender</button>
        </div>
        <div class="keys media">
          <button type="button" (click)="key('KEY_REWIND')" aria-label="Zurückspulen">⏪</button>
          <button type="button" (click)="key('KEY_PLAY')" aria-label="Wiedergabe">▶</button>
          <button type="button" (click)="key('KEY_PAUSE')" aria-label="Pause">⏸</button>
          <button type="button" (click)="key('KEY_STOP')" aria-label="Stopp">⏹</button>
          <button type="button" (click)="key('KEY_FF')" aria-label="Vorspulen">⏩</button>
        </div>
        <div class="colors">
          <button type="button" class="c red" (click)="key('KEY_RED')" aria-label="Rot"></button>
          <button type="button" class="c green" (click)="key('KEY_GREEN')" aria-label="Grün"></button>
          <button type="button" class="c yellow" (click)="key('KEY_YELLOW')" aria-label="Gelb"></button>
          <button type="button" class="c blue" (click)="key('KEY_CYAN')" aria-label="Blau"></button>
        </div>
      </section>

      <section class="card box">
        <div class="head static"><span class="title">Apps</span></div>
        <div class="apps">
          @for (a of apps(); track a.id) {
            <button type="button" (click)="tv.launch(roomId(), a.id)">{{ a.name }}</button>
          }
        </div>
        <button type="button" class="editbtn" (click)="tv.loadApps(roomId())">Installierte Apps vom Fernseher laden</button>
      </section>

      <section class="card box info">
        <div class="irow"><span>Adresse</span><span>{{ cfg()?.ip ?? '–' }}</span></div>
        <div class="irow"><span>MAC-Adresse</span><span>{{ cfg()?.mac || 'nicht eingetragen' }}</span></div>
        <div class="irow"><span>Gekoppelt</span><span>{{ cfg()?.token ? 'ja' : 'nein' }}</span></div>
        <button type="button" class="editbtn" (click)="edit.emit()">TV bearbeiten / entfernen</button>
      </section>
    }
  `,
  styles: [
    `
      :host { display: block; }
      .box { margin-top: 10px; padding: 12px; }
      .head { display: flex; width: 100%; justify-content: space-between; align-items: center; background: none; border: 0; color: var(--mut); font-size: 11px; padding: 0 0 8px; text-align: left; }
      .head.static { cursor: default; }
      .title { display: inline-flex; align-items: center; gap: 6px; }
      .more { color: var(--mut); }
      .ctl { display: flex; justify-content: space-between; align-items: center; padding: 2px 4px 0; }
      .rb { width: 46px; height: 46px; border-radius: 50%; border: 0; background: var(--card-2); color: var(--txt); display: flex; align-items: center; justify-content: center; font-size: 13px; }
      .rb.pwr.on { background: var(--acc); color: #0b1626; }
      .rb.small { width: 54px; height: 38px; border-radius: 19px; }
      .rb:active { transform: scale(0.96); }
      .chan { display: flex; align-items: center; gap: 8px; margin-top: 12px; }
      .favsel { flex: 1; min-width: 0; height: 38px; border-radius: 19px; border: 0; background: var(--card-2); color: var(--txt); font-size: 13px; text-align: center; text-align-last: center; padding: 0 10px; }
      .err { margin: 6px 0; font-size: 12px; color: #ff9a8f; }
      .hint { margin: 8px 0 0; font-size: 12px; color: var(--mut); }
      .editbtn { margin-top: 10px; width: 100%; height: 38px; border-radius: 10px; border: 1px solid #2a4468; background: transparent; color: var(--acc); font-size: 13px; }
      .nrrow { display: flex; gap: 8px; }
      .nr { flex: 1; min-width: 0; height: 44px; border-radius: 10px; border: 0.5px solid var(--line); background: var(--bg-2); color: var(--txt); font-size: 20px; text-align: center; letter-spacing: 0.1em; }
      .go { height: 44px; padding: 0 16px; border-radius: 10px; border: 0; background: var(--acc); color: #0b1626; font-size: 14px; font-weight: 500; }
      .pad { display: grid; grid-template-columns: repeat(5, 1fr); gap: 6px; margin-top: 10px; }
      .pad button, .keys button, .apps button, .dpad button { height: 40px; border-radius: 10px; border: 0; background: var(--card-2); color: var(--txt); font-size: 14px; }
      .pad .clr { color: var(--mut); }
      .favgrid { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; margin-top: 12px; }
      .fav { display: flex; align-items: center; gap: 10px; height: 44px; padding: 0 10px; border-radius: 10px; border: 0; background: var(--card-2); color: var(--txt); text-align: left; min-width: 0; }
      .fav b { min-width: 28px; color: var(--acc); font-size: 15px; }
      .fav span { font-size: 13px; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
      .favedit { margin-top: 10px; }
      .favrow { display: grid; grid-template-columns: 22px 1fr 76px; gap: 8px; align-items: center; margin-top: 6px; }
      .favrow .idx { color: var(--mut); font-size: 12px; text-align: right; }
      .favrow input { height: 38px; min-width: 0; border-radius: 8px; border: 0.5px solid var(--line); background: var(--bg-2); color: var(--txt); font-size: 14px; padding: 0 10px; }
      .dpad { display: grid; grid-template-columns: repeat(3, 64px); gap: 8px; justify-content: center; }
      .dpad button { height: 52px; }
      .dpad .ok { background: var(--acc); color: #0b1626; font-weight: 600; }
      .keys { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin-top: 12px; }
      .keys.media { grid-template-columns: repeat(5, 1fr); }
      .colors { display: grid; grid-template-columns: repeat(4, 1fr); gap: 8px; margin-top: 12px; }
      .c { height: 14px !important; border-radius: 7px !important; }
      .red { background: #e5534b !important; } .green { background: #46b35a !important; } .yellow { background: #e6b84a !important; } .blue { background: #4a8fe6 !important; }
      .apps { display: grid; grid-template-columns: repeat(2, 1fr); gap: 8px; }
      .info { font-size: 12px; }
      .irow { display: flex; justify-content: space-between; padding: 4px 0; }
      .irow span:first-child { color: var(--mut); }
    `,
  ],
  imports: [NgTemplateOutlet],
})
export class TvComponent implements OnInit {
  readonly roomId = input.required<string>();
  readonly mode = input<'card' | 'page'>('card');
  readonly open = output<void>();
  readonly edit = output<void>();
  readonly tv = inject(TvService);

  readonly digits = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'];
  readonly slots = FAVORITE_SLOTS;
  readonly nr = signal('');
  readonly editFavs = signal(false);

  readonly cfg = computed(() => this.tv.cfg(this.roomId()));
  readonly state = computed(() => this.tv.stateOf(this.roomId()));
  readonly allFavorites = computed(() => this.cfg()?.favorites ?? []);
  readonly favorites = computed(() => this.allFavorites().filter((f) => f.nr !== ''));
  readonly apps = computed(() => this.state()?.apps ?? DEFAULT_APPS);

  readonly statusText = computed(() => {
    const p = this.state()?.power;
    return p === 'on' ? 'Ein' : p === 'standby' ? 'Standby' : p === 'off' ? 'Aus' : '…';
  });

  ngOnInit(): void {
    void this.tv.refresh(this.roomId());
  }

  key(key: string): void {
    void this.tv.key(this.roomId(), key);
  }

  pickFavorite(event: Event): void {
    const select = event.target as HTMLSelectElement;
    const nr = select.value;
    select.value = '';
    if (nr !== '') void this.tv.channel(this.roomId(), nr);
  }

  setNr(event: Event): void {
    this.nr.set((event.target as HTMLInputElement).value.replace(/\D/g, '').slice(0, 5));
  }

  addDigit(d: string): void {
    if (this.nr().length < 5) this.nr.set(this.nr() + d);
  }

  backspace(): void {
    this.nr.set(this.nr().slice(0, -1));
  }

  go(): void {
    const nr = this.nr();
    if (nr !== '') void this.tv.channel(this.roomId(), nr);
  }

  saveFav(index: number, name: string, nr: string): void {
    this.tv.setFavorite(this.roomId(), index, { name, nr });
  }
}
