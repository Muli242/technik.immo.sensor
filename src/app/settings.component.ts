import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { BackupService } from './backup.service';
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
  private readonly backup = inject(BackupService);

  readonly includeHistory = signal(false);
  readonly exportText = signal('');
  readonly importText = signal('');
  readonly backupMsg = signal<{ kind: 'ok' | 'error'; text: string } | null>(null);
  readonly canShare = typeof navigator !== 'undefined' && typeof (navigator as any).share === 'function';

  toggleHistory(event: Event): void {
    this.includeHistory.set((event.target as HTMLInputElement).checked);
    if (this.exportText() !== '') this.exportText.set(this.backup.export(this.includeHistory()));
  }

  makeExport(): void {
    this.exportText.set(this.backup.export(this.includeHistory()));
    this.backupMsg.set(null);
  }

  async copyExport(): Promise<void> {
    const text = this.exportText();
    try {
      await navigator.clipboard.writeText(text);
      this.backupMsg.set({ kind: 'ok', text: 'In die Zwischenablage kopiert. Jetzt z. B. in eine Notiz oder Nachricht einfügen.' });
    } catch {
      this.backupMsg.set({ kind: 'error', text: 'Kopieren hat nicht geklappt. Den Text lange antippen und selbst kopieren.' });
    }
  }

  async shareExport(): Promise<void> {
    try {
      await (navigator as any).share({ title: 'Room Control Sicherung', text: this.exportText() });
    } catch {
      /* abgebrochen */
    }
  }

  onImportText(event: Event): void {
    this.importText.set((event.target as HTMLTextAreaElement).value);
  }

  async onImportFile(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    try {
      this.importText.set(await file.text());
      this.backupMsg.set({ kind: 'ok', text: 'Datei geladen. Mit „Wiederherstellen“ übernehmen.' });
    } catch {
      this.backupMsg.set({ kind: 'error', text: 'Die Datei konnte nicht gelesen werden.' });
    }
    input.value = '';
  }

  async pasteImport(): Promise<void> {
    try {
      this.importText.set(await navigator.clipboard.readText());
    } catch {
      this.backupMsg.set({ kind: 'error', text: 'Einfügen hat nicht geklappt. Den Text ins Feld einfügen (lange antippen).' });
    }
  }

  restore(): void {
    const check = this.backup.parse(this.importText());
    if (!check.ok) {
      this.backupMsg.set({ kind: 'error', text: check.message });
      return;
    }
    const n = Object.keys(check.data).length;
    if (!window.confirm(`Die aktuellen Einstellungen werden durch die Sicherung ersetzt (${n} Einträge). Fortfahren?`)) return;
    const result = this.backup.restore(this.importText());
    this.backupMsg.set({ kind: result.ok ? 'ok' : 'error', text: result.message });
    if (result.ok) setTimeout(() => location.reload(), 600);
  }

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
