import { h } from '../../components/dom';
import { Panel } from '../../components/Panel';
import { Button } from '../../components/Button';
import { toast } from '../../components/Toast';
import { icon as iconSvg } from '../../components/icons';
import { t } from '../../i18n';
import { localName } from '../../i18n/names';
import { downloadPack, fetchPackList, importPackFile, installedPacks, isInstalled, onPacksChanged, removePack, type PackListing } from '../../audio/packs';

/** Settings panel: sound packs offered with the app, packs added from a file, install and remove. */
export function PacksPanel(): { el: HTMLElement; dispose: () => void } {
  const listHost = h('div', { class: 'pack-list' });
  let offered: PackListing[] | null = null;
  let offerError = false;
  const busy = new Set<string>();

  const fileInput = h('input', { type: 'file', accept: '.json,.melopack,application/json', hidden: true });
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files?.[0];
    fileInput.value = '';
    if (!file) return;
    try {
      const p = await importPackFile(file);
      toast(t('packs.added', { name: localName(p.name) }));
    } catch (e) {
      console.warn(e);
      toast(t('packs.invalid'), 'error');
    }
  });

  /** Joins short facts; each is isolated so numbers and Latin text keep their order in Persian. */
  const facts = (parts: string[]) => parts.filter(Boolean).map((x) => `\u2068${x}\u2069`).join(' · ');

  function row(id: string, name: string, desc: string, meta: string, actions: HTMLElement[]) {
    return h(
      'div',
      { class: 'pack' },
      h('span', { class: 'pack__icon', html: iconSvg('package') }),
      h('div', { class: 'pack__text' }, h('div', { class: 'pack__name' }, name), desc ? h('p', { class: 'pack__desc' }, desc) : null, meta ? h('p', { class: 'pack__desc' }, meta) : null),
      h('div', { class: 'pack__actions', 'data-pack': id }, actions),
    );
  }

  async function install(l: PackListing) {
    busy.add(l.id);
    render();
    try {
      const p = await downloadPack(l);
      toast(t('packs.added', { name: localName(p.name) }));
    } catch (e) {
      console.warn(e);
      toast(t('packs.failed'), 'error');
    } finally {
      busy.delete(l.id);
      render();
    }
  }

  function render() {
    const rows: HTMLElement[] = [];
    const shown = new Set<string>();
    for (const l of offered ?? []) {
      shown.add(l.id);
      const have = isInstalled(l.id);
      const meta = facts([l.sounds ? t('packs.sounds', { n: l.sounds }) : '', l.sizeKb ? `${(l.sizeKb / 1024).toFixed(1)} MB` : '', l.license ?? '']);
      rows.push(
        row(l.id, localName(l.name), l.description ? localName(l.description) : '', meta, [
          have
            ? Button({ label: t('packs.remove'), icon: 'trash', variant: 'subtle', onClick: () => void removePack(l.id) })
            : Button({ label: busy.has(l.id) ? t('packs.downloading') : t('packs.get'), icon: 'download', variant: 'primary', disabled: busy.has(l.id), onClick: () => void install(l) }),
        ]),
      );
    }
    // Packs added from a file (not in the offered list).
    for (const p of installedPacks()) {
      if (shown.has(p.id)) continue;
      const meta = facts([t('packs.sounds', { n: p.sounds.length }), p.license ?? '']);
      rows.push(row(p.id, localName(p.name), p.description ? localName(p.description) : '', meta, [Button({ label: t('packs.remove'), icon: 'trash', variant: 'subtle', onClick: () => void removePack(p.id) })]));
    }
    listHost.replaceChildren(...rows);
    if (offered === null && !offerError) listHost.prepend(h('p', { class: 'hint' }, t('packs.loading')));
    if (offerError) listHost.prepend(h('p', { class: 'hint' }, t('packs.listFailed')));
  }

  fetchPackList()
    .then((l) => (offered = l))
    .catch((e) => {
      console.warn(e);
      offerError = true;
    })
    .finally(render);
  const unsub = onPacksChanged(render);
  render();

  const el = Panel(t('packs.title'), [
    h('p', { class: 'hint' }, t('packs.hint')),
    listHost,
    h('div', { class: 'button-row' }, Button({ label: t('packs.import'), icon: 'upload', onClick: () => fileInput.click() })),
    fileInput,
  ], { class: 'panel--wide' });
  return { el, dispose: unsub };
}
