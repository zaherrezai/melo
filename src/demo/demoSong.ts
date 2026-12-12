import type { Clip, EffectRegion, Note, Pattern, Project, Track, TrackKind } from '../models';
import { PROJECT_VERSION, defaultEffects } from '../models';
import type { PluginSlot } from '../audio/plugins/types';

/**
 * "First Light": a demo song made only from Melo's own sounds, clips, rows and effects.
 * A minor, 112 BPM, 40 bars: intro, verse, build, chorus, break, chorus, outro.
 * Chords (one per bar, 4-bar loop): Am, F, C, G.
 */

const BAR = 4; // beats per bar
let n = 0;
const note = (pitch: number, start: number, duration: number, velocity = 0.8): Note => ({ id: `dn${n++}`, pitch, start, duration, velocity });

/** Repeats a one-bar (or longer) list of notes to fill `bars`. */
function repeat(notes: Note[], everyBars: number, bars: number): Note[] {
  const out: Note[] = [];
  for (let b = 0; b < bars; b += everyBars) for (const x of notes) out.push(note(x.pitch, x.start + b * BAR, x.duration, x.velocity));
  return out;
}

const CHORDS = [
  [57, 60, 64], // Am
  [53, 57, 60], // F
  [55, 60, 64], // C (G in the bass of the voicing for smooth movement)
  [55, 59, 62], // G
];
const ROOTS = [45, 41, 48, 43]; // A2 F2 C3 G2

function pattern(id: string, name: string, presetId: string, notes: Note[], extra: Partial<Pattern> = {}): Pattern {
  return { id, name, presetId, notes, bars: 4, effects: defaultEffects(), ...extra };
}

const slot = (id: string, pluginId: string, params: Record<string, number> = {}): PluginSlot => ({ id, pluginId, params });

