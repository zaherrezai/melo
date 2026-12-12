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
- **Studio**: hum into the microphone (red button) → notes appear on the piano roll. Draw, move, stretch or erase notes; Lower / Higher moves the whole melody. Choose one of 12 sounds and 4 effects (Space, Echo, Grit, Tone). "Save as clip" stores it.
- **Arrange**: 2–4 rows (Melody, Bass, …). Drag clips from "Your clips" onto a row, repeat them ×2 / ×4, move them lower or higher. Click a clip for its own settings: slide in / slide out (short ↔ long) and effects "same as row" or its own. A curve mark = slide, a dot = own effects. Click a row name for the row sound, name and mute.
- **Settings**: microphone, song speed, save/open project file, export WAV and MIDI, language (English / فارسی).

Space bar = play / pause. Work is saved automatically in the browser (localStorage).

## Libraries and credits
- [Tone.js](https://tonejs.github.io/) — sound engine, instruments, effects, transport (MIT)
- [Basic Pitch](https://github.com/spotify/basic-pitch-ts) by Spotify — hum → notes in the browser (Apache 2.0); model files in `public/model/`
- [@tonejs/midi](https://github.com/Tonejs/Midi) — MIDI export (MIT)
- Piano samples: Salamander Grand Piano by Alexander Holm, CC BY 3.0, via [tonejs-instruments](https://github.com/nbrosowsky/tonejs-instruments) — in `public/samples/piano/`
- Fonts: Inter, Vazirmatn (OFL) via Fontsource

See `docs/components.md` for the component catalog and design rules.
