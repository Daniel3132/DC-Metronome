import { describe, expect, it } from 'vitest'
import {
  acceptsState, applyPresence, barMs, bestOffset, cleanName, clockSample, compareRevision, coreKey, fallbackName, nextBarTime, parseMessage,
  lockRoomFields, parseRoomCode, playKey, presenceList, roomCore, settingsForRoom, shouldReschedule, stableJson, validCore, withRoomCore,
  type PresenceMeta, type RoomCore,
} from './room'
import { createDefaultSettings, createSection, playbackSettings, selectSection } from '../core/settings'

const core: RoomCore = {
  bpm: 120,
  tempoPercent: 100,
  rhythm: { beatsPerBar: 4, beatUnit: 4, beats: ['accent', 'normal', 'normal', 'normal'], subdivision: 'quarter' },
  sections: [],
  selected: null,
  loopSections: [],
  program: { enabled: false, loop: true, countIn: false },
}

/** A host with a two-section program. */
function hostSettings() {
  const sections = [
    createSection({ name: 'Verse', beatsPerBar: 3, beatUnit: 4, bars: 4, tempo: 90 }),
    createSection({ name: 'Chorus', beatsPerBar: 7, beatUnit: 8, bars: 2, repeats: 2 }),
  ]
  return { ...createDefaultSettings(), sections, program: { enabled: true, loop: false, countIn: true } }
}

const state = {
  kind: 'state', actor: 'a', revision: 3, writer: 'a', source: 'a', host: 'h', core, playing: true, startsAt: 1_000,
}

describe('barMs / nextBarTime', () => {
  it('measures a 4/4 bar at 120 BPM as 2 s, and 6/8 at the same tempo as 1.5 s', () => {
    expect(barMs(core)).toBe(2000)
    expect(barMs({ ...core, rhythm: { ...core.rhythm, beatsPerBar: 6, beatUnit: 8, beats: Array(6).fill('normal') } })).toBe(1500)
  })

  it('applies the tempo percentage', () => {
    expect(barMs({ ...core, tempoPercent: 50 })).toBe(4000)
  })

  it('keeps a future start and moves a past one to the next bar line', () => {
    expect(nextBarTime(5000, core, 1000)).toBe(5000)
    expect(nextBarTime(1000, core, 1000)).toBe(3000)
    expect(nextBarTime(1000, core, 4500)).toBe(5000)
    expect(nextBarTime(1000, core, 5000)).toBe(7000)
  })
})

describe('compareRevision', () => {
  it('orders by revision, then by writer so concurrent edits converge', () => {
    expect(compareRevision({ revision: 2, writer: 'a' }, { revision: 1, writer: 'z' })).toBeGreaterThan(0)
    expect(compareRevision({ revision: 2, writer: 'b' }, { revision: 2, writer: 'a' })).toBeGreaterThan(0)
    expect(compareRevision({ revision: 2, writer: 'a' }, { revision: 2, writer: 'a' })).toBe(0)
  })
})

describe('clock estimate', () => {
  it('takes the remote time as read halfway through the round trip', () => {
    expect(clockSample(1000, 5050, 1100)).toEqual({ offset: 4000, rtt: 100, at: 1100 })
  })

  it('uses the sample with the fastest round trip', () => {
    expect(bestOffset([])).toBeNull()
    expect(bestOffset([
      { offset: 90, rtt: 300, at: 1 },
      { offset: 12, rtt: 40, at: 2 },
      { offset: 60, rtt: 120, at: 3 },
    ])).toBe(12)
  })

  it('ignores samples older than five minutes when given the time', () => {
    const now = 10 * 60_000
    const samples = [
      { offset: 12, rtt: 40, at: now - 6 * 60_000 },
      { offset: 60, rtt: 120, at: now - 1000 },
    ]
    expect(bestOffset(samples, now)).toBe(60)
    expect(bestOffset(samples.slice(0, 1), now)).toBeNull()
  })
})

