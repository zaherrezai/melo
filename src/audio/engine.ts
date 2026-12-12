import * as Tone from 'tone';
import presets from './presets.json';
import { EffectChain } from './effects';
import { createInstrument, isDrumSound, loadSounds, soundReady, type Instrument } from './instruments';
import { PluginChain } from './plugins/chain';
import { RowRegions } from './regions';
import type { DrumFx } from './drums';
import type { PluginSlot } from './plugins/types';
import type { Clip, Effects, EffectRegion, Note, Pattern, Project, Track } from '../models';

import { BEATS_PER_BAR } from '../models';

/**
 * The only module that talks to Tone.js for playback. UI code calls these functions
 * and never touches Tone directly.
 */

export type PlayMode = 'pattern' | 'song';

interface Group {
  inst: Instrument;
  chain: EffectChain;
}

interface ScheduledNote {
  beat: number;
  groupKey: string;
  play: (inst: Instrument, time: number) => void;
}

interface BuiltSchedule {
  groups: Map<string, { presetId: string; params?: Record<string, number>; effects: Effects; bus: string; drumFx?: DrumFx }>;
  buses: Map<string, BusInfo>; // one insert chain per row (or the Studio), plus one per clip pattern with its own extra effects
  notes: ScheduledNote[];
  lengthBeats: number;
  regions: { bus: string; region: EffectRegion }[]; // effect regions (time effects and effect boxes) by row bus
}

/** An insert chain; `to` is the bus it feeds (null = master). */
interface BusInfo {
  slots: PluginSlot[];
  to: string | null;
  gainDb?: number; // row volume
  regions?: EffectRegion[]; // the row's effect regions: one small stage each, after the row's effects
}

const SLIDE = presets.slide;
const STUDIO_BUS = 'studio';

/*
 * Signal flow (where plugins sit):
 *   instrument -> core effects (Space/Echo/Grit/Tone of the clip or row)
 *              -> clip insert slots (pattern.plugins, chosen in Studio and saved with the clip)
 *              -> row insert slots (track.plugins)
 *              -> master slots (project.masterPlugins) -> speakers / WAV file
 */

// ---------- schedule building (pure: project -> list of note events) ----------

function clipNotes(pattern: Pattern, clip: Pick<Clip, 'length'>) {
  const limit = clip.length * BEATS_PER_BAR;
  return pattern.notes.filter((n) => n.start < limit).slice().sort((a, b) => a.start - b.start || a.pitch - b.pitch);
}

/** Notes played instead of the Studio clip while listening to the Sound Palette (a short loop or a test phrase). */
export interface Audition {
  notes: Pick<Note, 'pitch' | 'start' | 'duration' | 'velocity'>[];
  lengthBeats: number;
}

/**
 * Swing: every second 16th note (the "and-a" between beats) is played a little late.
 * 0 = straight; 0.6 = very bouncy (about half a 16th late).
 */
export function swingBeat(start: number, swing = 0): number {
  if (!swing) return start;
  const inEighth = start % 0.5;
  return Math.abs(inEighth - 0.25) < 0.02 ? start + Math.min(0.6, swing) * 0.2 : start;
}

const patternBus = (trackId: string, patternId: string) => `${trackId}>${patternId}`;
const clipBus = (trackId: string, clipId: string) => `${trackId}>c:${clipId}`;

