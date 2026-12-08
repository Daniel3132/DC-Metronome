import { describe, expect, it } from 'vitest'
import { createDefaultSettings, createSection } from '../core/settings'
import { referencedScores } from './scoreFiles'

describe('referencedScores', () => {
  it('collects the linked score and the score of every section range', () => {
    const settings = {
      ...createDefaultSettings(),
      score: { id: 'linked', name: 'Song', fileName: 'song.gp', format: 'guitarpro' as const },
      sections: [
        { ...createSection(), scoreRange: { score: 'linked', start: 0, bars: 4 } },
        { ...createSection(), scoreRange: { score: 'older', start: 4, bars: 2 } },
        createSection(),
      ],
    }
    expect([...referencedScores(settings)].sort()).toEqual(['linked', 'older'])
    expect(referencedScores(createDefaultSettings()).size).toBe(0)
  })
})