describe('shouldReschedule', () => {
  const now = 100_000
  it('moves a start that has not sounded yet to a better estimate', () => {
    expect(shouldReschedule(now + 1500, now + 1530, now)).toBe(true)
    expect(shouldReschedule(now + 1500, now + 1470, now)).toBe(true)
  })

  it('leaves it alone when the change is negligible, or the start is about to sound or under way', () => {
    expect(shouldReschedule(now + 1500, now + 1501, now)).toBe(false)
    expect(shouldReschedule(now + 100, now + 140, now)).toBe(false)
    expect(shouldReschedule(now - 500, now - 460, now)).toBe(false)
    expect(shouldReschedule(now + 1500, now + 100, now)).toBe(false)
    expect(shouldReschedule(null, now + 1500, now)).toBe(false)
    expect(shouldReschedule(now + 1500, null, now)).toBe(false)
  })

  it('never moves a start further than a start can be ahead', () => {
    expect(shouldReschedule(now + 1800, now + 5000, now)).toBe(false)
  })
})

describe('parseRoomCode', () => {
  it('accepts a code with stray case, spaces or dashes', () => {
    expect(parseRoomCode('  0123456789ABCDEF ')).toBe('0123456789abcdef')
    expect(parseRoomCode('01234567-89abcdef')).toBe('0123456789abcdef')
  })

  it('extracts the code from a pasted invite link', () => {
    expect(parseRoomCode('https://example.com/?theme=x&room=0123456789abcdef')).toBe('0123456789abcdef')
  })

  it('rejects anything else', () => {
    expect(parseRoomCode('')).toBeNull()
    expect(parseRoomCode('0123456789abcde')).toBeNull()
    expect(parseRoomCode('0123456789abcdeg')).toBeNull()
    expect(parseRoomCode('https://example.com/?room=nope')).toBeNull()
  })
})

describe('validCore', () => {
  it('accepts a valid core and rejects out-of-range or inconsistent ones', () => {
    expect(validCore(core)).toBe(true)
    expect(validCore({ ...core, bpm: 301 })).toBe(false)
    expect(validCore({ ...core, bpm: 120.5 })).toBe(false)
    expect(validCore({ ...core, rhythm: { ...core.rhythm, beatsPerBar: 3 } })).toBe(false)
    expect(validCore({ ...core, rhythm: { ...core.rhythm, subdivision: 'bogus' } })).toBe(false)
    expect(validCore(null)).toBe(false)
  })
})

describe('parseMessage', () => {
  it('accepts well-formed state, probe and reply messages', () => {
    expect(parseMessage(state)).not.toBeNull()
    expect(parseMessage({ ...state, playing: false, startsAt: null })).not.toBeNull()
    expect(parseMessage({ kind: 'request-state', actor: 'b' })).not.toBeNull()
    expect(parseMessage({ kind: 'close', actor: 'h' })).not.toBeNull()
    expect(parseMessage({ kind: 'clock-probe', actor: 'b', probeId: 'p', sentAt: 1 })).not.toBeNull()
    expect(parseMessage({ kind: 'clock-reply', actor: 'b', probeId: 'p', sentAt: 1, remoteTime: 2 })).not.toBeNull()
  })

  it('accepts a start far from the local clock (devices may be skewed)', () => {
    expect(parseMessage({ ...state, startsAt: Date.now() + 10 * 60_000 })).not.toBeNull()
  })

  it('rejects malformed frames', () => {
    expect(parseMessage(null)).toBeNull()
    expect(parseMessage({ kind: 'hello', actor: 'b' })).toBeNull()
    expect(parseMessage({ kind: 'request-state' })).toBeNull()
    expect(parseMessage({ ...state, revision: 0 })).toBeNull()
    expect(parseMessage({ ...state, revision: 1.5 })).toBeNull()
    expect(parseMessage({ ...state, writer: undefined })).toBeNull()
    expect(parseMessage({ ...state, source: '' })).toBeNull()
    expect(parseMessage({ ...state, host: undefined })).toBeNull()
    expect(parseMessage({ ...state, startsAt: null })).toBeNull()
    expect(parseMessage({ ...state, startsAt: Number.NaN })).toBeNull()
    expect(parseMessage({ ...state, core: { ...core, tempoPercent: 10 } })).toBeNull()
    expect(parseMessage({ kind: 'clock-reply', actor: 'b', probeId: 'p', sentAt: 1 })).toBeNull()
  })
})

