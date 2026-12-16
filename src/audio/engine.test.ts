import { describe, expect, it } from 'vitest'
import { contextTimeAt, type ClockReading } from './engine'

/** A context at 10 s with 20 ms output latency; the wall clock reads 1_000_000 ms, performance.now() 5000 ms. */
const base: ClockReading = { currentTime: 10, latency: 0.02, stamp: null, perfNow: 5000, dateNow: 1_000_000 }

describe('contextTimeAt', () => {
  it('without an output timestamp, maps from currentTime minus the output latency', () => {
    expect(contextTimeAt(1_001_000, base)).toBeCloseTo(10.98, 9)
  })

  it('uses the output timestamp when it agrees with currentTime', () => {
    // Heard now: 9.975 + (5000 - 4990) / 1000 = 9.985 s, 5 ms off the coarse 9.98 s (currentTime is one block stale).
    const reading = { ...base, stamp: { contextTime: 9.975, performanceTime: 4990 } }
    expect(contextTimeAt(1_001_000, reading)).toBeCloseTo(10.985, 9)
  })

  it('falls back on zero stamps (before the first render) or a stamp that disagrees', () => {
    expect(contextTimeAt(1_001_000, { ...base, stamp: { contextTime: 0, performanceTime: 0 } })).toBeCloseTo(10.98, 9)
    expect(contextTimeAt(1_001_000, { ...base, stamp: { contextTime: 3, performanceTime: 4990 } })).toBeCloseTo(10.98, 9)
    expect(contextTimeAt(1_001_000, { ...base, stamp: {} })).toBeCloseTo(10.98, 9)
  })

  it('maps past starts too (a late joiner)', () => {
    expect(contextTimeAt(999_000, base)).toBeCloseTo(8.98, 9)
  })
})
