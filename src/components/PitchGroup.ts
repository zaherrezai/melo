import type { ToolbarGroupDef } from './Toolbar';
import { t } from '../i18n';

/** Shared Lower / Higher group, used by both the Melody (Studio) and Song (Arrange) bars. */
export function PitchGroup(onShift: (direction: -1 | 1) => void, disabled = false): ToolbarGroupDef {
  return {
    id: 'pitch',
    items: [
      { id: 'lower', icon: 'down', label: t('pitch.lower'), onClick: () => onShift(-1), disabled },
      { id: 'higher', icon: 'up', label: t('pitch.higher'), onClick: () => onShift(1), disabled },
    ],
  };
}