function buildSchedule(project: Project, mode: PlayMode, audition: Audition | null = null, withNotes = true): BuiltSchedule {
  const secPerBeat = 60 / project.tempo;
  const groups: BuiltSchedule['groups'] = new Map();
  const buses: BuiltSchedule['buses'] = new Map();
  const notes: ScheduledNote[] = [];

  if (mode === 'pattern') {
    const p = project.draft;
    const key = 'studio';
    groups.set(key, { presetId: p.presetId, params: p.soundParams, effects: p.effects, bus: STUDIO_BUS, drumFx: p.drumFx });
    buses.set(STUDIO_BUS, { slots: p.plugins ?? [], to: null });
    for (const n of audition?.notes ?? p.notes) {
      const dur = n.duration * secPerBeat;
      const beat = audition ? n.start : swingBeat(n.start, p.swing);
      notes.push({ beat, groupKey: key, play: (inst, t) => inst.trigger(n.pitch, dur, t, n.velocity) });
    }
    return { groups, buses, notes, lengthBeats: audition?.lengthBeats ?? p.bars * BEATS_PER_BAR, regions: [] };
  }

  const patterns = new Map(project.patterns.map((p) => [p.id, p]));
  let endBar = 0;
  const anySolo = project.tracks.some((tr) => tr.solo);
  const regions: BuiltSchedule['regions'] = [];
  for (const track of project.tracks) {
    const rs = (track.regions ?? []).filter((r) => r.type !== 'effect' || r.plugin);
    buses.set(track.id, { slots: track.plugins ?? [], to: null, gainDb: track.volume ?? 0, regions: rs });
    for (const region of rs) {
      regions.push({ bus: track.id, region });
      endBar = Math.max(endBar, Math.ceil((region.start + region.length) / BEATS_PER_BAR));
    }
    const trackClips = project.clips.filter((c) => c.trackId === track.id).sort((a, b) => a.start - b.start);
    const leaders = new Map<string, string>(); // same sound and effects -> the first clip that has them
    for (const clip of trackClips) {
      endBar = Math.max(endBar, clip.start + clip.length);
      if (!trackPlays(track, anySolo)) continue;
      const pattern = patterns.get(clip.patternId);
      if (!pattern) continue;
      const effects = clip.effects ?? track.effects;
      // Clips with their own effects get their own chain; others share the row chain.
      // A clip whose sound has its own Advanced settings gets its own instrument too.
      // Extra effects saved with the clip in Studio get their own chain in front of the row's.
      const own = pattern.plugins?.length ? patternBus(track.id, pattern.id) : null;
      if (own && !buses.has(own)) buses.set(own, { slots: pattern.plugins!, to: track.id });
      // Extra effects dropped on this one clip: their own chain, in front of the pattern's and the row's.
      const clipOwn = clip.plugins?.length ? clipBus(track.id, clip.id) : null;
      if (clipOwn) buses.set(clipOwn, { slots: clip.plugins!, to: own ?? track.id });
      // Clips with the same sound and the same own effects share one instrument: copies of a clip must not each
      // make their own instrument and effect chain (dozens of copies made playback too heavy and the page crashed).
      let owner = 'row';
      if (clipOwn) owner = clip.id;
      else if (clip.effects) {
        const sig = JSON.stringify([pattern.presetId, pattern.soundParams ?? null, own ? pattern.id : '', clip.effects]);
        if (!leaders.has(sig)) leaders.set(sig, clip.id);
        owner = leaders.get(sig)!;
      }
      const key = `${track.id}|${pattern.presetId}|${pattern.soundParams || own || pattern.drumFx ? pattern.id : ''}|${owner}`;
      if (!groups.has(key)) groups.set(key, { presetId: pattern.presetId, params: pattern.soundParams, effects, bus: clipOwn ?? own ?? track.id, drumFx: pattern.drumFx });
      if (withNotes) scheduleClip(clip, pattern, track, trackClips, patterns, key, secPerBeat, notes);
    }
  }
  return { groups, buses, notes, lengthBeats: Math.max(1, endBar) * BEATS_PER_BAR, regions };
}

