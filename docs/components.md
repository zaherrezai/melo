# Melo — component catalog and rules

Read this file before changing code. It is the short version of the design spec.

## Product rules
- Target user loves music but does not know music terms. **No technical terms in the UI** (no pitch, reverb, octave, BPM…). Every setting is a plain word pair or is chosen by listening.
- Everything works with ready-made presets and fixed rules. No AI.
- MVP chain only: hum → notes → sound → clip → arrange. Anything else comes later.

## Folders
```
src/
  design/      tokens.css (all sizes, colors, radius, fonts), app.css
  components/  Button, IconButton, Toolbar (+ToolbarGroup, menu), TransportBar, PitchGroup,
               Panel, MacroSlider, PresetCard, Toast, icons, dom helpers
  audio/       engine.ts (only module that plays sound), instruments.ts (sound registry, sample sets,
               Instrument), drums.ts (drum kits: recorded + synthesized sounds, lanes), fx.ts (effect/background sounds), beats.ts (ready-made beats),
               soundPresets.ts (styles), packs.ts (sound packs, IndexedDB), effects.ts,
               export.ts (WAV + MIDI), presets.json (built-in sounds + slider mappings)
    plugins/   types.ts (MeloPlugin), registry.ts, builtin.ts, chain.ts (PluginChain),
               custom.ts (example of our own plugin), wam.ts (Web Audio Modules adapter, stub)
  detection/   pitchTrack.ts (YIN single-voice tracker, used first), basicPitch.ts (detectNotes;
               Basic Pitch model as fallback), recorder.ts (microphone)
  features/
    studio/    PianoKeyboard, PianoRoll, BeatGrid (drums), StudioPage
    arrange/   Track, Clip, ArrangePage
    settings/  SettingsPage, PacksPanel
  models/      Note, Effects, Pattern, Clip, Track, Project
  state/       store.ts (project + UI state, autosave to localStorage)
  i18n/        t() helper, names.ts (sound / style / pack names);  locales/en.json, locales/fa.json
scripts/       build-packs.py (makes public/packs/*.json from sample MP3s, needs ffmpeg)
public/packs/  index.json (packs offered in Settings) + one JSON file per pack
```
UI code never imports `tone`; it calls `audio/engine.ts` / `audio/export.ts` only.

## Reusable components
| Component | Where | Job |
|---|---|---|
| Button | everywhere | text button: normal, primary, subtle |
| IconButton | bars | 32×32 icon button with tooltip (30×30 inside a group, 40×40 when `primary`) |
| Toolbar | top of each tab | row of ToolbarGroups, fixed 44px height |
| ToolbarGroup | inside Toolbar | 40px high, 1px frame, radius 8, padding 4, gap 4, never shrinks |
| TransportBar | top of app | app name + tabs + play/back/loop + speed; one component for all tabs: `TransportBar(active)` |
| PitchGroup | Studio and Arrange bars | shared Lower / Higher group |
| Panel | Studio, Arrange, Settings | frame with a title and 16px padding |
| MacroSlider | sound/effect panels | one slider with a plain word on each side; moves several settings at once |
| PresetCard | sound picker | name + icon; hover plays a short sample |
| PianoKeyboard | inside PianoRoll | vertical SVG keys, one per grid row; click to play; active note turns accent color |
| PianoRoll | Studio | notes as rectangles: draw, move, stretch, erase; dashed line = where played notes are written |
| AdvancedPanel | under every effect | closed by default; real settings with technical names, one-line hint each, reset |
| PluginSlots | Studio, row settings, song settings | list of extra effects: add, turn off, remove, one simple slider + Advanced |
| ClipView | Arrange + library | name, row color, tiny note preview, slide/effect marks |
| TrackView | Arrange | row header (name, mute) + lane with clips |
| Toast | everywhere | short message like "Clip saved" |

A new component is made only if none of these can do the job with one new prop.

## Architecture rules
1. Every bar is a `Toolbar` built only from `ToolbarGroup`s. No new bar containers.
2. A new button goes into an existing ToolbarGroup; several related new buttons = a new ToolbarGroup in the same Toolbar. Less important groups get `low: true` and move into the "…" menu under 600px.
3. There is exactly one `TransportBar`.
4. `PitchGroup` is shared by the Melody (Studio) and Song (Arrange) bars.
5. A new instrument or row = a new item in the same list (`presets.json` / `tracks`), never a new piano or panel.
6. Before coding: read the related files and write a short plan. Changing an interface means updating every place that uses it. Then build (`npm run build`) and test.
7. i18n: no UI text in code. All text lives in `locales/en.json` and `locales/fa.json` (same keys). Persian is right-to-left, but the piano roll and the timeline always stay left-to-right.

