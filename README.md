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
- **Studio**: hum into the microphone (red button), or load a recording (… menu) → notes appear on the piano roll. Play notes with the piano keys on the left of the grid or the computer keys A W S E D F T G Y H U J K (Z / X = octave down / up); with the keys button on they are written at the dashed line (or at the playhead while playing). Draw, move, stretch, erase, Undo (Ctrl+Z). Choose one of 12 sounds, 4 simple effects with an "Advanced" panel, and extra effects. "Add to song" saves the clip and puts it on the right row.
- **Arrange**: 2–4 rows (Melody, Bass, …). Drag clips from "Your clips" onto a row, repeat them ×2 / ×4, move them lower or higher. Click a clip for its own settings: slide in / slide out (short ↔ long) and effects "same as row" or its own. A curve mark = slide, a dot = own effects. Click a row name for the row sound, name and mute.
- **Arrange, nothing selected**: extra effects for the whole song.
- **Settings**: microphone, song speed, save/open project file, export WAV and MIDI, language (English / فارسی).

Space bar = play / pause. Work is saved automatically in the browser (localStorage).

## Libraries and credits
- [Tone.js](https://tonejs.github.io/) — sound engine, instruments, effects, transport (MIT)
- [Basic Pitch](https://github.com/spotify/basic-pitch-ts) by Spotify — hum → notes in the browser (Apache 2.0); model files in `public/model/`
- [@tonejs/midi](https://github.com/Tonejs/Midi) — MIDI export (MIT)
- Piano samples: Salamander Grand Piano by Alexander Holm, CC BY 3.0, via [tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments) — in `public/samples/piano/`
- Fonts: Inter, Vazirmatn (OFL) via Fontsource

See `docs/components.md` for the component catalog, design rules and the plugin system (signal flow, writing a plugin, WAM plan).
