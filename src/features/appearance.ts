import { applyAppearance } from '../core/styles';
import { getSettings, onSettingsChange } from '../core/config';

export function startAppearance(): void {
  applyAppearance(getSettings().appearance);
  onSettingsChange((settings) => applyAppearance(settings.appearance));
}
