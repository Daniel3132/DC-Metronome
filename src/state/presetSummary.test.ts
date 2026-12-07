import { describe, expect, it } from 'vitest'
import { applyPreset } from './presetSummary'
import { createDefaultSettings, createSection, DEFAULT_MIXER } from '../core/settings'
import type { Settings } from '../core/types'

/** A saved setup with a three-section program, program mode off, the second section selected and picked. */
function savedWithProgramOff(): Settings {
  const sections = [
    createSection({ name: 'Intro', beatsPerBar: 4, beatUnit: 4, bars: 2 }),
    createSection({ name: 'Verse', beatsPerBar: 3, beatUnit: 4, bars: 8, tempo: 96 }),
    createSection({ name: 'Outro', beatsPerBar: 7, beatUnit: 8, bars: 1, repeats: 2 }),
  ]
  const verse = sections[1]
  return {
    ...createDefaultSettings(),
    bpm: 132,
    sections,
    selected: { section: verse.id, part: verse.parts[0].id },
    loopSections: [verse.id],
    program: { enabled: false, loop: true, countIn: false },
    mixer: { ...DEFAULT_MIXER, master: 0.3 },
  }
}

describe('applyPreset', () => {
  it('brings back the whole program of a preset saved with program mode off', () => {
    const saved = savedWithProgramOff()
    const loaded = applyPreset(createDefaultSettings(), saved)
    expect(loaded.program.enabled).toBe(false)
    expect(loaded.sections.map((s) => [s.id, s.name, s.tempo, s.repeats])).toEqual(
      saved.sections.map((s) => [s.id, s.name, s.tempo, s.repeats]),
    )
    expect(loaded.selected).toEqual(saved.selected)
    expect(loaded.loopSections).toEqual(saved.loopSections)
    expect(loaded.bpm).toBe(132)
  })

  it('keeps the current volumes instead of the preset ones', () => {
    const prev = { ...createDefaultSettings(), mixer: { ...DEFAULT_MIXER, master: 0.9, voice: 0.4 } }
    expect(applyPreset(prev, savedWithProgramOff()).mixer).toEqual(prev.mixer)
  })
})