function scheduleClip(
  clip: Clip,
  pattern: Pattern,
  _track: Track,
  trackClips: Clip[],
  patterns: Map<string, Pattern>,
  key: string,
  secPerBeat: number,
  out: ScheduledNote[],
) {
  const list = clipNotes(pattern, clip);
  if (!list.length) return;
  const base = clip.start * BEATS_PER_BAR;
  const glideSec = SLIDE.minSeconds + (SLIDE.maxSeconds - SLIDE.minSeconds) * clip.slide.length;
  const first = list[0];
  const lastStart = Math.max(...list.map((n) => n.start));
  const last = list.filter((n) => n.start === lastStart).sort((a, b) => b.pitch - a.pitch)[0];

  // Drum hits are drums, not pitches: never moved higher/lower and never slid.
  const drums = isDrumSound(pattern.presetId);
  const level = Tone.dbToGain(clip.volume ?? 0); // clip volume = how hard its notes are played
  for (const n of list) {
    const pitch = drums ? n.pitch : n.pitch + clip.transpose;
    const dur = n.duration * secPerBeat;
    const vel = n.velocity * level;
    let play: ScheduledNote['play'] = (inst, t) => inst.trigger(pitch, dur, t, vel);
    if (drums) {
      out.push({ beat: base + swingBeat(n.start, pattern.swing), groupKey: key, play });
      continue;
    }

    if (clip.slide.mode === 'in' && n === first) {
      const g = Math.min(glideSec, dur * 0.9);
      play = (inst, t) => inst.glide(pitch + SLIDE.slideInFromSemitones, pitch, t, dur, 0.001, g, vel);
    } else if (clip.slide.mode === 'out' && n === last) {
      const target = nextClipFirstPitch(clip, trackClips, patterns) ?? pitch + SLIDE.slideOutFallbackSemitones;
      const g = Math.min(glideSec, dur * 0.9);
      play = (inst, t) => inst.glide(pitch, target, t, dur, Math.max(0.001, dur - g), g, vel);
    }
    out.push({ beat: base + swingBeat(n.start, pattern.swing), groupKey: key, play });
  }
}

function nextClipFirstPitch(clip: Clip, trackClips: Clip[], patterns: Map<string, Pattern>): number | null {
  const next = trackClips.find((c) => c.start === clip.start + clip.length);
  if (!next) return null;
  const p = patterns.get(next.patternId);
  if (!p) return null;
  const notes = clipNotes(p, next);
  return notes.length ? notes[0].pitch + next.transpose : null;
}

/** The marked part of the song to repeat, if it is valid. */
export function songLoopOf(project: Project, lengthBeats: number): { start: number; end: number } | null {
  const l = project.songLoop;
  if (!l || l.end - l.start < 1 || l.start >= lengthBeats) return null;
  return { start: Math.max(0, l.start), end: Math.min(l.end, lengthBeats) };
}

/** Mute and solo: a muted row never plays; when some rows are solo, only those play. */
export function trackPlays(track: Track, anySolo: boolean): boolean {
  return !track.muted && (!anySolo || !!track.solo);
}

/** Every sound the project uses (Studio draft and all clips). */
function usedSounds(project: Project): string[] {
  return [...new Set([project.draft.presetId, ...project.patterns.map((p) => p.presetId)])];
}

// ---------- live engine ----------

type PositionListener = (beat: number, playing: boolean) => void;

class Engine {
  private master: Tone.Gain | null = null;
  private masterChain: PluginChain | null = null;
  private buses = new Map<string, PluginChain>();
  private busGains = new Map<string, Tone.Gain>(); // row volume, after the row's effects
  private rowRegions = new Map<string, RowRegions>(); // effect regions of a row, between its effects and its volume
  /** performance.now() at which beat 0 of the last start is heard (for lining up a recording with playback). */
  beatZeroAt = 0;
  private cue = 0; // where Play starts in the song when stopped (beats), set by clicking the ruler
  private groups = new Map<string, Group & { presetId: string }>();
  private previewChain: EffectChain | null = null;
  private previewInsts = new Map<string, Instrument>();
  private getProject: () => Project = () => {
    throw new Error('engine.bind() was not called');
  };
  private mode: PlayMode = 'pattern';
  private lengthBeats = BEATS_PER_BAR;
  private listeners = new Set<PositionListener>();
  private raf = 0;
  private started = false;

  /** Connects the engine to the app state. */
  bind(getProject: () => Project): void {
    this.getProject = getProject;
  }

  /** Must be called from a user gesture before any sound. Safe to call many times. */
  async unlock(): Promise<void> {
    if (this.started) return;
    this.started = true;
    await Tone.start();
    Tone.getContext().lookAhead = 0.05;
    // A limiter at the very end keeps loud songs from clipping (distorting) at the speakers.
    const out = new Tone.Gain(0.9).connect(new Tone.Limiter(-1).toDestination());
    this.masterChain = new PluginChain(this.getProject().masterPlugins ?? []);
    this.masterChain.output.connect(out);
    this.master = this.masterChain.input;
    void this.preload();
  }

