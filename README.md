# DC Metronome

A practice metronome for the browser. Its clicks are scheduled on the Web Audio clock, so timing holds steady up to 300 BPM even when the page is busy. Everything runs locally: settings and presets stay in `localStorage`, and uploaded sounds in IndexedDB.

## Features

- **Tempo** from 60 to 300 BPM: type it, drag the slider, use the ±1 and ±5 buttons (they repeat while held), or use the arrow keys. The Italian tempo marking (Adagio, Allegro …) is shown above the number. While a program section with its own tempo plays, the number shows that tempo (a badge names the section) and all of these, tap tempo included, change that section's tempo.
- **Tap tempo**: the Tap button or the `T` key. A long pause starts a new measurement.
- **Speed percentage** (50–120 %): practise at a fraction of the set tempo without losing it. It does not apply to the speed trainer, which always plays its own tempos.
- **Time signatures**: 1–16 beats over 2, 4, 8 or 16, with grouping chips for odd meters (2+2+3 …). The tempo always counts quarter notes, so 3/8 plays twice as fast as 3/4 at the same BPM (and 2/2 half as fast as 2/4).
- **Subdivisions**: eighths, triplets, sixteenths, quintuplets, sextuplets, swing, gallop, reverse gallop and dotted.
- **Accents and silent beats**: one-tap accent patterns (Plain = accent on 1 only, groupings like 3+3, 2+2+3, and Swing = the click on 2 and 4 only, for even meters over 2 or 4), and a beat pad click cycles it through accent, sub-accent, normal and mute. The sub-accent (beat 4 of 6/8 as 3+3) has its own sound and mixer fader.
- **Program mode**: a matrix of sections (time signature and bars at a glance), each with its own bars and tempo (a section starts at the main tempo; its cell shows `@140` only when its tempo differs from the main one). Signature, accents and subdivision come from the quick controls: picking a section loads its rhythm there, and **Save section** writes your changes back, so editing never changes a section by accident. Outside program mode the rhythm in the quick controls plays. Clicking a section selects it: the controls edit it and, in program mode, the program starts there. **Add** appends a section with the rhythm set in the quick controls, or, with a section selected, **Add copy** appends a copy of it (parts, repeats and tempo; "Verse" → "Verse (2)"). While playing, the beat pads and the signature, accent and subdivision controls always show and edit what is playing, so a change is heard and seen at once. **Double-click** or **Shift+click** a section to play only that one (marked in the secondary colour, the one the controls edit with an accent ring); **Ctrl+click** adds or removes more, **Esc** plays every section again. The program, or the marked sections, play once or loop with the **Loop** switch, and **templates** save and load whole programs (sections and loop).
- **Program as text**: type a whole program in one line, Emmet style, and press Enter (**Replace**) or **Append**. A live preview shows the result or what is wrong. The pencil button writes the current program as text so you can edit it.

  | Text | Makes |
  | --- | --- |
  | `3/8x3, 4/4x2` | 3 bars of 3/8, then 2 bars of 4/4 |
  | `4/4x8@140` | 8 bars of 4/4 at its own tempo, 140 BPM |
  | `7/8(2+2+3)x4` | 7/8 with accents grouped 2+2+3 (`(7)` = accent on 1 only) |
  | `4/4(swing)x8` | 8 bars of 4/4 with swing accents: the click on 2 and 4 only |
  | `4/4~8x8`, `3/4~3` | subdivisions: `~8` eighths, `~3` triplets, `~16`, `~5`, `~6`, `~swing`, `~gallop`, `~rgallop`, `~dotted` (cells show a note mark when it is not beats only) |
  | `[2/4, 4/4~16]~8x3` | a group's `~` is the default for its parts |
  | `intro:4/4x4, verse:3/4x8` | named sections |
  | `[3/4x2, 4/4]x3` | a group repeated 3 times (groups can nest) |

  Bars default to 1, `*` works like `x`, and commas, semicolons or new lines separate sections. Without `~` a section plays beats only; hand-edited accents have no syntax yet.
