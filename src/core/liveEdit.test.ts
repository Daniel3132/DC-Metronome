import { describe, expect, it } from 'vitest'
import { createSequencer } from './sequencer'
import {
  createDefaultSettings,
  createSection,
  defaultBeats,
  pickOnly,
  playbackSettings,
  selectSection,
  stagePart,
  stageRef,
  updatePart,
} from './settings'
import type { Part, PulseEvent, Settings } from './types'

/**
 * Regression: changing the time signature while playing must change what is heard AND what the beat pads show, in
 * every mode. The quick controls and the beat pads edit stagePart (what the stage shows); these tests replay exactly
 * that edit against a running sequencer.
 */

/** What the Signature control does to the part it edits. */
const toThreeFour = (part: Part): Part => ({ ...part, beatsPerBar: 3, beatUnit: 4, beats: defaultBeats(3, 4) })

/** The rhythm the beat pads show (App: stagePart, else the free rhythm). */
const shown = (s: Settings, pulse: PulseEvent | null) => stagePart(s, pulse)?.part ?? s.current

/** Two 4/4 sections of 4 bars, as a program that loops (so playback never ends during a test). */
function withProgram(enabled: boolean): Settings {
  const base = createDefaultSettings()
  return {
    ...base,
    current: { ...base.current, beatsPerBar: 4, beatUnit: 4, beats: defaultBeats(4, 4), subdivision: 'quarter' },
    sections: [
      createSection({ name: 'A', beatsPerBar: 4, beatUnit: 4, bars: 4 }),
      createSection({ name: 'B', beatsPerBar: 4, beatUnit: 4, bars: 4 }),
    ],
    program: { enabled, loop: true, countIn: false },
  }
}

/**
 * Start playing `settings`, reach beat 2 of the first bar, change the signature to 3/4 the way the quick controls do,
 * then return the next pulses (with the settings after the edit).
 */
function changeSignatureWhilePlaying(settings: Settings) {
  const seq = createSequencer(playbackSettings(settings), 0)
  seq.next(playbackSettings(settings))
  const pulse = seq.next(playbackSettings(settings))!
  expect(pulse.beatsPerBar).toBe(4)
  expect(shown(settings, pulse).beatsPerBar).toBe(4)

  const edited = updatePart(settings, stageRef(stagePart(settings, pulse)), toThreeFour)
  // The pads change right away...
  expect(shown(edited, pulse).beatsPerBar).toBe(3)
  // ...and so does what plays: the rest of this bar and the next one.
  const after = Array.from({ length: 6 }, () => seq.next(playbackSettings(edited))!)
  return { edited, after }
}

function expectHeardAndShownInThree({ edited, after }: ReturnType<typeof changeSignatureWhilePlaying>) {
  for (const pulse of after) {
    expect(pulse.beatsPerBar).toBe(3)
    expect(pulse.beat).toBeLessThan(3)
    // The pads always show the meter that is heard.
    expect(shown(edited, pulse).beatsPerBar).toBe(pulse.beatsPerBar)
  }
}

describe('changing the signature while playing (heard and shown at once)', () => {
  it('free rhythm, nothing selected', () => {
    expectHeardAndShownInThree(changeSignatureWhilePlaying(withProgram(false)))
  })

  it('program off with a section selected: the free rhythm plays, so it is what changes', () => {
    const settings = selectSection(withProgram(false), 1)
    const result = changeSignatureWhilePlaying(settings)
    expectHeardAndShownInThree(result)
    expect(result.edited.sections[1].parts[0].beatsPerBar).toBe(4)
  })

  it('program on, nothing selected: the playing section changes, not the free rhythm', () => {
    const result = changeSignatureWhilePlaying(withProgram(true))
    expectHeardAndShownInThree(result)
    expect(result.edited.sections[0].parts[0].beatsPerBar).toBe(3)
    expect(result.edited.current.beatsPerBar).toBe(4)
  })

  it('program on, starting at a selected section', () => {
    const result = changeSignatureWhilePlaying(selectSection(withProgram(true), 1))
    expectHeardAndShownInThree(result)
    expect(result.edited.sections[1].parts[0].beatsPerBar).toBe(3)
  })

  it('a section played only (picked), program on or off', () => {
    for (const enabled of [true, false]) {
      const result = changeSignatureWhilePlaying(pickOnly(withProgram(enabled), 1))
      expectHeardAndShownInThree(result)
      expect(result.edited.sections[1].parts[0].beatsPerBar).toBe(3)
    }
  })

  it('stopped: the selection is shown and edited', () => {
    const settings = selectSection(withProgram(false), 1)
    expect(stagePart(settings, null)?.sectionIndex).toBe(1)
    const edited = updatePart(settings, stageRef(stagePart(settings, null)), toThreeFour)
    expect(edited.sections[1].parts[0].beatsPerBar).toBe(3)
    expect(shown(edited, null).beatsPerBar).toBe(3)
  })
})