## Design rules
- Spacing only 4, 8, 12, 16, 24, 32. 8 inside a group, 16 between groups, 16 panel padding.
- Radius: 6 buttons/inputs, 8 cards/clips, 12 large panels; never more than 12.
- Border always 1px light; 2px accent only for the selected state. Shadows only on floating popups.
- Text: 12 / 13 / 16 / 20 px, weights 400 and 600. Vazirmatn for Persian, Inter for Latin.
- Dark neutral background, one accent for selection and playback, one color per row kind. Color always means something.
- Layout: bars have fixed height and `flex-shrink: 0`; buttons never shrink; long text uses ellipsis;
  only the piano roll and the arrange canvas scroll; the page never scrolls sideways;
  spacing with `gap`, not margins; layout with flex/grid, no `position: absolute`
  (floating menus, toasts and the drag ghost are overlays, not layout); min width 360px;
  breakpoints 600 and 1024px; `box-sizing: border-box` everywhere.

## Data model
```ts
Clip {
  patternId       // the shared notes
  start, length   // in bars
  transpose       // higher / lower (±12 per step)
  slide: { mode: 'off' | 'in' | 'out', length }  // portamento in Tone.js
  effects?: { space, echo, grit, tone }          // empty = same as row
}
```
Repeats (×2, ×4) are separate clips with the same `patternId`: notes are shared, slide and effects are per repeat.

## Sounds, styles and sound packs

- **Sound** (`SoundDef`, `audio/instruments.ts`): one card in Studio → Sound. Kinds: `sampler` (recordings),
  `synth`, `fm`, `mono`, `pluck`, `membrane`. Each has a `category` (keys, bass, guitar, strings, winds,
  synth, other) shown as chips above the cards. Built-in sounds live in `presets.json`; never hard-code a list in the UI,
  always use `listSounds()` / `getSound()`, and `soundName()` for the label.
- **Sound shape** (Advanced, closed by default): attack, decay, sustain, release, low-pass cutoff, detune,
  volume — only those the kind supports (`soundParamsFor`). Values are saved per clip in
  `Pattern.soundParams`; missing values fall back to the sound's own defaults.
- **Styles** (`audio/soundPresets.ts`): named sets of sound-shape values (Soft, Bright, Short, Punchy…).
  A style may be limited to categories or to one sound. Choosing one writes its values to `soundParams`.
- **Signal**: `instrument → low-pass ("brightness") → volume → core effects → row slots → master slots`.
  A clip with its own `soundParams` gets its own instrument when the song plays.
- **Sound packs** (`audio/packs.ts`): one JSON file, `format: "melo-pack"`, `version: 1`, with `sampleSets`
  (base64 MP3 per note; links to other sites are refused), `sounds` (SoundDef) and optional `presets` (styles).
  Ids inside a pack become `<packId>:<id>`, so a pack can never replace a built-in sound. Installed packs are
  stored in IndexedDB (db `melo`, store `packs`) and registered at start-up before the first render. If a pack is
  removed, its clips play with the piano. To add a pack to the app: put the MP3s in a folder, add it to
  `scripts/build-packs.py`, run it, and it is listed in Settings → Sound packs. Any `.json` pack can also be added
  with "Add pack from file". Only use recordings with a free licence (CC0, CC BY) and fill in `license` and `credits`.

## Sound Palette (`audio/palette.ts`, `components/XYPad.ts`, `components/PaletteControls.ts`)

- Three XY pads (Shape, Colour, Movement), values 0..1. **The middle = the chosen sound unchanged**; moving away
  changes it relative to itself (`factor()`: 1/32 … 32×). Choosing a new sound in Studio puts every dot back
  in the middle. Grit and Space are the existing effect sliders.
