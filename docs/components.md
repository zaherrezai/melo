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
  audio/       engine.ts (only module that plays sound), instruments.ts, effects.ts,
               export.ts (WAV + MIDI), presets.json (instruments + slider mappings)
  detection/   basicPitch.ts (hum → notes), recorder.ts (microphone)
  features/
    studio/    PianoKeyboard, PianoRoll, StudioPage
    arrange/   Track, Clip, ArrangePage
    settings/  SettingsPage
  models/      Note, Effects, Pattern, Clip, Track, Project
  state/       store.ts (project + UI state, autosave to localStorage)
  i18n/        t() helper;  locales/en.json, locales/fa.json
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
| PianoKeyboard | Studio | SVG keys; active note turns accent color |
| PianoRoll | Studio | notes as rectangles: draw, move, stretch, erase |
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
