# Melo

Hum a melody, see it on a piano, pick a sound and a few simple effects, save it as a clip, and arrange clips into a song.
Web app: Vite + TypeScript + Tone.js. Runs in the browser on Windows, Android and iPhone without installing anything.

## Run
```bash
npm install
npm run dev        # http://localhost:5173
npm run build      # type-check + production build into dist/
npm run preview    # serve dist/ at http://localhost:4173
```
The microphone works only on `localhost` or over `https`.

## Tabs
- **Studio**: hum into the microphone (red button), or load a recording (… menu) → notes appear on the piano roll. Play notes with the piano keys on the left of the grid or the computer keys A W S E D F T G Y H U J K (Z / X = octave down / up); with the keys button on they are written at the dashed line (or at the playhead while playing). Draw, move, stretch, erase, Undo (Ctrl+Z). Choose a sound by kind (keys, bass, guitar, strings, winds, synth…), a ready-made style (Soft, Bright, Short, Punchy…) or shape it in "Advanced" (attack, release, cutoff…), 4 simple effects with an "Advanced" panel, and extra effects. "Add to song" saves the clip and puts it on the right row.
- **Studio, files and long clips**: loading a file asks what it is: your own humming, a song's main tune, or all the notes of a song (chords too; first 2 minutes). After notes are found, a panel lets you fine-tune the note finder and press “Find again”. Clips can be 1–128 bars; drawing in the dashed bar after the clip makes it longer. ↔ / ↕ zoom the grid, the grip under it changes its height, and you choose the lowest/highest key. Drag on the bar numbers to mark a part.
- **Studio, effects**: the effects (Grit, Echo…) and extra effects (e.g. Crunch = strong distortion) are saved with the clip and go with it into Arrange.
- **Studio, drums**: pick a drum kit (Sound → Drums) and the grid becomes a beat grid: click or drag squares, Shift+click for a soft hit, ready beats (Rock, Pop, House, Hip-hop, Trap, Reggaeton, Slow, Fill), or play with A S D F G H J K. "Add to song" puts the beat on a Drums row.
- **Studio, sound palette**: three squares change how any sound feels (start, length, dark/bright, smooth/buzzy, wobble); the middle is the sound unchanged. Ready palettes, "Save as preset", "Listen in a loop" to: the whole clip, the marked part, or a test phrase (one note, chord, broken chord, bass line, beat). After a hum, your own voice becomes a sound ("My voice").
- **Arrange**: 2–12 rows, song length box, row and clip volume, “Manage clips” (rename, copy, delete, edit), (Melody, Bass, …). Drag clips from "Your clips" onto a row, repeat them ×2 / ×4, move them lower or higher. Click a clip for its own settings: slide in / slide out (short ↔ long) and effects "same as row" or its own. A curve mark = slide, a dot = own effects. Click a row name for the row sound, palette and name. On each row: speaker = mute, headphones = only this row (solo).
- **Arrange, nothing selected**: extra effects for the whole song.
- **Settings**: microphone, sound packs (download guitars, bass & strings, winds & mallets, or add a pack file; kept in the browser), song speed, save/open project file, export WAV and MIDI, language (English / فارسی).

Space bar = play / pause. Work is saved automatically in the browser (localStorage).

## Libraries and credits
- [Tone.js](https://tonejs.github.io/) — sound engine, instruments, effects, transport (MIT)
- [Basic Pitch](https://github.com/spotify/basic-pitch-ts) by Spotify — hum → notes in the browser (Apache 2.0); model files in `public/model/`
- [@tonejs/midi](https://github.com/Tonejs/Midi) — MIDI export (MIT)
- Piano samples: Salamander Grand Piano by Alexander Holm, CC BY 3.0, via [tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments) — in `public/samples/piano/`
- Recorded drums: [Virtuosity Drums](https://github.com/sfzinstruments/virtuosity_drums), CC0 1.0 (public domain) — mixed and shortened by `scripts/build-drums.py` into `public/samples/drums/`
- Pack samples (guitars, electric bass, cello, violin, harp, saxophone, trumpet, xylophone): [tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments) by Nicholaus Brosowsky, CC BY 3.0 — shortened and re-encoded by `scripts/build-packs.py` into `public/packs/`
- Fonts: Inter, Vazirmatn (OFL) via Fontsource

See `docs/components.md` for the component catalog, design rules and the plugin system (signal flow, writing a plugin, WAM plan).