- Shape: x attack, y decay / sustain / release. Colour: y low-pass cutoff (+ high shelf above the middle),
  x "smooth" (soft low-pass) ↔ "buzzy" (gentle Chebyshev saturation) — the same on synths, recordings and the
  voice (the spec's sine/saw mix for synths is approximated this way). Movement: x vibrato rate 0.5–12 Hz,
  y vibrato depth (below the middle = still, as no built-in sound wobbles by itself).
- Stored as `Effects.palette`, so a row has one and a clip can have its own ("Same as row" rule).
  Studio shows it in its own panel; Arrange row / clip settings show it under the effect sliders.
- Every instrument runs `source → low-pass → smooth → buzz → high shelf → vibrato → volume`; `setPalette()` changes
  values live, so with Loop on every move is heard on the next note.
- Ready palettes (`PALETTE_PRESETS`: Pluck, Piano-like, Deep bass, Soft pad, Whistle, Rough lead) are only palette
  numbers; "Save as preset" keeps the user's own in localStorage (`melo.palettes.v1`).
- `describePalette()` writes the sentence under the pads ("Starts suddenly, very short, bright and buzzy, no wobble.").
- **My voice** (`audio/voice.ts`): after a hum is turned into notes, its longest steady note is cut out and saved as
  the one-sample pack `my-voice` (sound `my-voice:voice`, category Other), so the palette works on the user's voice too.

## Rows: mute and solo

- `Track.muted` and `Track.solo`; `trackPlays(track, anySolo)` in `audio/engine.ts` is the one rule (a muted row never
  plays; when any row is solo only solo rows play). Used by playback, WAV export, the row header (speaker = mute,
  headphones = only this row). (Settings no longer has a "Rows to play" list: users found it confusing.)

## Microphone

- `micStatus()` / `micErrorStatus()` (`detection/recorder.ts`) tell why recording is not possible: `frame` (embedded
  page without microphone permission, e.g. the online preview), `insecure` (not https / localhost), `denied`,
  `notfound`, `unsupported`. `components/MicNotice.ts` explains each in plain words, in Studio (when the record button
  is pressed) and in Settings.

## Drums and beats

- A drum kit is a sound with `category: "drums"` (built-in kits: `kind: "drums"`, `audio/drums.ts`,
  settings in `presets.json` → `options` {sounds, tune, decay, level} per lane). Each lane has variants in
  `DRUM_VARIANTS`; the first one, `real`, is a recording (Virtuosity Drums, CC0, `public/samples/drums/*.mp3`,
  made by `scripts/build-drums.py`, loaded by `loadDrumSamples()` from `loadSounds`). Recorded hits are one-shot
  buffer sources made in the lane output's own audio context (offline-safe). Synth variants (808 kick, clap,
  trap snare…) stay for electronic kits. Users found the old all-synth kits "chiptune": keep real recordings first. A pack can add a recorded kit as a `sampler`
  with `category: "drums"` and one recording per drum note.
- Drum hits are normal notes whose `pitch` is a General MIDI drum (36 kick, 38 snare, 39 clap, 42 hi-hat,
  46 open hat, 37 rim, 45 / 50 toms) and `duration` is one step (¼ beat). `DRUM_LANES` is the single list of
  drums, their order in the grid and their computer keys (A S D F G H J K).
- When the Studio sound is a drum kit, the piano roll is replaced by `BeatGrid` (same handle: render,
  setPlayhead, setCursor, setActive). Humming, higher/lower and draw/erase are hidden. Switching between a
  drum kit and a melody sound with notes on the grid first keeps the notes as a clip, so nothing is lost.
- Ready beats (`audio/beats.ts`): one bar, 16 characters per drum (`x` hit, `o` soft, `.` rest), repeated
  over every bar; a beat with `lastBar` (the fill) only replaces the last bar.
- In the song, drum clips go to a "Drums" row (added if there is room), never move higher/lower or slide,
  and are written to MIDI channel 10.

## Plugins (effects and, later, instruments)

### Signal flow — which audio a plugin works on
```
instrument (preset of the clip)
  -> core effects: Tone -> Grit -> Echo -> Space      (the 4 simple sliders; clip's own or the row's)
  -> row slots      track.plugins   (Studio: draft.plugins)   = everything on that row
  -> song slots     project.masterPlugins                      = the whole song
  -> speakers / WAV export
```
The core effects are built-in plugins too (`audio/plugins/builtin.ts`: SPACE, ECHO, GRIT, TONE).
The simple sliders move several of their settings at once (mapping in `presets.json` -> `macros`);
"Advanced" values are stored in `Effects.advanced` (`"space.decay"` etc.) and override the sliders.

### Interface (`audio/plugins/types.ts`)
```ts
MeloPlugin {
  id, kind: 'effect' | 'instrument', source: 'builtin' | 'custom' | 'wam',
  name,        // locale key plugin.<name>
  techName,    // real name shown in Advanced (e.g. "Compressor")
  params: PluginParam[],      // id, name, min, max, default, unit, curve
  simple?: { param, low, high },  // the one slider shown without Advanced
  create(): PluginInstance    // { input, output, setParam(id, v), ready?(), dispose() }
}
PluginSlot { id, pluginId, params /* only changed values */, bypass? }   // saved in the project
```
`create()` runs in whatever audio context is current, so the same plugin works live and in WAV export.
It must be synchronous; a plugin that loads slowly returns a pass-through at once and connects later.

