import { applyReading } from '../core/styles';
import { getSettings, onSettingsChange } from '../core/config';

export function startReading(): void {
  applyReading(getSettings().reading);
  onSettingsChange((settings) => applyReading(settings.reading));
}
