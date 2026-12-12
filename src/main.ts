import '@fontsource/inter/400.css';
import '@fontsource/inter/600.css';
import '@fontsource/vazirmatn/400.css';
import '@fontsource/vazirmatn/600.css';
import './design/tokens.css';
import './design/app.css';

import { h } from './components/dom';
import { TransportBar } from './components/TransportBar';
import { closeMenu } from './components/Toolbar';
import { detectLang, setLang } from './i18n';
import { engine } from './audio/engine';
import { store, type Tab } from './state/store';
import { StudioPage } from './features/studio/StudioPage';
import { ArrangePage } from './features/arrange/ArrangePage';
import { SettingsPage } from './features/settings/SettingsPage';
import { registerBuiltinPlugins, registerPlugin } from './audio/plugins';
import { EXAMPLE_WIDEN } from './audio/plugins/custom';
import { initPacks } from './audio/packs';
import { beginStart, startDone, markPlaying, SafeStartNotice } from './state/safeStart';


beginStart();

// Plugins must be registered before any sound is built.
registerBuiltinPlugins();
registerPlugin(EXAMPLE_WIDEN); // our own example plugin (src/audio/plugins/custom.ts)

setLang(detectLang());
engine.bind(() => store.project);

const root = document.getElementById('app')!;
const transportHost = h('header', { class: 'app__top' });
const pageHost = h('main', { class: 'app__main' });
root.append(h('div', { class: 'app' }, transportHost, pageHost));

let currentTab: Tab | null = null;
let disposePage: (() => void) | null = null;

function renderTransport() {
  transportHost.replaceChildren(TransportBar(store.ui.tab));
}

function mountPage(force = false) {
  const tab = store.ui.tab;
  if (tab === currentTab && !force) return;
  closeMenu();
  disposePage?.();
  currentTab = tab;
  const page = tab === 'studio' ? StudioPage() : tab === 'arrange' ? ArrangePage() : SettingsPage(() => rerenderAll());
  disposePage = page.dispose;
  pageHost.replaceChildren(page.el);
}

function rerenderAll() {
  renderTransport();
  mountPage(true);
}

store.subscribe((_state, kind) => {
  if (kind === 'sound') engine.syncGroupEffects();
  else if (kind === 'project') engine.refresh();
  renderTransport();
  mountPage();
});

// Re-render the play button when playback starts or stops.
let wasPlaying = false;
engine.onPosition((_beat, playing) => {
  if (playing !== wasPlaying) {
    wasPlaying = playing;
    markPlaying(playing);
    renderTransport();
  }
});

// Leaving the page stops the sound at once (no notes left queued in the audio thread).
window.addEventListener('pagehide', () => {
  if (engine.isPlaying) engine.stop();
});

// Audio may only start after a user gesture.
window.addEventListener('pointerdown', () => void engine.unlock(), { once: true, capture: true });

// Space bar toggles playback (not while typing).
window.addEventListener('keydown', (e) => {
  if (e.code !== 'Space' || (e.target as HTMLElement).closest('input, select, textarea, button')) return;
  e.preventDefault();
  const mode = store.ui.tab === 'studio' ? 'pattern' : 'song';
  if (engine.isPlaying) engine.pause();
  else void engine.play(mode);
});

// Installed sound packs are registered first, so clips that use them get the right sound.
// (Waits at most 1.5 s, so a slow or blocked browser storage never keeps the app from starting.)
void Promise.race([initPacks(), new Promise((r) => setTimeout(r, 1500))]).finally(() => {
  // The last visit froze or crashed: offer to start with an empty song (the song is kept as a backup).
  const notice = SafeStartNotice();
  if (notice) root.prepend(notice);
  rerenderAll();
  if (!notice) void engine.preload();
  startDone();
});

// Installable app (PWA): register the service worker on HTTPS (or localhost), never inside a frame
// such as the Claude artifact viewer, where it is not allowed and not needed.
if ('serviceWorker' in navigator && window.top === window.self && (location.protocol === 'https:' || location.hostname === 'localhost') && !import.meta.env.DEV) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => undefined);
  });
}
