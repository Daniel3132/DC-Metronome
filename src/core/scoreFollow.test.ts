import { describe, expect, it } from 'vitest'
import { followIndex, masterBarAt } from './scoreFollow'
import { createSection } from './settings'
import type { Section } from './types'

/** "Verse": 2 bars of 4/4 then 1 bar of 3/4, played twice, from bar 10 of score "song". */
function verse(): Section {
  return {
    ...createSection({ name: 'Verse', parts: [{ beatsPerBar: 4, bars: 2 }, { beatsPerBar: 3, bars: 1 }], repeats: 2 }),
    scoreRange: { score: 'song', start: 10, bars: 3 },
  }
}

const pulse = (sectionId: string | null, sectionBar: number, countIn = false) => ({ sectionId, sectionBar, countIn })

describe('followIndex', () => {
  it('maps the bar of the section to its bar in the score, the same bars on every repeat', () => {
    const section = verse()
    const at = (bar: number) => followIndex(pulse(section.id, bar), [section], 'song')
    expect([0, 1, 2, 3, 4, 5].map(at)).toEqual([10, 11, 12, 10, 11, 12])
  })

  it('stays on the last bar of the range for bars added to the section by hand', () => {
    const section = { ...verse(), repeats: 1 }
    const longer = { ...section, parts: [...section.parts, { ...section.parts[0], id: 'more', bars: 2 }] }
    expect([2, 3, 4].map((bar) => followIndex(pulse(longer.id, bar), [longer], 'song'))).toEqual([12, 12, 12])
  })

  it('shows the first bar of the section during its count-in', () => {
    const section = verse()
    expect(followIndex(pulse(section.id, 0, true), [section], 'song')).toBe(10)
  })

  it('is null for the free rhythm, sections without a range and other scores', () => {
    const section = verse()
    const plain = createSection()
    expect(followIndex(pulse(null, 0), [section], 'song')).toBeNull()
    expect(followIndex(pulse(plain.id, 0), [section, plain], 'song')).toBeNull()
    expect(followIndex(pulse(section.id, 0), [section], 'other')).toBeNull()
    expect(followIndex(pulse('gone', 0), [section], 'song')).toBeNull()
  })
})

describe('masterBarAt', () => {
  it('reads the play order (repeats written out), clamped to its ends', () => {
    // Bars 0–1 repeated, then bar 2.
    const order = [0, 1, 0, 1, 2]
    expect([0, 2, 3, 4, 9, -1].map((i) => masterBarAt(order, i))).toEqual([0, 0, 1, 2, 2, 0])
    expect(masterBarAt([], 0)).toBeNull()
  })
})
