import { applyLayout } from '../core/styles';
import { getSettings, onSettingsChange } from '../core/config';

export function startLayout(): void {
  applyLayout(getSettings().layout);
  onSettingsChange((settings) => applyLayout(settings.layout));
}
