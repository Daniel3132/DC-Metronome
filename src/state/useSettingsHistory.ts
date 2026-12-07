import { useCallback, useEffect, useRef } from 'react'
import type { Settings } from '../core/types'
import { EMPTY_HISTORY, recordEdit, redoEdit, restoreSnapshot, undoEdit } from './history'
import type { SettingsUpdater } from './useSettings'

export interface SettingsHistoryControls {
  /** `update` that records the change as an undo step: give it to everything the user edits with. */
  update: SettingsUpdater
  /** Step back; false when there is nothing to undo. */
  undo: () => boolean
  /** Step forward again; false when there is nothing to redo. */
  redo: () => boolean
}

/**
 * Undo and redo of the user's edits (see history.ts). Only changes made through the returned `update` are recorded:
 * state applied by a room, or by undo and redo themselves, is not. A change is recorded once it is committed, so an
 * updater that React calls twice (StrictMode) still makes one step. Undo and redo go through `update` too, so a room
 * guest's lock still applies to them.
 */
export function useSettingsHistory(settings: Settings, update: SettingsUpdater): SettingsHistoryControls {
  const history = useRef(EMPTY_HISTORY)
  // The settings last committed, and whether the user changed them since (the next commit is then recorded).
  const committed = useRef(settings)
  const edited = useRef(false)

  useEffect(() => {
    if (edited.current) {
      edited.current = false
      history.current = recordEdit(history.current, committed.current, settings, Date.now())
    }
    committed.current = settings
  }, [settings])

  const recordingUpdate = useCallback<SettingsUpdater>(
    (fn) => {
      edited.current = true
      update(fn)
    },
    [update],
  )

  const undo = useCallback(() => {
    const move = undoEdit(history.current, committed.current)
    if (move === null) return false
    history.current = move.history
    edited.current = false
    update((prev) => restoreSnapshot(prev, move.settings))
    return true
  }, [update])

  const redo = useCallback(() => {
    const move = redoEdit(history.current, committed.current)
    if (move === null) return false
    history.current = move.history
    edited.current = false
    update((prev) => restoreSnapshot(prev, move.settings))
    return true
  }, [update])

  return { update: recordingUpdate, undo, redo }
}