### Writing our own plugin
1. Copy `audio/plugins/custom.ts`, give it a unique `id` (`custom.<name>`), params and `create()`.
2. Add `plugin.<name>` and `param.<name>.<paramId>` texts to `locales/en.json` and `locales/fa.json`.
3. Register it in `main.ts` with `registerPlugin(...)`. It now appears in every "Add effect" menu.

### Web Audio Modules (WAM 2.0) — planned
`audio/plugins/wam.ts` is the adapter: it will load a WAM from a URL, wrap its `audioNode`
into a `PluginInstance`, read its parameter list into `params`, and `registerPlugin()` it.
Not implemented yet (steps are in the file's TODO). WAMs cannot load inside the Claude artifact
viewer (it blocks code from other sites); they need the self-hosted app.
VST/AU plugins cannot run in a browser at all.

## Round 6: listening, zoom, long clips, clip effects

- **Turning a file into notes** (`detection/basicPitch.ts`): an uploaded file asks what it is. `hum` = one voice (old path, also makes "My voice"); `songMelody` = Basic Pitch polyphonic, then only the top line; `song` = all notes. Song modes use the first `MAX_SONG_SECONDS` (detection/limits.ts, kept out of the big lazy chunk). Overtones (+19/+24/+28 semitones, top note, no louder) are dropped. `fitIntoRange` picks the octave shift that shows most notes, then folds the rest by octaves.
- **Clip length**: `MAX_BARS = 64` (models). Toolbar has a number box (`.tb-bars`).
- **Ruler / marked part** (`PianoRoll` `getLoop` / `onLoopChange`): drag on the bar numbers to mark whole beats; a click clears it. Marking switches "Listen to" to the marked part.
- **Listen to** (Studio palette): whole clip, marked part, one note, chord, broken chord, bass line (one octave lower root for bass sounds); drums: whole clip or the rock beat. Plays through `engine.listen(audition)` (always loops, project loop untouched). `engine.play()` clears the audition. Edits while listening are heard at once.
- **Zoom**: `ZOOM_X/ZOOM_Y/BEAT_STEP` steps set `--roll-beat-width`, `--roll-row-height`, `--beat-step-size` on `<html>`; saved in localStorage `melo.zoom`. The piano roll is rebuilt because it reads sizes when made. The roll can also be made taller by dragging its corner.
- **Clip effects**: Studio effects (`pattern.effects`) and extra effects (`pattern.plugins`) are saved with the clip. Placing a clip (`placeWithStudioEffects`): an empty row takes the clip's effects; on a row that sounds different the clip gets its own copy. `pattern.plugins` play in their own chain `"<trackId>><patternId>"` in front of the row chain (live and in WAV export).
- **Crunch** (`melo.crunch`): strong overdrive slot effect; Grit stays the gentle one in the fixed chain.
- Studio layout: Sound full width, then Palette and Effects side by side (≥1024px).

## Round 7: compact sound panel, note-finder tuning, long songs, clip manager

- **SoundShaper** (`components/SoundShaper.ts`): one panel body = palette pads (left) + effect sliders, Advanced and extra effects (right). Used for the Studio clip ("How it sounds", right under the notes), an Arrange row and an Arrange clip with its own effects. Ready palettes / Save as preset are no longer shown (the user found them useless; `audio/palette.ts` still has them). `effectSliders` moved to `components/EffectSliders.ts`.
- **Note finder tuning** (`detection/settings.ts`, `features/studio/DetectTuner.ts`): after every detection a notice shows the count, the kind of sound, hum engine (quick tracker / detailed Basic Pitch), and sliders: start offset, onset threshold, frame threshold, minimum note length (ms), minimum amplitude. "Find again" reuses the cached Basic Pitch output (`modelOutput` cache), so only post-processing runs again. Hum mode: when the tracker finds fewer than 0.25 notes/second, Basic Pitch runs too and the result with more notes wins.
- **Piano roll**: one extra dashed bar after the clip; drawing there makes the clip longer (`growToNotes`). Grip under the roll drags its height (saved `melo.rollHeight`, double-click = show all keys); key range lists (lowest C0–C4, highest C5–C8, saved `melo.rollRange`). `MAX_BARS` = 128.
- **Arrange**: `project.songBars` (number box, default 32, max 400; grows to fit clips). `MAX_ROWS` = Infinity (models; the user asked for unlimited rows). "+ Add row" button under the rows. `track.volume` (dB, a Gain after the row's effects) and `clip.volume` (dB, scales note velocity). The playhead is absolutely positioned: as a grid item it took a cell and broke the rows while playing.
- **Clip manager** ("Manage clips" in Your clips): rename, open in Studio, copy, delete with an inline confirm that says how often the clip is used in the song (confirm() is blocked in the artifact).

## Round 8

- Studio toolbar starts with a **Melody / Drums** switch (`setMode`): goes back to the last melody sound or last kit
  (localStorage `melo.last.melody` / `melo.last.drums`). Switching with notes keeps them as a clip first (`pickSound`).
  The record button is always shown; in drums mode it switches to melody, then records.
- Per-drum mix under the beat grid (click a drum name): sound, Volume / Pitch / Length → `pattern.soundParams` `drum.<lane>.*`.
- Effects are cards (`PluginSlots`): drag the head to reorder; effects with `xy` show a square (two settings at once)
  with a plain caption (`xy.<plugin>` text). Arrange shows an effects strip; drag a chip onto a row name or a clip
  (`clip.plugins`, clip bus `${track}>c:${clipId}`).
- FX / background sounds: category `fx`, `audio/fx.ts`; "Add to song" puts them on an "Effects" row.

## Round 9: time effects and Arrange editing

- **Effect regions** (`models/Region.ts`, `Track.regions`, beats from song start): 12 types (slide up/down, tape stop,
  muffle/open up/old radio, fade in/out, stutter, chop, left-right, echo tail). Sound: `audio/regions.ts` `RegionFx`, one per
  row that has regions, between the row's plugin chain and its volume gain (`engine.regionFor`; offline in `renderSong`).
  Neutral outside regions; `reset` at beat 0 and at the loop start; `apply` at each region start. Pitch bends ramp the
  private `_frequency` signal of two Tone.PitchShift units (up / down). Tone.Panner needs `channelCount: 2` or the row turns mono.
- UI: `features/arrange/RegionLane.ts` strip under every row (draw on empty part, drag to move incl. to another row,
  drag ends to resize, click selects → region panel). "Time effects" chips: click = drawing type (localStorage
  `melo.regionBrush`), or drag onto a row. Row height 74px, `--fxlane-height` 16px.
- **Editing**: picked clips (`picked` set in ArrangePage; Shift/Ctrl+click, box drag on empty lane), group drag, clipboard
  (module-level, clips or one region), Ctrl+C/X/V/D/A, Delete, ←/→ nudge one bar, Home, Esc. Paste goes to the playhead bar on
  the same rows.
- **Ruler**: click = `engine.seek` (when stopped it sets `cue`, where Play starts; switches the engine to song mode);
  drag = `project.songLoop` (beats, bar-snapped) and turns loop on; × clears it. The playhead is always shown in Arrange and
  has a draggable grip. Zoom (`melo.arrangeZoom`, 20–180 px per bar) and snap (beat / quarter beat, `melo.arrangeSnap`).

## Round 10: drums, stacked effects, undo, compact Arrange tools

- **Preview instruments** (`engine.previewInstrument`): at most 2 alive (the Studio's sound + the newest tried); others get
  `releaseAll` and are disposed after 2.5 s. Only the draft's own sound gets the draft's soundParams/palette. Too many live
  instruments overloaded the CPU and made every sound crackle ("styles pile up" bug).
- **Studio sound list** follows the Melody/Drums switch: melody shows only non-drum sounds (with category chips), drums only kits.
- **Drums**: 34 lanes in `DRUM_GROUPS` (kick, snare, hat, cymbal, tom, perc); 51 recorded MP3s (Virtuosity Drums, CC0,
  `scripts/build-drums.py`). `Pattern.drumLanes` = the rows shown in the beat grid (else the kit's `lanes`, else the main 9;
  rows with hits always show, `shownLanes`). "Add drum" (grid button and Studio panel) opens `drumPicker`: groups → drums →
  sound chips (green dot = recorded); a click adds the row with that sound. × on a row label removes the row and its hits.
  `Pattern.swing` 0–0.6: `engine.swingBeat` delays the 16th between 8ths by `swing × 0.2` beat (live, offline, Studio).
  New kits: drumsDry, drumsLatin, drumsHand, drumsBig.
- **Effects**: chips in Arrange are buttons too (click = add to the picked clip, else the picked row). New plugins Fuzz,
  Drive, Crush, Phaser, Wah; new time effects distort and crush. Overlapping time effects on one row are stacked:
  `regionLayers` gives each a layer, `engine.regionFor` makes one RegionFx per layer in series; the strip grows one line per layer.
- **Undo/redo** in the store: JSON snapshots after each 'project' update ('sound' updates debounced 400 ms), max 80.
  Arrange: canvas bar (pick mode, undo, redo, copy, cut, paste, duplicate, delete, zoom, snap), Ctrl+Z / Ctrl+Y / Ctrl+Shift+Z.
- **Clip menu** (⋯ on each clip, or right-click): edit notes, rename in place, duplicate, copy, delete.
- **Menus** (`openMenu`): stay inside the window, follow their button when the page scrolls, and an old menu's outside-click
  listener never closes a newer menu (that bug closed the second menu opened).
- PluckSynth voices: never start a voice earlier than a start already planned on it (Tone throws).
- **Performance (round 10b)**: clips with the same sound and the same own effects share one instrument group (the first such
  clip is the group's owner); EffectChain makes and wires a core part only when its wet > 0 (a silent Reverb still costs CPU);
  a drum kit builds a drum's voice on its first hit, in the kit's own audio context. 64 copied clips went from 17,194 audio
  nodes / 64 convolvers to 513 / 2. That overload froze and crashed the page on Play.
- **Safe start** (`state/safeStart.ts`): localStorage `melo.guard` = 'boot' while starting (cleared after 4 s), 'play' while
  playing, cleared on pagehide. If set at start, a notice offers "Start with an empty song"; the song is kept in
  `melo.project.backup` and Settings → Save can bring it back.
- **Round 11**: Region stages are per region (`RowRegions` in `audio/regions.ts`): each time effect gets a small `RegionFx`
  with only the nodes its type needs; layers are display-only now. Measured: 6 overlapping time effects went from
  1.2× real time (stutter, freeze) to ~0.3×. Instrument palette nodes are made only once the palette leaves the middle.
- **Effect boxes**: `EffectRegion` type 'effect' with `plugin` (a PluginSlot). Effect chips in Arrange are brushes
  (`melo.regionBrush` = 'fx:<plugin id>'): draw on the strip, or drop the chip on the strip; dropped on a clip or a row name it
  is still added to the whole clip/row. Box stage = dry/effect crossfade by `amount` inside the box. Settings panel: effect
  chips, the effect's square (PluginSlots with `single`), "how strong".
- **Drums, per-drum sound**: `Pattern.drumFx[lane]` = Effects (palette + space/echo/grit/tone). Studio "How it sounds" in
  drum mode edits only the picked drum row (hint when none). `LaneFx` in drums.ts is made only for a non-neutral drum.
- Clips show their extra effects as tags; ⋯ is small and only visible on hover/selection (always faint on touch); a click on
  the already-picked clip opens its menu. Arrange clip previews are one SVG path per clip. pagehide stops playback.

## Round 12 notes
- Drive: `DriveStage` (builtin.ts) = highpass 40 Hz → tanh WaveShaper (4x oversample, asymmetric when fuzz) → lowpass tone → level, with dry/wet. Used by Grit, Crunch, Fuzz, the 'distort' time effect, drum LaneFx buzz and instrument palette buzz. Do not go back to Tone.Distortion (it sounded like radio crackle). Keep output levels matched to the dry sound (render test rms).
- Layers (`melo.layers`): octave down, octave up and a detuned dirty copy, each slightly delayed. 3 PitchShifts: about +0.13× realtime per row in the offline test, so it is the heaviest effect.
- Drum pitch -24..+24, length 0.15..4; tone macro cutoff from 150 Hz, resonance up to 2.5; grit macro reaches full drive.
- "Add drum" list is a floating layer (`.drum-picker-layer` on body; backdrop, × or Esc closes) so the Studio panel order never changes: Beat → drum controls → How it sounds.
- Compact SoundShaper: right column max 300px, 64px labels, small thumbs, hints as title tooltips.
- Arrange paste: Ctrl+V pastes at the cell under the mouse (row + bar) when the mouse is over a lane, else at the playhead; a dashed `.arrange__paste-mark` shows where; right-click on empty lane space → "Paste here".

- Demo song "First Light" (src/demo/demoSong.ts, lazy-loaded): Settings → Demo song; the user's own project is kept in localStorage melo.project.beforeDemo until "Back to my song". WAV + project JSON in /mnt/project-files/melo/demo/.

## Sound Studio layout (user design SoundStudio-SideBySide.html, Dec 12 2026)
- SoundShaper = pad cards (PaletteControls: XYPad + "50 · 50" readout + "More" mini upright sliders = SoundPalette.fine overrides: attack/decay/sustain/release, brightDb/smoothHz/buzz, vibratoHz/vibratoDepth; untouched = auto, double-click = back to auto) + EffectColumns (Tone, Grit, Echo, Space as upright level sliders; "More" opens the plugin params beside it, stored in effects.advanced). VSlider/MoreToggle in components/VSlider.ts (open state remembered). Drum lanes hide Shape "More" (not applied to drums).
- Not built from that design yet: Width, Filter (envelope sweep) and Glide columns; Colour harmonics/noise/metal/FM and Movement pulse.

## Round 13 (Dec 12 2026)
- Synth settings (SOUND_PARAMS unison 1-16, unisonDetune 0-50 ct, spread, octave -2..+2, layerMix, glide 0-2 s, filterEnv ±100%, filterEnvTime): instruments.ts. Unison and the octave layer are extra triggered voices (frequencies), so they work on samples too; spread = lazy stereo Chorus after volume; filterEnv sweeps the shared tone filter per note; glide = one lazy mono voice with portamento (synth/fm/mono kinds only). synthParamsFor(sound) says which apply. Studio shows them as a "Synth" row of upright columns (ParamColumns in EffectColumns.ts).
- Row volume = slider in the row header (Track.ts onVolume); clip volume = draggable gain line on the clip (attachClipGain in Clip.ts, double-click = 0 dB). Both were removed from the settings panels below.

## Round 14 (Dec 12 2026)
- Bass settings in SOUND_PARAMS: subLevel/subOctave (sine sub voices pool, lazy), punch (sub pitch drop), drive (DriveStage after volume), lowBoost (lowshelf 90 Hz); output chain volume -> [drive] -> [lowShelf] -> [chorus] rebuilt by rewire(). New sounds bass808, hardReese, growlBass; kit drumsHard; kick variants hardEdm, heavy808, dirty808; membrane drive now DriveStage.
- Studio bottom "audition" bar: repeats one note (most used pitch of the clip) or the picked drum (listen source hit).
- Layout: effects row full width, then Synth and Extra effects side by side; row volume slider kept inside the header.

- PWA: public/manifest.webmanifest, public/sw.js (network-first pages, cache-first assets, offline after first visit), icons in public/icons, registered in main.ts only top-level on HTTPS/localhost (not in the artifact frame). .github/workflows/pages.yml deploys dist to GitHub Pages on push to master/main.
- MP3 export: exportMp3 (export.ts) renders, then encodes in a module worker (audio/mp3Worker.ts, @breezystack/lamejs, LGPL, own chunk). Settings: "Save as MP3" + 192/320 kbps select (localStorage melo.mp3kbps).

## Piano roll note editing (Dec 12 2026)
- Grab zones: `noteNear()` finds the note under or next to the pointer. The end handle is the last `EDGE_IN` = 12 px (at most 40% of the note) plus `EDGE_OUT` = 8 px past the end. The start handle is the first 6 px on notes wider than 24 px (`resizeStart`, the end stays fixed). On thin rows (< 20 px) the rows above and below are checked too.
- `engine.noteOn` / `playNote` / `noteOff` do nothing before the audio graph exists (no error when previewing before audio start).

## Round 15 (Dec 12 2026): one row of cards, small listen buttons, drum picker, Deeper
- SoundShaper layout: top line (`top` + `buttons` + "Back to the middle" as small chips) → `.shaper__cards` = one wrapping row of equal-height cards ([lead columns] Shape, Colour, Movement, Tone, Grit, Echo, Space) → sentence → Synth + Extra effects side by side. Cards wrap; nothing scrolls sideways when "More" is open. `paletteParts()` / `effectColumnList()` / `paramColumnList()` return the pieces.
- Studio: "Listen in a loop" and "Repeat one note / this drum" are small chips in the top line (the bottom audition bar is gone; the duplicate "This drum" chip too).
- Drums: a drum row is always picked (kick first). Its Volume, Pitch and Swing are lead columns (`drumColumns`), its Length is Shape → More (`drumLength`). The head under the beat grid keeps name, sound list, try, Add drum.
- "Add drum" picker: group tabs (`melo.drumPickerGroup`), one card per drum family (kick/kick2 etc.), sounds split into Recorded / Electronic, tags show the rows in the beat; "+ Another" adds the family's second row.
- Clip settings: Slide buttons removed (Slide up/down are time effects); an old clip with a slide shows "Off".
- `shift` sound param (−24..+12 semitones, "Deeper" column first in Synth): `createInstrument` wraps every melodic sound and moves all its notes. `SLOT_START` gives the four slider effects audible start values if used as slots (they stay out of the effect lists: Room / Echo / Filter / Warm drive are their box versions).

## Mouth drums (Dec 12 2026)
- `detection/beatbox.ts` `detectBeats(samples, sr, {sensitivity, tempo})`: log spectral flux onsets (FFT 1024, hop 256, local-median threshold, 70 ms min gap, above room noise) → kind from the *new* energy at the hit (spectrum minus the one 4 hops before): kick = dull (<700 Hz centroid or low share), hi-hat = hissy (>6 kHz), else snare; with ≥6 hits a 3-group brightness grouping (log centroid) decides, open hat = hi-hat ringing >180 ms → speed from the best half-beat grid fit (60–180, prior around 100) → quarter-beat steps from the first hit. Synthetic test: 550/552 hits, tempo 36/36.
- Studio Drums mode: the record button is "Make a beat with your mouth" (no longer switches to Melody); a file can be opened as "Mouth drums". Notice: counts, "Use speed N" when the beat's speed differs from the song, Fewer / More hits (sensitivity ±0.15, re-run on the kept audio).
- Microphone: echoCancellation / noiseSuppression / autoGainControl are off (noise suppression removed "ts" and "k" sounds).

## Humming accuracy (Dec 12 2026)
- `detection/tempo.ts` `fitTempo(times, weights, slack)`: shared by mouth drums and humming (half-beat grid fit, prior around 100 with `PRIOR` 0.8 doublings).
- `pitchTrack`: a note's pitch = median of its middle 60% (glides in/out left out); `pitchFloat` = unrounded pitch after the tuning offset.
- `toMelody(events, tempo, {minAmplitude, inKey, findSpeed})`: drops short glide notes between two notes, `findKey` (Krumhansl profiles; minor includes the raised 7th) moves a note that rounds outside the key to the in-key neighbour when it was sung within 0.85 semitone of it (tracker notes only), finds the hummed speed and snaps starts AND ends to its quarter-beat grid (long notes stay long), velocity 0.35..1 from loudness. `DetectResult.tempo/key`. Settings `inKey` / `findSpeed` (default on) are chips in DetectTuner; "Use speed N" when it differs from the song.
- Piano roll notes: fill-opacity 0.45..1 by velocity. Synthetic singing test (4 speeds 72–120, detune ±35 ct, vibrato, glides): pitch 13/13, rhythm 13/13, length 13/13; notes sung ±60 ct off: 12/13 (old way 10/13).

## Hum engines: pYIN and CREPE (Dec 12 2026)
- `trackPitch(buffer, method, external?)` (`detection/pitchTrack.ts`): `pyin` (default) = YIN difference function → several pitch candidates per frame with Beta-prior weights → Viterbi line over 20-cent bins with voiced/unvoiced states (`viterbiLine`); `yin` = the older single-guess tracker + median filter; `crepe` = candidates from `detection/crepe.ts` on the same frame grid (`pitchFrames`: 16 kHz, 1024 frame, 160 hop, loudness gate).
- CREPE tiny (MIT; TF.js port from ml5-data-and-models, MIT) in `public/model/crepe/` (model.json + weights.b64.txt, 2.6 MB), lazy-loaded; the network hears every 2nd frame (STRIDE 2). DetectTuner engine chips: Quick (pYIN) / Most exact (CREPE) / Detailed (Basic Pitch). `DetectSettings.tracker`.
- Synthetic tests (t79/t80): YIN, pYIN and CREPE all near 48/48; pYIN ~1.3× YIN time. CREPE is slow in headless Chrome (software WebGL, ~4 s per audio second); on a real GPU it should be far faster. Real recordings are needed to tell them apart.

## Mouth beats: one drum at a time (Dec 12 2026)
- Studio toolbar (Drums mode) has a "Drum" select next to record: Auto (kick / snare / hi-hat by sound) or one of the shown drum rows (`melo.beatTarget`). With a drum chosen every hit goes to that row (`detectBeats` option `kind`) and only that row is replaced; the other drums stay.
- If the clip already has other drums, they play along while recording (`engine.listen`, echo cancellation on for that take) and hits are placed by time from beat 0 (`engine.beatZeroAt` − `Recording.startedAt` = `anchor`, song tempo, wrapped into the clip with `loopSteps`). So a beat can be built in layers: kick first, then clap, then hi-hat.
- Add drum picker: a click on a drum's sound also makes that drum the mouth-beat target (`beatTarget`, toolbar select updates) and a toast says whether the row was added or was already there (sound changed). Each drum family has at most 2 rows (kick + kick 2).