- **Import a song**: **Import** in the program reads a MIDI, Guitar Pro (.gp, .gpx, .gp3–.gp5) or MusicXML (.musicxml, .xml, .mxl) file into sections (rehearsal marks, signature and tempo changes, repeats played out) and saves them as a new preset. The file itself is kept in this browser for the Score tab.
- **Score tab**: shows the imported song as notation and tablature (rendered with [alphaTab](https://www.alphatab.net/)). **Play** plays it with its own sounds (speed 50–150 %, loop, track choice, zoom; clicking a note moves the player there), and stops the metronome, as starting the metronome pauses the score. With **Follow** on, the bar the metronome is playing is highlighted while the program plays, and the score scrolls to it (it waits a moment after you scroll yourself). MIDI files have no notation, so they only give the program. If the stored file is gone (storage cleared), **Locate file…** takes it again.
- **Rest bar (gap trainer)**: e.g. 2 bars played, 1 bar silent.
- **Speed trainer**: raises or lowers the tempo by a step every N bars, from a start tempo to a target. At the target it holds, restarts, turns around (ping-pong) or stops. A ramp preview shows the whole path.
- **Sounds**:
  - 10 synthesized kits (click, beep, woodblock, cowbell, clave, hi-hat, rimshot, mechanical, bell, kick), chosen separately for accent, sub-accent, beat and subdivision
  - your own uploaded files (WAV, MP3 or OGG, up to 5 MB and 4 s each)
- **Voice counting** ("one two three four"): English male, English female or Spanish female. It can also count subdivisions ("1 e and a", "1 trip let"), and you can keep or drop the clicks underneath. Words speed up at fast tempos.
- **Mixer**: master volume with a mute button and an output meter, plus faders for accent, sub-accent, beat, subdivision and voice.
- **Quick tab**: the main settings tab is a grid of small cells with everything used while practising: time signature and subdivision (most-used choices as chips, a picker for the rest), accents and rest bar as one-tap chips (Plain, 3+3 …; gap trainer `2:1` …), speed trainer, voice and master volume. Below them a switch shows either the program (minimized until you expand it) or your presets, at least 3 to a row, loaded with one tap. Voice, Sound, Mixer, Presets and Score have their own tabs; the flash switch sits in the header.
- **Presets**: save, rename, overwrite, delete, and import or export them as JSON. A preset keeps everything, the program included. There are also 10 factory presets (waltz, 6/8, 7/8, song form …).
- **Clear stored data**: the button at the bottom of the Presets tab erases settings, presets, templates, uploaded sounds and imported song files from this browser and restarts with factory defaults.
- **Visual feedback**: the playing beat lights up on the beat grid, the status bar shows bar, beat, time, section and trainers, and you can turn on a screen flash on every beat.
- **Shared rooms**: create an invite link or join by room code to share tempo, meter, subdivision, accents, the program (sections, start section, marked sections, loop and count-in) and start/stop with other listeners. The host (whoever created the room) controls them; guests follow and can stop or restart the sound on their own device. Each listener keeps local sounds and mixer settings; trainers pause, and a guest's own program comes back when they leave. Someone joining mid-song comes in at the right section and beat. The Room menu lists who is connected (pick your name there), and offers **Tap to hear the room** when a browser blocked the sound. The creator is the host and can close the room for everyone; otherwise rooms are temporary and end when everyone leaves.

### Configure shared rooms

Room sync uses Supabase Realtime public broadcast channels. Create a Supabase project, then add these environment variables to the Vercel project and redeploy:

```text
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your-project-key
```

For local development, copy `.env.example` to `.env.local` and fill in the same values.

Rooms use public channels, so in the Supabase dashboard keep **Realtime → Settings → Allow public access** enabled. Without it every join fails with an "Unauthorized" error. Anyone who has a room's 16-character code can join that room; there is no list of rooms.

The browser uses the public publishable key; never set a secret or legacy service-role key here. For compatibility, `VITE_SUPABASE_ANON_KEY` is also accepted as a fallback. No database tables or additional Vercel functions are needed. The [free Supabase Realtime plan](https://supabase.com/docs/guides/realtime/limits) currently allows 200 concurrent connections and 2 million messages per month; [free projects may pause after a week of inactivity](https://supabase.com/pricing).

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Start / stop |
| `T` | Tap tempo |
| `←` / `→` | Tempo ±1 BPM |
| `Ctrl` + `←` / `→` | Tempo ±5 BPM |
| `Shift` + `←` / `→` | Tempo ±10 BPM |
| `+` / `−` | Speed percentage ±5 % |
| `M` | Mute / unmute |
| `S` | Rest bar (gap trainer) on / off |
| `V` | Voice counting on / off |
| `P` | Program mode on / off |
| `A` | Speed trainer on / off |
| `F` | Screen flash on / off |
| `[` / `]` | Previous / next section |
| `1` – `9` | Open a settings tab by its position (`1` = Quick) |
| `Esc` | Back to the Quick tab |
| `Ctrl` + `Z` | Undo (`⌘` + `Z` on a Mac) |
| `Ctrl` + `Shift` + `Z` or `Ctrl` + `Y` | Redo |

Undo covers every change you make (up to 100 steps; a slider drag or a held button is one step), but not selecting sections, marking them "play only" or what a room applies. Shortcuts are ignored while you type in a text field or a select (Ctrl+Z there undoes your typing), and while Alt or Meta is held (Ctrl only works with the tempo arrows and undo/redo). Sliders, radio groups and tabs keep their own arrow keys. The **Shortcuts** button in the header lists them all.

## Running it

Requires Node 20+ and Yarn 1.

```sh
yarn          # install dependencies
yarn dev      # start the dev server (http://localhost:5173)
yarn test     # run the unit tests (Vitest)
yarn build    # type-check (tsc -b) and build to dist/
yarn preview  # serve the production build
yarn lint     # ESLint (see the note below)
```

`yarn dev` and `yarn build` copy alphaTab's music font and sound font (for the Score tab) into `public/font/` and `public/soundfont/`, which are git-ignored.

> **Lint and TypeScript 7.** The project compiles with TypeScript 7, which has no JavaScript compiler API yet, and `typescript-eslint` refuses to load with it. To fix `yarn lint`, follow the [TypeScript 7 side-by-side setup](https://devblogs.microsoft.com/typescript/announcing-typescript-7-0/#running-side-by-side-with-typescript-6.0): in `devDependencies`, alias `"typescript": "npm:@typescript/typescript6@^6.0.2"` and add `"@typescript/native": "npm:typescript@~7.0.2"`, then run `yarn`.

## Voice samples

The spoken counts are pre-rendered WAV files in `public/voices/<pack>/<word>.wav`. Each pack has the words 1–16 plus `e`, `and`, `a`, `trip` and `let`. To regenerate them on Windows, using the built-in SAPI voices (David, Zira and Helena):

```powershell
powershell -ExecutionPolicy Bypass -File scripts/generate-voices.ps1
node scripts/trim-voices.mjs
```

The second step cuts the leading and trailing silence, so each word starts exactly on the beat it is scheduled for.

## Architecture

```
src/
  core/        Pure TypeScript, no DOM, fully unit-tested
    types.ts, constants.ts   The shared data model (Settings, Section, PulseEvent …)
    settings.ts              Defaults, clamping, sanitizeSettings, effectiveBpm
    meter.ts                 Default accents, groupings, resizing, tempo markings
    tapTempo.ts              Tap tempo detector
    sequencer.ts             Turns Settings into a stream of timed PulseEvents (program, gap,
                             speed trainer, voice words); drift-free timing
  audio/       Web Audio
    sounds.ts                Synthesized built-in sounds (deterministic DSP)
    customSounds.ts          IndexedDB storage for uploaded sounds
    voice.ts                 Loads voice packs
    engine.ts                MetronomeEngine singleton: look-ahead scheduler on a worker timer,
                             mixer, previews, wake lock; publishes a PlaybackSnapshot
  state/       React glue
    useSettings.ts           Settings state, always sanitized, debounced save to localStorage
    useMetronome.ts          Pushes settings to the engine, subscribes to its snapshot
    room.ts                  Temporary Supabase Realtime rooms, invite links and shared playback state
    useCustomSounds.ts       Uploaded-sound list and its actions
    useKeyboardShortcuts.ts  Global shortcuts
    db.ts                    The IndexedDB database (uploaded sounds, song files)
    storage.ts, factoryPresets.ts
  score/       The Score tab
    scoreFiles.ts            Imported song files in IndexedDB, keyed by content hash
    scoreController.ts       Singleton owning the alphaTab view (loaded on demand), its synth and the
                             bar highlight that follows the metronome (core/scoreFollow.ts)
  components/  The UI
    ui.tsx, icons.tsx        Small accessible UI kit (Slider, Stepper, Segmented, Toggle …)
    TempoControl, BeatGrid, Transport, MasterVolume, StatusBar, BeatFlash   The stage
    *Panel.tsx               One panel per settings tab, all taking PanelProps
                             { settings, onChange, metronome }
```

Data flows one way. `useSettings` holds the settings, panels change them through `onChange(prev => next)`, `useMetronome` pushes every change to the engine, and the engine asks the sequencer for the next pulses ahead of time. While playing, the engine reports each pulse back through `useSyncExternalStore` so the screen can follow it. The React Compiler handles memoization, so there are no manual `useMemo`/`useCallback` calls for performance.

In development, `window.__dcMetronome` exposes the engine for debugging (`getSnapshot()`, `start()`, `stop()` …).