export function demoSong(): Project {
  n = 0;
  // --- patterns (all 4 bars) ---
  const pad = pattern(
    'demo_pad',
    'Pad chords',
    'pad',
    CHORDS.flatMap((c, i) => c.map((p) => note(p, i * BAR, BAR, 0.55))),
  );

  const arp = pattern(
    'demo_arp',
    'Piano steps',
    'electricPiano',
    CHORDS.flatMap((c, i) => {
      const seq = [c[0], c[1], c[2], c[0] + 12, c[2], c[1], c[0] + 12, c[2]];
      return seq.map((p, k) => note(p, i * BAR + k * 0.5, 0.45, k % 2 ? 0.5 : 0.65));
    }),
  );

  const bassVerse = pattern(
    'demo_bass1',
    'Bass walk',
    'pluckBass',
    ROOTS.flatMap((r, i) => [note(r, i * BAR, 1.4, 0.85), note(r, i * BAR + 1.5, 0.5, 0.7), note(r, i * BAR + 2, 1, 0.8), note(r + 12, i * BAR + 3, 0.5, 0.6), note(r, i * BAR + 3.5, 0.5, 0.7)]),
  );

  const bassChorus = pattern(
    'demo_bass2',
    'Bass drive',
    'bass',
    ROOTS.flatMap((r, i) => Array.from({ length: 8 }, (_, k) => note(k === 6 ? r + 12 : r, i * BAR + k * 0.5, 0.42, k % 2 ? 0.65 : 0.9))),
    { plugins: [slot('demo_s_crunch', 'melo.crunch', { drive: 0.35, tone: 2500 })] },
  );

  const verse = pattern('demo_verse', 'Verse tune', 'softKeys', [
    note(76, 0, 1), note(72, 1, 0.5), note(74, 1.5, 0.5), note(76, 2, 1.5),
    note(69, 4, 1), note(72, 5, 0.5), note(69, 5.5, 0.5), note(67, 6, 1), note(69, 7, 1),
    note(67, 8, 1), note(64, 9, 0.5), note(67, 9.5, 0.5), note(72, 10, 2),
    note(71, 12, 1), note(74, 13, 1), note(71, 14, 0.5), note(69, 14.5, 0.5), note(67, 15, 1),
  ]);

  const hook = pattern('demo_hook', 'Chorus tune', 'lead', [
    note(81, 0, 0.7), note(79, 0.75, 0.7), note(76, 1.5, 0.5), note(81, 2, 0.7), note(79, 2.75, 0.7), note(76, 3.5, 0.5),
    note(77, 4, 0.7), note(76, 4.75, 0.7), note(72, 5.5, 0.5), note(77, 6, 1), note(76, 7, 0.5), note(72, 7.5, 0.5),
    note(76, 8, 0.7), note(74, 8.75, 0.7), note(72, 9.5, 0.5), note(76, 10, 0.7), note(79, 10.75, 0.7), note(76, 11.5, 0.5),
    note(74, 12, 1.5), note(71, 13.5, 0.5), note(74, 14, 1), note(79, 15, 1),
  ]);

  // drums: kick 36, snare 38, clap 39, closed hat 42, open hat 46, crash 49
  const beatA = [
    note(36, 0, 0.25, 0.95), note(36, 2.5, 0.25, 0.7), note(36, 2, 0.25, 0.9),
    note(38, 1, 0.25, 0.85), note(38, 3, 0.25, 0.85),
    ...Array.from({ length: 8 }, (_, k) => note(42, k * 0.5, 0.25, k % 2 ? 0.45 : 0.65)),
  ];
  const drumsVerse = pattern('demo_beat1', 'Verse beat', 'drumsClassic', repeat(beatA, 1, 4));

  const beatB = [
    ...[0, 1, 2, 3].map((b) => note(36, b, 0.25, 0.95)),
    note(39, 1, 0.25, 0.85), note(39, 3, 0.25, 0.85), note(38, 3, 0.25, 0.5),
    ...[0.5, 1.5, 2.5, 3.5].map((b) => note(46, b, 0.25, 0.6)),
    ...Array.from({ length: 16 }, (_, k) => note(42, k * 0.25, 0.2, k % 4 === 0 ? 0.55 : 0.35)),
  ];
  const drumsChorus = pattern('demo_beat2', 'Chorus beat', 'drumsHouse', [note(49, 0, 1, 0.8), ...repeat(beatB, 1, 4)]);

  // build: 3 bars of the verse beat, then a snare roll that gets faster and louder
  const roll: Note[] = [];
  for (let k = 0; k < 8; k++) roll.push(note(38, 12 + k * 0.5, 0.25, 0.5 + k * 0.03));
  for (let k = 0; k < 8; k++) roll.push(note(38, 14 + k * 0.25, 0.2, 0.7 + k * 0.035));
  const drumsBuild = pattern('demo_build', 'Build-up beat', 'drumsClassic', [...repeat(beatA, 1, 3), note(36, 12, 0.25, 0.9), ...roll]);

  const riser = pattern('demo_riser', 'Riser', 'fxRiser', [note(60, 0, 16, 0.7)]);
  const impact = pattern('demo_impact', 'Impact', 'fxImpact', [note(48, 0, 4, 0.9)], { bars: 1 });
  const reverse = pattern('demo_reverse', 'Reverse cymbal', 'fxReverseCymbal', [note(60, 0, 4, 0.7)], { bars: 1 });
  const down = pattern('demo_down', 'Down sweep', 'fxDownlifter', [note(60, 0, 8, 0.6)], { bars: 2 });

  // --- rows ---
  const track = (id: string, name: string, kind: TrackKind, fx: Partial<Track['effects']>, extra: Partial<Track> = {}): Track => ({
    id,
    name,
    kind,
    muted: false,
    effects: { ...defaultEffects(), space: 0, ...fx },
    ...extra,
  });
  const tLead = track('demo_t_lead', 'Lead', 'melody', { space: 0.3, echo: 0.2, tone: 0.85 }, { plugins: [slot('demo_s_layers', 'melo.layers', { low: 0.45, high: 0.3, dirt: 0.15 })], volume: -5 });
  const tKeys = track('demo_t_keys', 'Keys', 'row3', { echo: 0.15, tone: 0.7 }, { volume: -8 });
  const tPad = track('demo_t_pad', 'Pad', 'row4', { space: 0.4, tone: 0.6 }, { volume: -10 });
  const tBass = track('demo_t_bass', 'Bass', 'bass', { tone: 0.6 }, { volume: -4 });
  const tDrums = track('demo_t_drums', 'Drums', 'drums', {}, { volume: -4 });
  const tFx = track('demo_t_fx', 'Transitions', 'row3', {}, { volume: -8 });

  // --- clips ---
  let c = 0;
  const clips: Clip[] = [];
  const place = (t: Track, p: Pattern, startBar: number, bars = p.bars, transpose = 0) =>
    clips.push({ id: `demo_c${c++}`, trackId: t.id, patternId: p.id, start: startBar, length: bars, transpose, slide: { mode: 'off', length: 0.3 } });

  for (let b = 0; b < 40; b += 4) place(tPad, pad, b); // pad all the way
  for (let b = 0; b < 40; b += 4) if (b !== 20) place(tKeys, arp, b); // piano rests in the 2nd half of chorus 1
  for (const b of [4, 8, 24]) place(tLead, verse, b);
  for (const b of [16, 20, 28, 32]) place(tLead, hook, b);
  for (const b of [4, 8, 12]) place(tBass, bassVerse, b);
  for (const b of [16, 20, 28, 32]) place(tBass, bassChorus, b);
  for (const b of [4, 8]) place(tDrums, drumsVerse, b);
  place(tDrums, drumsBuild, 12);
  for (const b of [16, 20, 28, 32]) place(tDrums, drumsChorus, b);
  place(tFx, reverse, 3);
  place(tFx, riser, 12);
  place(tFx, impact, 16);
  place(tFx, reverse, 27);
  place(tFx, impact, 28);
  place(tFx, down, 36);

  // --- time effects (beats) ---
  const r = (id: string, type: EffectRegion['type'], startBar: number, bars: number, amount = 1, plugin?: PluginSlot): EffectRegion => ({ id, type, start: startBar * BAR, length: bars * BAR, amount, plugin });
  tKeys.regions = [r('demo_r1', 'filterOpen', 0, 4, 0.9), r('demo_r2', 'echoThrow', 27.5, 0.5, 0.8), r('demo_r3', 'fadeOut', 36, 4)];
  tPad.regions = [r('demo_r4', 'fadeIn', 0, 2, 0.8), r('demo_r5', 'filterClose', 12, 4, 0.6), r('demo_r6', 'fadeOut', 36, 4)];
  tBass.regions = [r('demo_r7', 'filterOpen', 12, 4, 0.7)];
  tDrums.regions = [r('demo_r8', 'tapeStop', 23.5, 0.5, 1), r('demo_r9', 'stutter', 35.5, 0.5, 0.8)];
  tLead.regions = [r('demo_r10', 'echoThrow', 23.5, 0.5, 0.9), r('demo_r11', 'effect', 32, 4, 0.6, slot('demo_s_box', 'melo.phaser'))];

  return {
    version: PROJECT_VERSION,
    tempo: 112,
    loop: false,
    patterns: [pad, arp, bassVerse, bassChorus, verse, hook, drumsVerse, drumsChorus, drumsBuild, riser, impact, reverse, down],
    tracks: [tLead, tKeys, tPad, tBass, tDrums, tFx],
    clips,
    draft: { ...structuredClone(hook), id: 'demo_draft', name: '' },
    draftSourceId: null,
    songBars: 40,
    songLoop: null,
  };
}