describe('names', () => {
  it('cleans display names', () => {
    expect(cleanName('  Ana   María  ')).toBe('Ana María')
    expect(cleanName('x'.repeat(40))).toHaveLength(24)
    expect(cleanName(42)).toBe('')
  })

  it('names a peer without a name after its id', () => {
    expect(fallbackName('3f2a9c-...')).toBe('Guest 3F2A')
  })
})

describe('presence', () => {
  it('applies a full state, then joins and leaves matched by phx_ref', () => {
    const presence = new Map<string, PresenceMeta[]>()
    applyPresence(presence, 'presence_state', { a: { metas: [{ phx_ref: '1', name: 'Ana' }] }, b: { metas: [{ phx_ref: '2' }] } })
    expect(presenceList(presence)).toEqual([{ actor: 'a', name: 'Ana' }, { actor: 'b', name: fallbackName('b') }])

    // Renaming re-tracks: the new meta joins before the old one leaves; the newest wins meanwhile.
    applyPresence(presence, 'presence_diff', { joins: { a: { metas: [{ phx_ref: '3', name: 'Ana B' }] } }, leaves: {} })
    expect(presenceList(presence)[0]).toEqual({ actor: 'a', name: 'Ana B' })
    applyPresence(presence, 'presence_diff', { joins: {}, leaves: { a: { metas: [{ phx_ref: '1' }] }, b: { metas: [{ phx_ref: '2' }] } } })
    expect(presenceList(presence)).toEqual([{ actor: 'a', name: 'Ana B' }])
  })

  it('ignores malformed payloads', () => {
    const presence = new Map<string, PresenceMeta[]>()
    applyPresence(presence, 'presence_state', null)
    applyPresence(presence, 'presence_state', { a: { metas: 'nope' } })
    expect(presenceList(presence)).toEqual([])
  })
})

describe('core key order (Supabase re-sorts JSON keys)', () => {
  // The relay sorts object keys alphabetically (seen in a live test); deeply nested sections too.
  const relayed = JSON.parse(stableJson(roomCore(hostSettings())))

  it('compares cores regardless of key order, sections included', () => {
    const original = roomCore(hostSettings())
    const fromRelay = JSON.parse(stableJson({ ...original, sections: original.sections }))
    expect(JSON.stringify(fromRelay)).not.toBe(JSON.stringify(original))
    expect(coreKey(fromRelay)).toBe(coreKey(original))
  })

  it('stableJson ignores key order and undefined values', () => {
    expect(stableJson({ b: 1, a: [{ d: 2, c: undefined, e: null }] })).toBe(stableJson({ a: [{ e: null, d: 2 }], b: 1 }))
  })

  it('parseMessage accepts a relayed program core', () => {
    expect(parseMessage({ ...state, core: relayed })?.core).toEqual(relayed)
  })
})

