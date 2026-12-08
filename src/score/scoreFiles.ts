// Imported song files, kept for the Score tab in IndexedDB (the app database, store 'scores'; see state/db.ts).
// Records are keyed by the file's content id (ScoreLink.id), so the same file imported twice is stored once.

import type { ScoreFormat, ScoreLink, Section, Settings } from '../core/types'
import { openDb, withStore } from '../state/db'

/** A stored score without its bytes. */
export interface ScoreFileMeta {
  id: string
  name: string
  fileName: string
  format: ScoreFormat
  size: number
  createdAt: number
}

interface StoredScore extends ScoreFileMeta {
  /** The file itself; a Blob, which browsers read lazily, so listing the store stays cheap. */
  data: Blob
}

/** Store a song file under its content id (replacing an older copy of the same file). */
export async function saveScore(link: ScoreLink, bytes: Uint8Array): Promise<void> {
  const record: StoredScore = {
    ...link,
    size: bytes.byteLength,
    createdAt: Date.now(),
    data: new Blob([bytes as Uint8Array<ArrayBuffer>]),
  }
  await withStore('scores', 'readwrite', (store) => {
    store.put(record)
    return () => undefined
  })
}

/** The bytes of a stored score, or null when it is not stored (or storage is unavailable). */
export async function getScoreData(id: string): Promise<Uint8Array | null> {
  try {
    await openDb()
  } catch {
    return null
  }
  const blob = await withStore('scores', 'readonly', (store) => {
    const request = store.get(id)
    return () => (request.result as StoredScore | undefined)?.data ?? null
  })
  return blob ? new Uint8Array(await blob.arrayBuffer()) : null
}

/** Every stored score, oldest first; [] when storage is unavailable. */
export async function listScores(): Promise<ScoreFileMeta[]> {
  try {
    await openDb()
  } catch {
    return []
  }
  return withStore('scores', 'readonly', (store) => {
    const scores: ScoreFileMeta[] = []
    const request = store.openCursor()
    request.onsuccess = () => {
      const cursor = request.result
      if (!cursor) return
      const { id, name, fileName, format, size, createdAt } = cursor.value as StoredScore
      scores.push({ id, name, fileName, format, size, createdAt })
      cursor.continue()
    }
    return () => scores.sort((a, b) => a.createdAt - b.createdAt)
  })
}

export async function deleteScores(ids: readonly string[]): Promise<void> {
  if (ids.length === 0) return
  await withStore('scores', 'readwrite', (store) => {
    for (const id of ids) store.delete(id)
    return () => undefined
  })
}

/** Score ids that settings refer to: the linked score and every section's range. */
export function referencedScores(settings: Pick<Settings, 'score' | 'sections'>): Set<string> {
  const ids = new Set<string>()
  if (settings.score) ids.add(settings.score.id)
  for (const section of settings.sections as readonly Section[]) if (section.scoreRange) ids.add(section.scoreRange.score)
  return ids
}

/**
 * Delete the stored scores that neither `settings` nor any preset refers to (the program was replaced and no preset
 * keeps it). Run once at startup: within a session undo may still bring a score back. Failures are ignored.
 */
export async function deleteUnusedScores(settings: Settings, presets: readonly { settings: Settings }[]): Promise<void> {
  try {
    const used = referencedScores(settings)
    for (const preset of presets) for (const id of referencedScores(preset.settings)) used.add(id)
    const stored = await listScores()
    await deleteScores(stored.filter((score) => !used.has(score.id)).map((score) => score.id))
  } catch {
    // Storage unavailable or busy: try again next start.
  }
}
