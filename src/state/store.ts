import type { Clip, Pattern, Project, Track, TrackKind } from '../models';
import { PROJECT_VERSION, defaultEffects, uid } from '../models';

/** App state: the saved project plus UI-only state. Components subscribe and re-render. */

export type Tab = 'studio' | 'arrange' | 'settings';
export type Selection = { type: 'clip'; id: string } | { type: 'track'; id: string } | { type: 'region'; id: string } | null;

export interface UiState {
  tab: Tab;
  selection: Selection;
  tool: 'draw' | 'erase';
  writeKeys: boolean; // notes played on the keys are written onto the grid
  micId: string | null;
}

export interface State {
  project: Project;
  ui: UiState;
}

const STORAGE_KEY = 'melo.project.v1';
const UI_KEY = 'melo.ui.v1';

export function newPattern(name = ''): Pattern {
  return { id: uid('p'), name, notes: [], bars: 2, presetId: 'piano', effects: defaultEffects() };
}

export function newTrack(kind: TrackKind, name: string): Track {
  return { id: uid('t'), name, kind, muted: false, effects: defaultEffects() };
}

export function newProject(): Project {
  return {
    version: PROJECT_VERSION,
    tempo: 100,
    loop: true,
    patterns: [],
    tracks: [newTrack('melody', ''), newTrack('bass', '')],
    clips: [],
    draft: newPattern(),
    draftSourceId: null,
  };
}

/** Basic shape check for loaded files. */
export function isProject(x: unknown): x is Project {
  const p = x as Project;
  return !!p && typeof p === 'object' && typeof p.tempo === 'number' && Array.isArray(p.patterns) && Array.isArray(p.tracks) && Array.isArray(p.clips) && !!p.draft;
}

function load(): Project {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (isProject(parsed)) return parsed;
    }
  } catch {
    /* ignore broken storage */
  }
  return newProject();
}

function loadUi(): UiState {
  const ui: UiState = { tab: 'studio', selection: null, tool: 'draw', writeKeys: true, micId: null };
  try {
    const saved = JSON.parse(localStorage.getItem(UI_KEY) ?? '{}');
    if (saved.tab === 'studio' || saved.tab === 'arrange' || saved.tab === 'settings') ui.tab = saved.tab;
    if (typeof saved.micId === 'string') ui.micId = saved.micId;
  } catch {
    /* ignore */
  }
  return ui;
}

type Listener = (state: State, change: ChangeKind) => void;
/** "sound" changes only effect values, so audio can update live without rebuilding. */
export type ChangeKind = 'project' | 'sound' | 'ui';

class Store {
  state: State = { project: load(), ui: loadUi() };
  private listeners = new Set<Listener>();
  private saveTimer: ReturnType<typeof setTimeout> | null = null;

  get project(): Project {
    return this.state.project;
  }

  get ui(): UiState {
    return this.state.ui;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  // ---- undo / redo: snapshots of the whole project (JSON), taken after each change ----
  private committed = JSON.stringify(this.state.project);
  private undoStack: string[] = [];
  private redoStack: string[] = [];
  private soundTimer: ReturnType<typeof setTimeout> | null = null;
  private static readonly HISTORY = 80;

  /** Records the change since the last snapshot (if any) as one undo step. */
  private commit(): void {
    const now = JSON.stringify(this.state.project);
    if (now === this.committed) return;
    this.undoStack.push(this.committed);
    if (this.undoStack.length > Store.HISTORY) this.undoStack.shift();
    this.redoStack = [];
    this.committed = now;
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0 || JSON.stringify(this.state.project) !== this.committed;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  undo(): void {
    this.commit(); // a slider moved a moment ago counts as its own step
    const prev = this.undoStack.pop();
    if (prev === undefined) return;
    this.redoStack.push(this.committed);
    this.restore(prev);
  }

  redo(): void {
    const next = this.redoStack.pop();
    if (next === undefined) return;
    this.undoStack.push(this.committed);
    this.restore(next);
  }

  private restore(json: string): void {
    this.committed = json;
    this.state.project = JSON.parse(json);
    this.state.ui.selection = null;
    this.emit('project');
    this.scheduleSave();
  }

  /** Mutate the project in place, then notify and save. */
  update(fn: (p: Project) => void, kind: ChangeKind = 'project'): void {
    fn(this.state.project);
    if (kind === 'project') this.commit();
    else {
      // Slider drags send many "sound" changes: one undo step once they stop.
      if (this.soundTimer) clearTimeout(this.soundTimer);
      this.soundTimer = setTimeout(() => this.commit(), 400);
    }
    this.emit(kind);
    this.scheduleSave();
  }

  setUi(patch: Partial<UiState>): void {
    Object.assign(this.state.ui, patch);
    localStorage.setItem(UI_KEY, JSON.stringify({ tab: this.state.ui.tab, micId: this.state.ui.micId }));
    this.emit('ui');
  }

  replaceProject(p: Project): void {
    this.state.project = p;
    this.undoStack = [];
    this.redoStack = [];
    this.committed = JSON.stringify(p);
    this.state.ui.selection = null;
    this.emit('project');
    this.scheduleSave();
  }

  private emit(kind: ChangeKind): void {
    this.listeners.forEach((fn) => fn(this.state, kind));
  }

  private scheduleSave(): void {
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(this.state.project));
      } catch (e) {
        console.warn('Could not save project', e);
      }
    }, 300);
  }
}

export const store = new Store();

/**
 * Gives a clip that is being placed the sound it was made with in Studio.
 * The first clip on an empty row sets the row's effects; on a row that already
 * sounds different, the clip keeps its own copy of the Studio effects.
 */
export function placeWithStudioEffects(project: Project, clip: Clip, pattern: Pattern): void {
  const track = project.tracks.find((tr) => tr.id === clip.trackId);
  if (!track) return;
  const empty = !project.clips.some((c) => c.trackId === track.id);
  if (empty) track.effects = structuredClone(pattern.effects);
  else if (JSON.stringify(track.effects) !== JSON.stringify(pattern.effects)) clip.effects = structuredClone(pattern.effects);
  project.clips.push(clip);
}
