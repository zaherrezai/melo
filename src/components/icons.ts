/** Inline 24x24 stroke icons (drawn at 16px). */
const paths: Record<string, string> = {
  play: '<path d="M7 4.5v15l12-7.5z" fill="currentColor" stroke="none"/>',
  pause: '<rect x="6" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/><rect x="14" y="4.5" width="4" height="15" rx="1" fill="currentColor" stroke="none"/>',
  toStart: '<path d="M6 5v14"/><path d="M19 5v14l-10-7z" fill="currentColor"/>',
  loop: '<path d="M17 2l3 3-3 3"/><path d="M4 11V9a4 4 0 0 1 4-4h12"/><path d="M7 22l-3-3 3-3"/><path d="M20 13v2a4 4 0 0 1-4 4H4"/>',
  undo: '<path d="M9 14L4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  minus: '<path d="M5 12h14"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="2" fill="currentColor" stroke="none"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  pencil: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13 7l4 4"/>',
  eraser: '<path d="M7 21h13"/><path d="M5 15l9-9 5 5-8 8H8z"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  down: '<path d="M12 5v14M6 13l6 6 6-6"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  more: '<circle cx="5" cy="12" r="1.5" fill="currentColor"/><circle cx="12" cy="12" r="1.5" fill="currentColor"/><circle cx="19" cy="12" r="1.5" fill="currentColor"/>',
  note: '<circle cx="8" cy="18" r="3"/><path d="M11 18V4l8 3"/>',
  sliders: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
  layers: '<path d="M12 3l9 5-9 5-9-5z"/><path d="M3 13l9 5 9-5"/>',
  gear: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
  close: '<path d="M6 6l12 12M18 6L6 18"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  upload: '<path d="M12 20V9M7 14l5-5 5 5M5 4h14"/>',
  volume: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M16 9a4 4 0 0 1 0 6"/>',
  mute: '<path d="M4 9v6h4l5 4V5L8 9z"/><path d="M17 9l4 6M21 9l-4 6"/>',
  copy: '<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V4H4v12h4"/>',
  slide: '<path d="M3 18c6 0 6-12 18-12"/>',
  file: '<path d="M6 3h8l4 4v14H6z"/><path d="M14 3v4h4"/>',
  sparkle: '<path d="M12 4v16M4 12h16"/>',
  // preset icons
  piano: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M8 5v14M13 5v14M18 5v14"/><path d="M6.5 5v7M11 5v7M16 5v7" stroke-width="3"/>',
  keys: '<rect x="3" y="7" width="18" height="10" rx="2"/><path d="M7 11h0M10 11h0M13 11h0M16 11h0" stroke-width="2.5"/>',
  pluck: '<path d="M4 20L20 4"/><path d="M8 20c0-4 4-8 8-8"/>',
  bass: '<path d="M5 19c3 0 4-3 4-7s1-7 4-7"/><circle cx="16" cy="8" r="3"/>',
  pad: '<path d="M3 15c3-6 6-6 9 0s6 6 9 0"/>',
  strings: '<path d="M7 3v18M11 3v18M15 3v18M19 3v18"/>',
  bell: '<path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4z"/><path d="M10 20a2 2 0 0 0 4 0"/>',
  organ: '<path d="M5 20V8M9 20V5M13 20V9M17 20V6"/><path d="M3 20h18"/>',
  flute: '<path d="M3 15L15 3l6 6L9 21z"/><circle cx="11" cy="11" r="1" fill="currentColor"/><circle cx="14" cy="8" r="1" fill="currentColor"/>',
  lead: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  musicBox: '<rect x="4" y="9" width="16" height="11" rx="2"/><path d="M4 9l4-5h8l4 5"/><circle cx="12" cy="14.5" r="2"/>',
};

export function icon(name: string): string {
  const body = paths[name] ?? paths.note;
  return `<svg class="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
