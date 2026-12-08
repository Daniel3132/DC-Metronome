// Which bar of an imported score the metronome is playing, for the Score tab's "follow" highlight.

import { sectionPassBars } from './settings'
import type { PulseEvent, Section } from './types'

/**
 * The bar of score `scoreId` that `pulse` plays, as an index into the score's play order; null when the pulse is not
 * in a section imported from that score (the free rhythm, a section added by hand, another score). Every repeat of a
 * section shows the same bars (a section's range is one pass); bars added to a section past its range stay on its last
 * bar. A count-in shows the bar it leads into.
 */
export function followIndex(
  pulse: Pick<PulseEvent, 'sectionId' | 'sectionBar' | 'countIn'>,
  sections: readonly Section[],
  scoreId: string,
): number | null {
  if (pulse.sectionId === null) return null
  const section = sections.find((s) => s.id === pulse.sectionId)
  const range = section?.scoreRange
  if (!section || !range || range.score !== scoreId) return null
  const bar = pulse.countIn ? 0 : pulse.sectionBar % sectionPassBars(section)
  return range.start + Math.min(bar, range.bars - 1)
}

/** The master bar (as written in the file) at play-order position `index`; clamped to the play order, null if empty. */
export function masterBarAt(order: readonly number[], index: number): number | null {
  if (order.length === 0) return null
  return order[Math.min(Math.max(0, Math.round(index)), order.length - 1)]
}
