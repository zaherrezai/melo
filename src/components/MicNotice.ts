import { h } from './dom';
import { Button } from './Button';
import { icon as iconSvg } from './icons';
import { t, type TextKey } from '../i18n';
import type { MicStatus } from '../detection/recorder';

/** Explains, in plain words, why the microphone cannot be used and what to do instead. */
export function MicNotice(status: Exclude<MicStatus, 'ok'>, actions: { onOpenFile?: () => void; onClose?: () => void } = {}): HTMLElement {
  return h(
    'div',
    { class: 'notice', role: 'alert' },
    h('span', { class: 'notice__icon', html: iconSvg('mic') }),
    h(
      'div',
      { class: 'notice__text' },
      h('strong', {}, t(`mic.${status}.title` as TextKey)),
      h('p', {}, t(`mic.${status}.text` as TextKey)),
      actions.onOpenFile || actions.onClose
        ? h(
            'div',
            { class: 'button-row' },
            actions.onOpenFile ? Button({ label: t('studio.openRecording'), icon: 'upload', onClick: actions.onOpenFile }) : null,
            actions.onClose ? Button({ label: t('mic.close'), variant: 'subtle', onClick: actions.onClose }) : null,
          )
        : null,
    ),
  );
}
