import { registerSampleSet, registerSound, unregisterPackSounds, SOUND_CATEGORIES, type SoundDef } from './instruments';
import { registerSoundPreset, unregisterPackPresets, type SoundPreset } from './soundPresets';

/**
 * Sound packs: one JSON file holding sounds (with their recordings as base64 mp3), and styles.
 * Installed packs are kept in IndexedDB, so they work offline and survive reloads.
 *
 *   {
 *     "format": "melo-pack", "version": 1,
 *     "id": "guitars", "name": { "en": "Guitars", "fa": "گیتارها" },
 *     "description": { "en": "...", "fa": "..." },
 *     "license": "CC BY 3.0", "credits": "who recorded the samples",
 *     "sampleSets": { "acoustic": { "files": { "C3": "<base64 mp3>", ... } } },
 *     "sounds":  [ { "id": "acoustic", "icon": "guitar", "category": "guitar", "kind": "sampler",
 *                    "samples": "acoustic", "glide": { "oscillator": "triangle" }, "volume": 0,
 *                    "name": { "en": "Acoustic guitar", "fa": "گیتار آکوستیک" } } ],
 *     "presets": [ { "id": "strum", "soundId": "acoustic", "params": { "release": 2 }, "name": { "en": "..." } } ]
 *   }
 *
 * Ids inside a pack are local; they are stored as "<packId>:<id>" so packs never replace built-in sounds.
 */

export interface LocalText {
  en: string;
  fa?: string;
}

export interface MeloPack {
  format: 'melo-pack';
  version: 1;
  id: string;
  name: LocalText;
  description?: LocalText;
  license?: string;
  credits?: string;
  sampleSets?: Record<string, { files: Record<string, string> }>;
  sounds: SoundDef[];
  presets?: SoundPreset[];
}

/** One entry of public/packs/index.json (the packs offered for download). */
export interface PackListing {
  id: string;
  file: string;
  name: LocalText;
  description?: LocalText;
  license?: string;
  sizeKb?: number;
  sounds?: number;
}

const DB_NAME = 'melo';
const STORE = 'packs';
const KINDS = new Set(['sampler', 'synth', 'fm', 'mono', 'pluck', 'membrane']);
const installed = new Map<string, MeloPack>();
const listeners = new Set<() => void>();

export function onPacksChanged(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
const emit = () => listeners.forEach((fn) => fn());

export function installedPacks(): MeloPack[] {
  return [...installed.values()];
}
export function isInstalled(id: string): boolean {
  return installed.has(id);
}

// ---------- IndexedDB ----------

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: 'id' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function tx<T>(mode: IDBTransactionMode, run: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await openDb();
  try {
    return await new Promise<T>((resolve, reject) => {
      const req = run(db.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  } finally {
    db.close();
  }
}

// ---------- validation and registering ----------

const isText = (v: unknown): v is LocalText => !!v && typeof v === 'object' && typeof (v as LocalText).en === 'string';

/** Checks a pack file and returns it, or throws an Error with a short reason. */
export function validatePack(data: unknown): MeloPack {
  const p = data as MeloPack;
  if (!p || typeof p !== 'object' || p.format !== 'melo-pack') throw new Error('not a Melo sound pack');
  if (p.version !== 1) throw new Error(`unsupported pack version ${String(p.version)}`);
  if (typeof p.id !== 'string' || !/^[a-z0-9-]{1,40}$/.test(p.id)) throw new Error('bad pack id');
  if (!isText(p.name)) throw new Error('pack has no name');
  if (!Array.isArray(p.sounds) || !p.sounds.length) throw new Error('pack has no sounds');
  // Recordings must be inside the pack (base64), never links to other sites.
  for (const set of Object.values(p.sampleSets ?? {})) {
    if (!set || typeof set.files !== 'object') throw new Error('bad recordings');
    for (const v of Object.values(set.files)) if (typeof v !== 'string' || !/^[A-Za-z0-9+/=]+$/.test(v)) throw new Error('recordings must be embedded');
  }
  for (const s of p.sounds) {
    if (typeof s.id !== 'string' || !KINDS.has(s.kind)) throw new Error(`bad sound "${String(s?.id)}"`);
    if (s.kind === 'sampler' && (!s.samples || !p.sampleSets?.[s.samples])) throw new Error(`sound "${s.id}" has no recordings`);
  }
  return p;
}

function register(p: MeloPack): void {
  unregister(p.id);
  const ns = (id: string) => `${p.id}:${id}`;
  for (const [id, set] of Object.entries(p.sampleSets ?? {})) registerSampleSet(ns(id), { files: set.files });
  for (const s of p.sounds) {
    registerSound({
      ...s,
      id: ns(s.id),
      samples: s.samples ? ns(s.samples) : undefined,
      category: SOUND_CATEGORIES.includes(s.category) ? s.category : 'other',
      icon: typeof s.icon === 'string' ? s.icon : 'note',
      glide: s.glide ?? { oscillator: 'triangle' },
      volume: typeof s.volume === 'number' ? s.volume : 0,
      name: isText(s.name) ? s.name : { en: s.id },
      packId: p.id,
    });
  }
  for (const pr of p.presets ?? []) {
    registerSoundPreset({ ...pr, id: ns(pr.id), soundId: pr.soundId ? ns(pr.soundId) : undefined, packId: p.id });
  }
  installed.set(p.id, p);
}

function unregister(id: string): void {
  unregisterPackSounds(id);
  unregisterPackPresets(id);
  installed.delete(id);
}

// ---------- public API ----------

/** Loads the packs saved in this browser. Never throws (private mode may block IndexedDB). */
export async function initPacks(): Promise<void> {
  try {
    const all = await tx<MeloPack[]>('readonly', (s) => s.getAll() as IDBRequest<MeloPack[]>);
    for (const p of all) {
      try {
        register(validatePack(p));
      } catch (e) {
        console.warn('Skipping a broken sound pack', e);
      }
    }
  } catch (e) {
    console.warn('Sound packs are not available in this browser', e);
  }
  emit();
}

/** Saves and registers a pack. If saving fails it still works until the page is closed. */
export async function addPack(data: unknown): Promise<MeloPack> {
  const p = validatePack(data);
  register(p);
  try {
    await tx('readwrite', (s) => s.put(p));
  } catch (e) {
    console.warn('Could not save the sound pack; it will be gone after a reload.', e);
  }
  emit();
  return p;
}

export async function removePack(id: string): Promise<void> {
  unregister(id);
  try {
    await tx('readwrite', (s) => s.delete(id));
  } catch (e) {
    console.warn('Could not remove the saved pack', e);
  }
  emit();
}

/** The packs offered with the app (public/packs/index.json). */
export async function fetchPackList(): Promise<PackListing[]> {
  const r = await fetch(`${import.meta.env.BASE_URL}packs/index.json`);
  if (!r.ok) throw new Error(`${r.status}`);
  const data = (await r.json()) as { packs: PackListing[] };
  return data.packs ?? [];
}

export async function downloadPack(listing: PackListing): Promise<MeloPack> {
  const r = await fetch(`${import.meta.env.BASE_URL}packs/${listing.file}`);
  if (!r.ok) throw new Error(`${r.status}`);
  return addPack(await r.json());
}

export async function importPackFile(file: File): Promise<MeloPack> {
  return addPack(JSON.parse(await file.text()));
}
