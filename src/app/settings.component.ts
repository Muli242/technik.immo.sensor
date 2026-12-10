import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { APP_VERSION } from './build-info';
import { UpdateService } from './update.service';
import { HistoryService } from './history.service';
import { Prefs, SettingsService } from './settings.service';
import { Sensor, SwitchbotService } from './switchbot.service';

@Component({
  selector: 'app-settings',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: './settings.component.html',
  styleUrl: './settings.component.css',
})
export class SettingsComponent {
  readonly bt = inject(SwitchbotService);
  readonly settings = inject(SettingsService);
  readonly update = inject(UpdateService);
  readonly appVersion = APP_VERSION;

  lastCheckText(): string {
    const t = this.update.lastCheck();
    return t === null ? '' : new Date(t).toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' }) + ' Uhr';
  }
  private readonly history = inject(HistoryService);

  rename(sensor: Sensor): void {
    const name = window.prompt('Name des Geräts', sensor.name);
    if (name !== null && name.trim() !== '') {
      this.bt.rename(sensor.id, name.trim());
    }
  }

  remove(sensor: Sensor): void {
    const ok = window.confirm(
      `„${sensor.name}“ aus der App entfernen? Der gespeicherte Verlauf dieses Geräts wird gelöscht.`,
    );
    if (ok) this.bt.remove(sensor.id);
  }

  setPref(key: keyof Prefs, event: Event): void {
    const input = event.target as HTMLInputElement;
    const raw = input.value.trim().replace(',', '.');
    const value = Number(raw);
    if (raw !== '' && Number.isFinite(value)) {
      this.settings.set(key, value);
    }
    input.value = String(this.settings.prefs()[key]);
  }

  setVolPreset(index: number, event: Event): void {
    const input = event.target as HTMLInputElement;
    const value = Number(input.value.trim());
    if (input.value.trim() !== '') this.settings.setVolPreset(index, value);
    input.value = String(this.settings.volPresets()[index]);
  }

  resetVolPresets(): void {
    this.settings.resetVolPresets();
  }

  resetPrefs(): void {
    this.settings.reset();
  }

  clearHistory(): void {
    if (window.confirm('Den gesamten gespeicherten Verlauf aller Geräte löschen?')) {
      this.history.clearAll();
    }
  }
}