describe('program sharing', () => {
  it('a guest ends up playing exactly what the host plays', () => {
    const host = selectSection(hostSettings(), 1)
    const guest = withRoomCore(createDefaultSettings(), roomCore(host))
    expect(playbackSettings(guest)).toEqual(playbackSettings(host))
  })

  it("a host's signature change reaches what every device plays", () => {
    const host = hostSettings()
    const edited = { ...host, sections: host.sections.map((s, i) => (i === 0 ? { ...s, parts: s.parts.map((p) => ({ ...p, beatsPerBar: 5 })) } : s)) }
    // The guest's engine plays its own settings with the room core overlaid (useMetronome → settingsForRoom).
    const played = playbackSettings(settingsForRoom(createDefaultSettings(), { ...roomCore(edited), playing: true, startsAt: 0 }))
    expect(played.sections.find((step) => step.origin?.section === 0)?.beatsPerBar).toBe(5)
    // Free rhythm too.
    const free = { ...createDefaultSettings(), current: { ...createDefaultSettings().current, beatsPerBar: 7 } }
    const playedFree = playbackSettings(settingsForRoom(createDefaultSettings(), { ...roomCore(free), playing: true, startsAt: 0 }))
    expect(playedFree.sections[0].beatsPerBar).toBe(7)
  })

  it('the engine plays the room program, trainers off', () => {
    const host = hostSettings()
    const guestOwn = { ...createDefaultSettings(), practice: { ...createDefaultSettings().practice, enabled: true } }
    const played = settingsForRoom(guestOwn, { ...roomCore(host), playing: true, startsAt: 0 })
    expect(played.sections).toEqual(host.sections)
    expect(played.program).toEqual(host.program)
    expect(played.practice.enabled).toBe(false)
  })

  it('validates the shared program structure', () => {
    const good = roomCore(hostSettings())
    expect(validCore(good)).toBe(true)
    expect(validCore({ ...good, sections: 'nope' })).toBe(false)
    expect(validCore({ ...good, sections: [{ id: 'x', parts: [] }] })).toBe(false)
    expect(validCore({ ...good, selected: { section: 1 } })).toBe(false)
    expect(validCore({ ...good, program: { enabled: 'yes', loop: true, countIn: false } })).toBe(false)
  })

  it('restarts the room only for changes to what plays', () => {
    const host = hostSettings()
    const programOff = { ...host, program: { enabled: false, loop: true, countIn: false } }
    // Program off: selecting a section only chooses what is edited.
    expect(playKey(roomCore(selectSection(programOff, 1)))).toBe(playKey(roomCore(programOff)))
    // Program on: the selection is where the program starts.
    const on = roomCore(host)
    expect(playKey(roomCore(selectSection(host, 1)))).not.toBe(playKey(on))
    // Any tempo change restarts.
    expect(playKey({ ...on, bpm: on.bpm + 1 })).not.toBe(playKey(on))
  })
})

describe('host-only room state', () => {
  const shared = { revision: 4, writer: 'h', host: 'h' }

  it('takes newer states written by the host', () => {
    expect(acceptsState({ revision: 5, writer: 'h', host: 'h' }, shared)).toBe(true)
    expect(acceptsState({ revision: 4, writer: 'h', host: 'h' }, shared)).toBe(false)
  })

  it('ignores states written by anyone but the host', () => {
    expect(acceptsState({ revision: 9, writer: 'g', host: 'h' }, shared)).toBe(false)
    expect(acceptsState({ revision: 9, writer: 'g', host: 'g' }, shared)).toBe(false)
    expect(acceptsState({ revision: 9, writer: 'h', host: '' }, shared)).toBe(false)
  })

  it('lets a joining guest (or a reloaded host) learn the room from any copy of the host state', () => {
    const fresh = { revision: 0, writer: '', host: '' }
    expect(acceptsState({ revision: 4, writer: 'h', host: 'h' }, fresh)).toBe(true)
  })
})

describe('lockRoomFields (guest edits)', () => {
  const prev = createDefaultSettings()

  it('undoes changes to the program', () => {
    const next = { ...prev, sections: [], program: { ...prev.program, enabled: !prev.program.enabled } }
    const result = lockRoomFields(prev, next)
    expect(result.locked).toBe(true)
    expect(result.settings.sections).toBe(prev.sections)
    expect(result.settings.program).toBe(prev.program)
  })

  it('undoes changes to the tempo and rhythm', () => {
    const next = { ...prev, bpm: prev.bpm + 10, current: { ...prev.current, beats: prev.current.beats.map(() => 'mute' as const) } }
    const result = lockRoomFields(prev, next)
    expect(result.locked).toBe(true)
    expect(result.settings.bpm).toBe(prev.bpm)
    expect(result.settings.current).toEqual(prev.current)
  })

  it('keeps personal settings', () => {
    const next = { ...prev, mixer: { ...prev.mixer, muted: !prev.mixer.muted } }
    const result = lockRoomFields(prev, next)
    expect(result.locked).toBe(false)
    expect(result.settings).toBe(next)
  })

  it('keeps the personal part of a mixed change and undoes the rest', () => {
    const next = { ...prev, tempoPercent: 80, mixer: { ...prev.mixer, muted: !prev.mixer.muted } }
    const result = lockRoomFields(prev, next)
    expect(result.locked).toBe(true)
    expect(result.settings.tempoPercent).toBe(prev.tempoPercent)
    expect(result.settings.mixer.muted).toBe(!prev.mixer.muted)
  })
})