  /** Starts loading sounds early (does not need a user gesture). */
  preload(): Promise<void> {
    return loadSounds(usedSounds(this.getProject()));
  }

  get isPlaying(): boolean {
    return Tone.getTransport().state === 'started';
  }

  get playMode(): PlayMode {
    return this.mode;
  }

  onPosition(fn: PositionListener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private audition: Audition | null = null;
  private forceLoop = false;

  /** True while a Sound Palette loop (not the normal Play) is playing. */
  get isListening(): boolean {
    return this.isPlaying && this.mode === 'pattern' && this.audition !== null;
  }

  /**
   * Loops the Studio sound on other notes: a marked part of the clip or a test phrase.
   * Calling it again while it plays switches the notes at once.
   */
  async listen(audition: Audition): Promise<void> {
    this.audition = audition;
    if (this.isPlaying && this.mode === 'pattern') {
      this.reschedule();
      return;
    }
    await this.start('pattern', true);
  }

  /** Normal playback of the Studio clip or the song. */
  async play(mode: PlayMode): Promise<void> {
    this.audition = null;
    if (this.isPlaying && this.mode === mode) {
      this.reschedule();
      return;
    }
    await this.start(mode, false);
  }

  private async start(mode: PlayMode, forceLoop: boolean): Promise<void> {
    this.forceLoop = forceLoop;
    await this.unlock();
    await loadSounds(usedSounds(this.getProject()));
    if (this.isPlaying && this.mode === mode) return;
    if (this.mode !== mode) Tone.getTransport().stop();
    this.mode = mode;
    const fromStop = Tone.getTransport().state === 'stopped';
    this.reschedule();
    const tr = Tone.getTransport();
    if (fromStop && mode === 'song' && this.cue > 0) tr.start('+0.05', `${Math.round(this.cue * tr.PPQ)}i`);
    else tr.start('+0.05');
    const raw = Tone.getContext().rawContext as AudioContext;
    const ahead = Tone.now() + 0.05 - raw.currentTime + (raw.outputLatency || raw.baseLatency || 0);
    this.beatZeroAt = performance.now() + ahead * 1000;
    this.tick();
    // The transport only reports "started" once its start time (+50 ms) has passed: tick again then.
    setTimeout(this.tick, 80);
  }

  pause(): void {
    Tone.getTransport().pause();
    this.groups.forEach((g) => g.inst.releaseAll());
    this.emit();
  }

  stop(): void {
    Tone.getTransport().stop();
    this.groups.forEach((g) => g.inst.releaseAll());
    this.emit();
  }

  backToStart(): void {
    this.cue = 0;
    const tr = Tone.getTransport();
    if (this.isPlaying) {
      this.groups.forEach((g) => g.inst.releaseAll());
      tr.ticks = 0;
    } else {
      tr.stop();
    }
    this.emit();
  }

  /** Re-reads the project (notes, clips, speed, loop) while playing. */
  refresh(): void {
    if (!this.started) return;
    const tr = Tone.getTransport();
    tr.bpm.value = this.getProject().tempo;
    if (this.isPlaying || tr.state === 'paused') this.reschedule();
    this.syncGroupEffects();
  }

  /** Updates effect sliders live without rebuilding the schedule. */
  syncGroupEffects(): void {
    const built = buildSchedule(this.getProject(), this.mode, null, false); // sounds and effects only
    for (const [key, info] of built.groups) {
      const g = this.groups.get(key);
      g?.chain.apply(info.effects);
      g?.inst.setParams(info.params);
      g?.inst.setPalette(info.effects.palette);
      g?.inst.setDrumFx?.(info.drumFx);
    }
    this.previewChain?.apply(this.getProject().draft.effects);
    // Only the Studio's own sound takes the Studio's settings: another sound would be bent out of shape by them.
    const draft = this.getProject().draft;
    this.previewInsts.forEach((inst, id) => {
      inst.setParams(id === draft.presetId ? draft.soundParams : undefined);
      inst.setPalette(id === draft.presetId ? draft.effects.palette : undefined);
      inst.setDrumFx?.(id === draft.presetId ? draft.drumFx : undefined);
    });
    this.syncPlugins();
  }

  private reschedule(): void {
    const project = this.getProject();
    const tr = Tone.getTransport();
    tr.cancel(0);
    tr.bpm.value = project.tempo;
    const built = buildSchedule(project, this.mode, this.mode === 'pattern' ? this.audition : null);
    this.lengthBeats = built.lengthBeats;

    // Reuse groups whose key and sound are unchanged; dispose the rest after their tails ring out.
    for (const [key, g] of this.groups) {
      const want = built.groups.get(key);
      if (!want || want.presetId !== g.presetId || (g.inst.fallback && soundReady(g.presetId))) {
        this.groups.delete(key);
        g.inst.releaseAll();
        setTimeout(() => {
          g.inst.dispose();
          g.chain.dispose();
        }, 3000);
      }
    }
    for (const [key, info] of built.groups) {
      const existing = this.groups.get(key);
      if (existing) {
        existing.chain.apply(info.effects);
        existing.inst.setParams(info.params);
        existing.inst.setPalette(info.effects.palette);
        existing.inst.setDrumFx?.(info.drumFx);
      } else {
        const chain = new EffectChain(info.effects, this.bus(info.bus, built.buses).input);
        this.groups.set(key, { presetId: info.presetId, chain, inst: createInstrument(info.presetId, chain.input, info.params, info.effects.palette, info.drumFx) });
      }
    }

    const ppq = tr.PPQ;
    for (const ev of built.notes) {
      tr.schedule((time) => {
        const g = this.groups.get(ev.groupKey);
        if (g) ev.play(g.inst, time);
      }, `${Math.round(ev.beat * ppq)}i`);
    }
    this.scheduleRegions(built, project, (cb, beat) => tr.schedule(cb, `${Math.round(beat * ppq)}i`), (key) => this.regionFor(key, built.buses));

    const endTicks = `${Math.round(this.lengthBeats * ppq)}i`;
    const part = this.mode === 'song' ? songLoopOf(project, this.lengthBeats) : null;
    tr.setLoopPoints(part ? `${Math.round(part.start * ppq)}i` : 0, part ? `${Math.round(part.end * ppq)}i` : endTicks);
    const loop = project.loop || (this.forceLoop && this.audition !== null);
    tr.loop = loop;
    if (tr.ticks >= Math.round(this.lengthBeats * ppq)) tr.ticks = 0; // a shorter loop than where we are
    if (part && loop && (tr.ticks < part.start * ppq || tr.ticks >= part.end * ppq)) tr.ticks = Math.round(part.start * ppq);
    if (!loop) {
      tr.schedule((time) => {
        Tone.getDraw().schedule(() => this.stop(), time);
      }, endTicks);
    }
  }

  /** Effect regions: neutral at every pass over the start (and each loop), then each region at its start. */
  private scheduleRegions(built: BuiltSchedule, project: Project, at: (cb: (time: number) => void, beat: number) => void, fxFor: (bus: string) => RowRegions | undefined): void {
    const spb = 60 / project.tempo;
    const used = new Set(built.regions.map((r) => r.bus));
    const loopStart = this.mode === 'song' ? (songLoopOf(project, built.lengthBeats)?.start ?? 0) : 0;
    for (const bus of used) {
      const fx = fxFor(bus);
      if (!fx) continue;
      at((time) => fx.reset(time), 0);
      if (loopStart > 0) at((time) => fx.reset(time), loopStart);
    }
    for (const { bus, region } of built.regions) {
      const fx = fxFor(bus);
      if (fx) at((time) => fx.apply(region, time, spb), region.start);
    }
  }

  /** The effect regions of a row (between its effects and its volume), made on first use and kept in step. */
  private regionFor(key: string, all: Map<string, BusInfo>): RowRegions | undefined {
    const list = all.get(key)?.regions ?? [];
    let rr = this.rowRegions.get(key);
    if (rr) {
      rr.sync(list);
      return rr;
    }
    const chain = this.bus(key, all);
    const gain = this.busGains.get(key);
    if (!gain) return undefined;
    rr = new RowRegions(list);
    this.rowRegions.set(key, rr);
    // Rewire: chain -> regions -> row volume.
    chain.output.disconnect();
    chain.output.connect(rr.input);
    rr.output.connect(gain);
    return rr;
  }

  /** Moves the song position (ruler click or playhead drag). When stopped, Play starts there. */
  seek(beat: number): void {
    const b = Math.max(0, beat);
    const tr = Tone.getTransport();
    if (tr.state === 'stopped') {
      this.mode = 'song';
      this.cue = b;
    } else if (this.mode !== 'song') this.cue = b;
    else {
      this.groups.forEach((g) => g.inst.releaseAll());
      tr.ticks = Math.round(b * tr.PPQ);
      this.rowRegions.forEach((rr) => rr.reset(Tone.now()));
    }
    this.emit();
  }

  /** The insert chain of a row (created on first use). */
  private bus(key: string, all: Map<string, BusInfo>): PluginChain {
    let chain = this.buses.get(key);
    if (!chain) {
      const info = all.get(key) ?? { slots: [], to: null };
      chain = new PluginChain(info.slots);
      const gain = new Tone.Gain(Tone.dbToGain(info.gainDb ?? 0));
      chain.output.connect(gain);
      gain.connect(info.to ? this.bus(info.to, all).input : this.master!);
      this.buses.set(key, chain);
      this.busGains.set(key, gain);
    }
    return chain;
  }

  /** Pushes plugin slot changes (added, removed, values) into the running chains. */
  private syncPlugins(): void {
    if (!this.started) return;
    const project = this.getProject();
    this.masterChain?.update(project.masterPlugins ?? []);
    this.buses.get(STUDIO_BUS)?.update(project.draft.plugins ?? []);
    for (const track of project.tracks) {
      this.buses.get(track.id)?.update(track.plugins ?? []);
      this.busGains.get(track.id)?.gain.rampTo(Tone.dbToGain(track.volume ?? 0), 0.05);
    }
    for (const track of project.tracks)
      for (const pattern of project.patterns) this.buses.get(patternBus(track.id, pattern.id))?.update(pattern.plugins ?? []);
    for (const clip of project.clips) this.buses.get(clipBus(clip.trackId, clip.id))?.update(clip.plugins ?? []);
    for (const track of project.tracks) this.rowRegions.get(track.id)?.sync((track.regions ?? []).filter((r) => r.type !== 'effect' || r.plugin));
  }

  get positionBeats(): number {
    const tr = Tone.getTransport();
    if (tr.state === 'stopped' && this.mode === 'song') return this.cue;
    return tr.ticks / tr.PPQ;
  }

  get songLengthBeats(): number {
    return this.lengthBeats;
  }

  private emit(): void {
    const beat = this.positionBeats;
    const playing = this.isPlaying;
    this.listeners.forEach((fn) => fn(beat, playing));
  }

  private tick = (): void => {
    cancelAnimationFrame(this.raf);
    this.emit();
    if (this.isPlaying) this.raf = requestAnimationFrame(this.tick);
  };

  // ----- keyboard and preset preview (Studio) -----

  private previewInstrument(presetId: string): Instrument {
    if (!this.previewChain) this.previewChain = new EffectChain(this.getProject().draft.effects, this.bus(STUDIO_BUS, new Map([[STUDIO_BUS, { slots: this.getProject().draft.plugins ?? [], to: null }]])).input);
    let inst = this.previewInsts.get(presetId);
    // A synth stand-in was used while samples loaded: swap in the real sound.
    if (inst?.fallback && soundReady(presetId)) {
      inst.dispose();
      inst = undefined;
    }
    const draft = this.getProject().draft;
    const own = presetId === draft.presetId;
    if (!inst) {
      inst = createInstrument(presetId, this.previewChain.input, own ? draft.soundParams : undefined, own ? draft.effects.palette : undefined, own ? draft.drumFx : undefined);
      this.previewInsts.set(presetId, inst);
      // Every sound tried stays alive and keeps using the processor; too many make all sound crackly.
      // Keep the Studio's sound and the newest one, free the others once their notes have rung out.
      for (const [id, old] of this.previewInsts) {
        if (this.previewInsts.size <= 2) break;
        if (id === presetId || id === draft.presetId) continue;
        this.previewInsts.delete(id);
        old.releaseAll();
        setTimeout(() => old.dispose(), 2500);
      }
    }
    return inst;
  }

  async noteOn(presetId: string, midi: number): Promise<void> {
    await this.unlock();
    if (!this.master) return; // audio could not start (no user gesture yet)
    void loadSounds([presetId]);
    this.previewInstrument(presetId).attack(midi, Tone.now(), 0.8);
  }

  noteOff(presetId: string, midi: number): void {
    if (!this.started || !this.master) return;
    this.previewInstrument(presetId).release(midi, Tone.now());
  }

  async playNote(presetId: string, midi: number, beats = 0.5): Promise<void> {
    await this.unlock();
    if (!this.master) return;
    const sec = (beats * 60) / this.getProject().tempo;
    this.previewInstrument(presetId).trigger(midi, sec, Tone.now(), 0.8);
  }

  async previewPreset(presetId: string): Promise<void> {
    await this.unlock();
    await loadSounds([presetId]);
    const inst = this.previewInstrument(presetId);
    const now = Tone.now();
    presets.previewNotes.forEach((m, i) => inst.trigger(m, 0.35, now + i * 0.12, 0.7));
  }

  /** Called when piano samples finish loading so new instances use them. */
  resetPreview(): void {
    this.previewInsts.forEach((i) => i.dispose());
    this.previewInsts.clear();
  }
}

export const engine = new Engine();

// ---------- offline rendering (WAV) ----------

export async function renderSong(project: Project, tailSeconds = 3): Promise<AudioBuffer> {
  await loadSounds(usedSounds(project));
  const built = buildSchedule(project, 'song');
  const duration = (built.lengthBeats * 60) / project.tempo + tailSeconds;
  const buffer = await Tone.Offline(async ({ transport, destination }) => {
    transport.bpm.value = project.tempo;
    const groups = new Map<string, Group>();
    const ready: Promise<void>[] = [];
    const master = new PluginChain(project.masterPlugins ?? []);
    master.output.connect(new Tone.Gain(0.9).connect(new Tone.Limiter(-1).connect(destination)));
    ready.push(master.ready());
    const buses = new Map<string, PluginChain>();
    for (const [key, info] of built.buses) {
      const bus = new PluginChain(info.slots);
      buses.set(key, bus);
      ready.push(bus.ready());
    }
    const busGainsOffline = new Map<string, Tone.Gain>();
    for (const [key, info] of built.buses) {
      const gain = new Tone.Gain(Tone.dbToGain(info.gainDb ?? 0));
      busGainsOffline.set(key, gain);
      buses.get(key)!.output.connect(gain);
      gain.connect((info.to && buses.get(info.to)?.input) || master.input);
    }
    for (const [key, info] of built.groups) {
      const chain = new EffectChain(info.effects, buses.get(info.bus)?.input ?? master.input);
      ready.push(chain.ready());
      groups.set(key, { chain, inst: createInstrument(info.presetId, chain.input, info.params, info.effects.palette, info.drumFx) });
    }
    // Effect regions: their chain sits between the row's effects and its volume.
    const regionFx = new Map<string, RowRegions>();
    for (const [key, info] of built.buses) {
      if (!info.regions?.length) continue;
      const rr = new RowRegions(info.regions);
      ready.push(rr.ready());
      const bus = buses.get(key)!;
      bus.output.disconnect(busGainsOffline.get(key)!);
      bus.output.connect(rr.input);
      rr.output.connect(busGainsOffline.get(key)!);
      regionFx.set(key, rr);
    }
    await Promise.all(ready);
    for (const ev of built.notes) {
      transport.schedule((time) => {
        const g = groups.get(ev.groupKey);
        if (g) ev.play(g.inst, time);
      }, `${Math.round(ev.beat * transport.PPQ)}i`);
    }
    const spb = 60 / project.tempo;
    for (const fx of regionFx.values()) transport.schedule((time) => fx.reset(time), 0);
    for (const { bus, region } of built.regions) {
      const fx = regionFx.get(bus);
      if (fx) transport.schedule((time) => fx.apply(region, time, spb), `${Math.round(region.start * transport.PPQ)}i`);
    }
    transport.start(0);
  }, duration, 2);
  const audio = buffer.get();
  if (!audio) throw new Error('Rendering produced no audio');
  return audio;
}
