import { describe, expect, it } from 'vitest'
import { createDefaultSettings, createSection, withBpm } from '../core/settings'
import type { Settings } from '../core/types'
import {
  COALESCE_MS,
  EMPTY_HISTORY,
  MAX_UNDO_STEPS,
  recordEdit,
  redoEdit,
  restoreSnapshot,
  undoEdit,
  type SettingsHistory,
} from './history'

const base = (): Settings => ({ ...createDefaultSettings(), bpm: 100 })

/** Record edits to these tempos, `gap` ms apart, from `start`. */
function edits(start: Settings, tempos: number[], gap = COALESCE_MS * 2): { history: SettingsHistory; last: Settings } {
  let history = EMPTY_HISTORY
  let last = start
  tempos.forEach((bpm, i) => {
    const next = withBpm(last, bpm)
    history = recordEdit(history, last, next, 1000 + i * gap)
    last = next
  })
  return { history, last }
}

describe('recordEdit', () => {
  it('keeps the settings before each edit', () => {
    const start = base()
    const { history } = edits(start, [110, 120])
    expect(history.past.map((s) => s.bpm)).toEqual([100, 110])
    expect(history.future).toEqual([])
  })

  it('makes one step of edits that follow each other closely (a drag, a held button)', () => {
    const { history } = edits(base(), [101, 102, 103, 104], COALESCE_MS / 2)
    expect(history.past.map((s) => s.bpm)).toEqual([100])
  })

  it('records nothing for an unchanged result, nor for selecting or picking sections', () => {
    const start = { ...base(), sections: [createSection(), createSection()] }
    const selected = { ...start, selected: { section: start.sections[1].id, part: start.sections[1].parts[0].id } }
    const picked = { ...selected, loopSections: [start.sections[1].id] }
    expect(recordEdit(EMPTY_HISTORY, start, { ...start }, 0)).toBe(EMPTY_HISTORY)
    expect(recordEdit(EMPTY_HISTORY, start, selected, 0)).toBe(EMPTY_HISTORY)
    expect(recordEdit(EMPTY_HISTORY, selected, picked, 0)).toBe(EMPTY_HISTORY)
  })

  it(`keeps at most ${MAX_UNDO_STEPS} steps, dropping the oldest`, () => {
    const tempos = Array.from({ length: MAX_UNDO_STEPS + 5 }, (_, i) => 101 + i)
    const { history } = edits(base(), tempos)
    expect(history.past).toHaveLength(MAX_UNDO_STEPS)
    expect(history.past[0].bpm).toBe(105)
  })
})

describe('undo and redo', () => {
  it('step back and forward through the edits', () => {
    const { history, last } = edits(base(), [110, 120])
    const back = undoEdit(history, last)
    expect(back?.settings.bpm).toBe(110)
    const back2 = undoEdit(back!.history, back!.settings)
    expect(back2?.settings.bpm).toBe(100)
    expect(undoEdit(back2!.history, back2!.settings)).toBeNull()

    const forward = redoEdit(back2!.history, back2!.settings)
    expect(forward?.settings.bpm).toBe(110)
    const forward2 = redoEdit(forward!.history, forward!.settings)
    expect(forward2?.settings.bpm).toBe(120)
    expect(redoEdit(forward2!.history, forward2!.settings)).toBeNull()
  })

  it('drops the redo steps on a new edit', () => {
    const { history, last } = edits(base(), [110, 120])
    const back = undoEdit(history, last)!
    const edited = withBpm(back.settings, 90)
    const after = recordEdit(back.history, back.settings, edited, 1_000_000)
    expect(after.future).toEqual([])
    expect(redoEdit(after, edited)).toBeNull()
    expect(undoEdit(after, edited)?.settings.bpm).toBe(110)
  })

  it('never joins the first edit after an undo to an older step', () => {
    const { history, last } = edits(base(), [110])
    const back = undoEdit(history, last)!
    // Right after the undo, well within COALESCE_MS of the last edit.
    const after = recordEdit(back.history, back.settings, withBpm(back.settings, 130), 1000 + 1)
    expect(after.past.map((s) => s.bpm)).toEqual([100])
  })

  it('restores a snapshot but keeps the current selection and picks', () => {
    const current = { ...base(), sections: [createSection(), createSection()] }
    const picked = {
      ...current,
      selected: { section: current.sections[1].id, part: current.sections[1].parts[0].id },
      loopSections: [current.sections[1].id],
    }
    const snapshot = { ...current, bpm: 140 }
    const restored = restoreSnapshot(picked, snapshot)
    expect(restored.bpm).toBe(140)
    expect(restored.selected).toEqual(picked.selected)
    expect(restored.loopSections).toEqual(picked.loopSections)
  })
})
