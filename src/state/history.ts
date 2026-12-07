import { stableJson } from '../core/stableJson'
import type { Settings } from '../core/types'

/** Edits closer together than this (ms) make one undo step: a slider drag, a held ± button, typing a name. */
export const COALESCE_MS = 800
/** Undo steps kept; the oldest go first. */
export const MAX_UNDO_STEPS = 100

/** Undo and redo stacks of settings snapshots. Immutable: every function returns a new history. */
export interface SettingsHistory {
  /** The settings before each step, oldest first. */
  readonly past: readonly Settings[]
  /** The settings of the steps undone, the next redo last. */
  readonly future: readonly Settings[]
  /** When the last edit was recorded (ms); an edit sooner than COALESCE_MS after it joins its step. */
  readonly lastAt: number
}

export const EMPTY_HISTORY: SettingsHistory = { past: [], future: [], lastAt: Number.NEGATIVE_INFINITY }

/** Undo or redo: the history after the move and the settings to apply (see restoreSnapshot). */
export interface HistoryMove {
  history: SettingsHistory
  settings: Settings
}

/** What an undo step is about: everything but the selection and the "play only" picks, which are not edits. */
function editKey(settings: Settings): string {
  return stableJson({ ...settings, selected: undefined, loopSections: undefined })
}

/**
 * Record a user edit from `prev` to `next` at time `now` (ms). Selecting or picking sections records nothing; an edit
 * sooner than COALESCE_MS after the previous one extends that step. Any edit drops the redo stack.
 */
export function recordEdit(history: SettingsHistory, prev: Settings, next: Settings, now: number): SettingsHistory {
  if (prev === next || editKey(prev) === editKey(next)) return history
  if (history.past.length > 0 && now - history.lastAt < COALESCE_MS) return { ...history, future: [], lastAt: now }
  return { past: [...history.past, prev].slice(-MAX_UNDO_STEPS), future: [], lastAt: now }
}

/** Step back from `current`: the settings before the last step, or null when there is nothing to undo. */
export function undoEdit(history: SettingsHistory, current: Settings): HistoryMove | null {
  const previous = history.past[history.past.length - 1]
  if (previous === undefined) return null
  return {
    history: {
      past: history.past.slice(0, -1),
      future: [...history.future, current],
      lastAt: Number.NEGATIVE_INFINITY,
    },
    settings: previous,
  }
}

/** Step forward from `current` again: the settings of the last step undone, or null when there is none. */
export function redoEdit(history: SettingsHistory, current: Settings): HistoryMove | null {
  const next = history.future[history.future.length - 1]
  if (next === undefined) return null
  return {
    history: {
      past: [...history.past, current].slice(-MAX_UNDO_STEPS),
      future: history.future.slice(0, -1),
      lastAt: Number.NEGATIVE_INFINITY,
    },
    settings: next,
  }
}

/** A snapshot applied over the current settings: the selection and the picks stay as they are now. */
export function restoreSnapshot(current: Settings, snapshot: Settings): Settings {
  return { ...snapshot, selected: current.selected, loopSections: current.loopSections }
}
