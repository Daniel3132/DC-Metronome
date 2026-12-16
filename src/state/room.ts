import { useCallback, useEffect, useRef, useState } from 'react'
import { MAX_BPM, MAX_SECTIONS, MAX_TEMPO_PERCENT, MIN_BPM, MIN_TEMPO_PERCENT } from '../core/constants'
import { effectiveBpm } from '../core/settings'
import { stableJson } from '../core/stableJson'
import type { BeatLevel, BeatUnit, Part, PartRef, ProgramSettings, Rhythm, Section, Settings, SubdivisionId } from '../core/types'
import type { SettingsUpdater } from './useSettings'

/** Everything the host shares: what plays and in what order. Each device applies it with its own sounds and mixer. */
export interface RoomCore {
  bpm: number
  tempoPercent: number
  /** The free rhythm (plays outside program mode while no section is marked "play only"). */
  rhythm: Rhythm
  sections: Section[]
  /** Where the program starts (and what the host edits). */
  selected: PartRef | null
  /** Sections marked "play only these". */
  loopSections: string[]
  program: ProgramSettings
}

/** The room's shared state as this device plays it: `startsAt` is already on the local clock. */
export interface RoomPlayback extends RoomCore {
  playing: boolean
  startsAt: number | null
}

export interface RoomSnapshot {
  code: string
  status: 'connecting' | 'connected' | 'reconnecting'
  error: string | null
  inviteUrl: string
}

/**
 * A command for the local engine: stop, or play a performance that started at `startsAt` (local Date.now() ms; in
 * the past for a late joiner, who then comes in mid-song at the right section and beat). A new eventId: act again.
 */
export interface RoomTransport {
  playing: boolean
  startsAt: number | null
  eventId: string
}

/** Someone connected to the room (from Realtime presence). */
export interface RoomPeer {
  actor: string
  name: string
  isHost: boolean
  isYou: boolean
}

/**
 * Wire format. `actor` is always the sender. State messages also carry `writer` (who made this revision; revisions
 * are ordered by (revision, writer)), `source` (whose clock `startsAt` is in, so a state relayed by a third peer
 * still needs only one clock conversion) and `host` (the room's creator, the only one who may close it).
 */
export interface RoomMessage {
  kind: 'state' | 'request-state' | 'state-response' | 'clock-probe' | 'clock-reply' | 'close'
  actor: string
  revision?: number
  writer?: string
  host?: string
  core?: RoomCore
  playing?: boolean
  source?: string
  startsAt?: number | null
  probeId?: string
  sentAt?: number
  remoteTime?: number
}

interface SharedState {
  revision: number
  writer: string
  host: string
  core: RoomCore
  playing: boolean
  source: string
  /** In `source`'s clock. */
  sourceStartsAt: number | null
}

export interface ClockSample {
  /** Remote clock minus local clock (ms). */
  offset: number
  rtt: number
  at: number
}

export interface PresenceMeta {
  phx_ref?: string
  name?: unknown
}

const MESSAGE_KINDS: readonly RoomMessage['kind'][] = ['state', 'request-state', 'state-response', 'clock-probe', 'clock-reply', 'close']
const BEAT_UNITS: readonly BeatUnit[] = [2, 4, 8, 16]
const BEAT_LEVELS: readonly BeatLevel[] = ['accent', 'medium', 'normal', 'mute']
const SUBDIVISIONS: readonly SubdivisionId[] = [
  'quarter', 'eighths', 'triplets', 'sixteenths', 'quintuplets', 'sextuplets',
  'septuplets', 'thirty-seconds', 'swing', 'gallop', 'reverse-gallop', 'dotted',
]

/** Lead time of a start or a change while playing, so every device can schedule it (ms). */
const START_LEAD_MS = 1800
/** A start further ahead than this can only come from a wrong clock estimate: it is pulled in (ms). */
const MAX_START_AHEAD_MS = START_LEAD_MS + 1200
/** Until this close to its first click, a start can be moved to a better clock estimate without anyone hearing it (ms). */
const RESCHEDULE_MARGIN_MS = 250
/** A better clock estimate reschedules a start only when it moves it by at least this much (ms). */
const RESCHEDULE_MIN_MS = 2
/** Local edits are broadcast after this pause, so dragging a slider restarts the room once, not per step (ms). */
const EDIT_DEBOUNCE_MS = 250
/** A guest decides "room not found" when no peer answered within this time after joining (ms). */
const JOIN_WAIT_MS = 2500
/** A start from another device waits at most this long for a clock estimate of that device (ms). */
const CLOCK_WAIT_MS = 1500
const CLOCK_BURST = 5
const CLOCK_BURST_GAP_MS = 250
const CLOCK_INTERVAL_MS = 30_000
const CLOCK_SAMPLES_KEPT = 8
const CLOCK_SAMPLE_MAX_AGE_MS = 5 * 60_000
const PROBE_TIMEOUT_MS = 5000
/** Peers that did not write the current state answer a request after this random delay, unless the writer did. */
const FALLBACK_RESPONSE_MS = [400, 900] as const
export const MAX_NAME_LENGTH = 24
const RESTORE_KEY = 'dcmetronome:room-restore'
const HOST_KEY = 'dcmetronome:room-host'
const NAME_KEY = 'dcmetronome:room-name'

// --- Pure helpers (exported for tests) ---

function validRhythm(rhythm: Rhythm | undefined): boolean {
  return !!rhythm && Number.isInteger(rhythm.beatsPerBar) && rhythm.beatsPerBar >= 1 && rhythm.beatsPerBar <= 16 &&
    BEAT_UNITS.includes(rhythm.beatUnit) && Array.isArray(rhythm.beats) && rhythm.beats.length === rhythm.beatsPerBar &&
    rhythm.beats.every((beat) => BEAT_LEVELS.includes(beat)) && SUBDIVISIONS.includes(rhythm.subdivision)
}

/**
 * The shape of a shared core. Sections are only checked for their structure here: the guest applies them through
 * sanitizeSettings like any other settings change, which clamps every value.
 */
export function validCore(value: unknown): value is RoomCore {
  if (!value || typeof value !== 'object') return false
  const core = value as RoomCore
  const sectionsOk = Array.isArray(core.sections) && core.sections.length <= MAX_SECTIONS && core.sections.every((section) =>
    !!section && typeof section.id === 'string' && Array.isArray(section.parts) && section.parts.length > 0 &&
    section.parts.every((part) => !!part && typeof part.id === 'string' && validRhythm(part)))
  const selectedOk = core.selected === null ||
    (!!core.selected && typeof core.selected.section === 'string' && typeof core.selected.part === 'string')
  const program = core.program
  return Number.isInteger(core.bpm) && core.bpm >= MIN_BPM && core.bpm <= MAX_BPM && Number.isInteger(core.tempoPercent) &&
    core.tempoPercent >= MIN_TEMPO_PERCENT && core.tempoPercent <= MAX_TEMPO_PERCENT && validRhythm(core.rhythm) &&
    sectionsOk && selectedOk && Array.isArray(core.loopSections) && core.loopSections.every((id) => typeof id === 'string') &&
    !!program && typeof program.enabled === 'boolean' && typeof program.loop === 'boolean' && typeof program.countIn === 'boolean'
}

export function parseMessage(data: unknown): RoomMessage | null {
  if (!data || typeof data !== 'object') return null
  const message = data as RoomMessage
  if (!MESSAGE_KINDS.includes(message.kind) || typeof message.actor !== 'string' || !message.actor) return null
  if (message.kind === 'clock-probe' && (typeof message.probeId !== 'string' || !Number.isFinite(message.sentAt))) return null
  if (message.kind === 'clock-reply' && (typeof message.probeId !== 'string' || !Number.isFinite(message.sentAt) || !Number.isFinite(message.remoteTime))) return null
  if (message.kind === 'state' || message.kind === 'state-response') {
    if (!Number.isInteger(message.revision) || message.revision! < 1) return null
    if (typeof message.writer !== 'string' || typeof message.source !== 'string' || !message.writer || !message.source) return null
    if (typeof message.host !== 'string') return null
    if (!validCore(message.core) || typeof message.playing !== 'boolean') return null
    if (message.startsAt !== null && !Number.isFinite(message.startsAt)) return null
    if (message.playing && message.startsAt === null) return null
  }
  return message
}

// The relay re-sorts keys, so room states are only compared in this form.
export { stableJson }

/**
 * Whether a received room state replaces ours. Only the host writes room state, so a state counts only when its
 * writer is its host, and (once we know the room's host) only that host's. Newer revisions win; a host that reloaded
 * gets its own latest state back from a guest the same way.
 */
export function acceptsState(
  incoming: { revision: number; writer: string; host: string },
  current: { revision: number; writer: string; host: string },
): boolean {
  if (!incoming.host || incoming.writer !== incoming.host) return false
  if (current.host && incoming.host !== current.host) return false
  return compareRevision(incoming, current) > 0
}

/** The settings a room shares. Guests cannot change them; everything else (sounds, mixer, voice …) stays theirs. */
export const ROOM_FIELDS = [
  'bpm', 'tempoPercent', 'current', 'selected', 'loopSections', 'sections', 'program',
] as const satisfies readonly (keyof Settings)[]

/** `next` with the room's fields put back from `prev`; `locked` tells whether that undid anything. */
export function lockRoomFields(prev: Settings, next: Settings): { settings: Settings; locked: boolean } {
  let locked = false
  const settings = { ...next }
  for (const field of ROOM_FIELDS) {
    if (JSON.stringify(next[field]) !== JSON.stringify(prev[field])) locked = true
    ;(settings as Record<string, unknown>)[field] = prev[field]
  }
  return { settings: locked ? settings : next, locked }
}

/** Comparison key of a core, independent of how its JSON keys were ordered on the wire. */
export function coreKey(core: RoomCore): string {
  return stableJson(core)
}

/**
 * Comparison key of what a core makes the devices *play*: the selection only matters as the program's start (its
 * section, in program mode without "play only" marks). A change that leaves this key alone needs no restart.
 */
export function playKey(core: RoomCore): string {
  const startsAtSelection = core.program.enabled && core.loopSections.length === 0
  return stableJson({ ...core, selected: startsAtSelection ? core.selected?.section ?? null : null })
}

/** Length of one bar of `core` (ms). */
export function barMs(core: RoomCore): number {
  return (60_000 * 4 * core.rhythm.beatsPerBar) / (effectiveBpm(core.bpm, core.tempoPercent) * core.rhythm.beatUnit)
}

/** The first bar line of a performance started at `startedAt` that is still ahead of `now` (or `startedAt` itself). */
export function nextBarTime(startedAt: number, core: RoomCore, now = Date.now()): number {
  if (startedAt > now) return startedAt
  const bar = barMs(core)
  return startedAt + (Math.floor((now - startedAt) / bar) + 1) * bar
}

export function compareRevision(a: { revision: number; writer: string }, b: { revision: number; writer: string }): number {
  return a.revision - b.revision || a.writer.localeCompare(b.writer)
}

/** NTP-style estimate from one probe: the remote time is assumed to be read halfway through the round trip. */
export function clockSample(sentAt: number, remoteTime: number, receivedAt: number): ClockSample {
  return { offset: remoteTime - (sentAt + receivedAt) / 2, rtt: receivedAt - sentAt, at: receivedAt }
}

/**
 * The offset of the fastest round trip: relay queueing only ever adds delay, so the shortest trip is the most
 * symmetric. With `now`, samples older than CLOCK_SAMPLE_MAX_AGE_MS are ignored (clocks drift).
 */
export function bestOffset(samples: readonly ClockSample[], now?: number): number | null {
  let best: ClockSample | null = null
  for (const sample of samples) {
    if (now !== undefined && now - sample.at >= CLOCK_SAMPLE_MAX_AGE_MS) continue
    if (!best || sample.rtt < best.rtt) best = sample
  }
  return best ? best.offset : null
}

/**
 * Whether a start scheduled at `scheduled` (local ms) should move to `better` (the same start converted with a newer
 * clock estimate): only while neither is about to sound, only by a noticeable amount, and never to a start so far
 * ahead that commitTransport would pull it in (that would only push the start back on every probe).
 */
export function shouldReschedule(scheduled: number | null, better: number | null, now: number): boolean {
  if (scheduled === null || better === null) return false
  if (scheduled - now < RESCHEDULE_MARGIN_MS || better - now < RESCHEDULE_MARGIN_MS) return false
  if (better - now > MAX_START_AHEAD_MS) return false
  return Math.abs(better - scheduled) >= RESCHEDULE_MIN_MS
}

/** A 16-hex room code from a typed code or a pasted invite link; null when there is none. */
export function parseRoomCode(input: string): string | null {
  const text = input.trim()
  let candidate = text
  if (/room=/i.test(text)) {
    try {
      candidate = new URL(text, 'https://invite.invalid').searchParams.get('room') ?? ''
    } catch {
      return null
    }
  }
  const code = candidate.toLowerCase().replace(/[\s-]/g, '')
  return /^[a-f0-9]{16}$/.test(code) ? code : null
}

/** A display name: single-spaced, trimmed, at most MAX_NAME_LENGTH characters ('' when there is none). */
export function cleanName(value: unknown): string {
  return typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, MAX_NAME_LENGTH) : ''
}

/** What a peer without a name is called. */
export function fallbackName(actor: string): string {
  return `Guest ${actor.replace(/[^a-z0-9]/gi, '').slice(0, 4).toUpperCase()}`
}

/** Phoenix presence entries ({ key: metas }) as a list; the newest meta of each key wins. */
export function presenceList(state: ReadonlyMap<string, PresenceMeta[]>): { actor: string; name: string }[] {
  const list: { actor: string; name: string }[] = []
  for (const [actor, metas] of state) {
    if (metas.length === 0) continue
    list.push({ actor, name: cleanName(metas[metas.length - 1].name) || fallbackName(actor) })
  }
  return list
}

export function roomCore(settings: Settings): RoomCore {
  const { current, program } = settings
  return {
    bpm: settings.bpm,
    tempoPercent: settings.tempoPercent,
    rhythm: { beatsPerBar: current.beatsPerBar, beatUnit: current.beatUnit, beats: [...current.beats], subdivision: current.subdivision },
    sections: settings.sections,
    selected: settings.selected,
    loopSections: settings.loopSections,
    program: { enabled: program.enabled, loop: program.loop, countIn: program.countIn },
  }
}

/** `settings` with a room core applied (what a guest's settings become; the host's already are). */
export function withRoomCore(settings: Settings, core: RoomCore): Settings {
  return {
    ...settings,
    bpm: core.bpm,
    tempoPercent: core.tempoPercent,
    current: { ...settings.current, ...core.rhythm },
    sections: core.sections,
    selected: core.selected,
    loopSections: core.loopSections,
    program: { ...settings.program, ...core.program },
  }
}

function makeCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(8))
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

function inviteUrl(code: string): string {
  const url = new URL(window.location.href)
  url.searchParams.set('room', code)
  return url.toString()
}

function setUrlRoom(code: string | null): void {
  const url = new URL(window.location.href)
  if (code === null ? !url.searchParams.has('room') : url.searchParams.get('room') === code) return
  if (code === null) url.searchParams.delete('room')
  else url.searchParams.set('room', code)
  window.history.replaceState(window.history.state, '', url)
}

// --- Per-tab and per-browser memory (all optional: blocked storage only loses the convenience) ---

function readJson<T>(storage: () => Storage, key: string): T | null {
  try {
    const raw = storage().getItem(key)
    return raw ? (JSON.parse(raw) as T) : null
  } catch {
    return null
  }
}

function writeJson(storage: () => Storage, key: string, value: unknown): void {
  try {
    if (value === null) storage().removeItem(key)
    else storage().setItem(key, JSON.stringify(value))
  } catch { /* Storage blocked. */ }
}

const session = () => sessionStorage
const local = () => localStorage

/** A guest's own tempo, rhythm and program, kept per tab while in a room so leaving gives them back (also after a reload). */
interface GuestRestore {
  code: string
  bpm: number
  tempoPercent: number
  current: Part
  selected: PartRef | null
  sections?: Section[]
  loopSections?: string[]
  program?: ProgramSettings
}

/** The host's identity in its room, kept per tab so a reload of the host's tab is still the host. */
interface HostRecord {
  code: string
  actor: string
}

const readRestore = () => readJson<GuestRestore>(session, RESTORE_KEY)
const writeRestore = (value: GuestRestore | null) => writeJson(session, RESTORE_KEY, value)
const readHost = () => readJson<HostRecord>(session, HOST_KEY)
const writeHost = (value: HostRecord | null) => writeJson(session, HOST_KEY, value)

// --- Transport ---

const HEARTBEAT_MS = 15_000
const HEARTBEAT_TIMEOUT_MS = 10_000
const RETRY_MS = 1200

/**
 * Supabase Realtime Phoenix v1 channel client (broadcast + presence), kept small so the browser uses its native
 * WebSocket API.
 */
class RealtimeRoom {
  private socket: WebSocket | null = null
  private readonly endpoint: URL
  private readonly topic: string
  private readonly presenceKey: string
  private ref = 0
  private joinRef: string | null = null
  private joined = false
  private heartbeat: number | undefined
  private heartbeatTimeout: number | undefined
  private retryTimer: number | undefined
  private closed = false
  private presenceMeta: Record<string, unknown> | null = null
  private readonly presence = new Map<string, PresenceMeta[]>()
  private readonly listeners = new Set<(message: RoomMessage) => void>()
  private readonly joinListeners = new Set<(ok: boolean, reason?: string) => void>()
  private readonly disconnectListeners = new Set<() => void>()
  private readonly presenceListeners = new Set<(state: ReadonlyMap<string, PresenceMeta[]>) => void>()

  constructor(url: string, key: string, code: string, presenceKey: string) {
    this.endpoint = new URL('/realtime/v1/websocket', url)
    this.endpoint.protocol = this.endpoint.protocol === 'https:' ? 'wss:' : 'ws:'
    this.endpoint.searchParams.set('apikey', key)
    this.endpoint.searchParams.set('vsn', '1.0.0')
    this.topic = `realtime:dcmetronome-${code}`
    this.presenceKey = presenceKey
    this.open()
  }

  onMessage(listener: (message: RoomMessage) => void): void {
    this.listeners.add(listener)
  }

  onJoin(listener: (ok: boolean, reason?: string) => void): void {
    this.joinListeners.add(listener)
    if (this.joined) listener(true)
  }

  onDisconnect(listener: () => void): void {
    this.disconnectListeners.add(listener)
  }

  onPresence(listener: (state: ReadonlyMap<string, PresenceMeta[]>) => void): void {
    this.presenceListeners.add(listener)
  }

  broadcast(message: RoomMessage): void {
    if (!this.joined) return
    this.send(this.topic, 'broadcast', { type: 'broadcast', event: 'room', payload: message })
  }

  /** Publish (or update) what others see of us; sent again after every rejoin. */
  track(meta: Record<string, unknown>): void {
    this.presenceMeta = meta
    if (this.joined) this.send(this.topic, 'presence', { type: 'presence', event: 'track', payload: meta })
  }

  close(): void {
    if (this.closed) return
    this.closed = true
    if (this.retryTimer !== undefined) window.clearTimeout(this.retryTimer)
    this.stopHeartbeat()
    if (this.joined) this.send(this.topic, 'phx_leave', {})
    this.joined = false
    const socket = this.socket
    this.socket = null
    socket?.close()
  }

  private open(): void {
    if (this.closed) return
    const socket = new WebSocket(this.endpoint)
    this.socket = socket
    socket.addEventListener('open', () => {
      if (socket !== this.socket) return
      this.startHeartbeat()
      this.joinRef = this.send(this.topic, 'phx_join', {
        config: {
          broadcast: { ack: false, self: false },
          presence: { enabled: true, key: this.presenceKey },
          postgres_changes: [],
          private: false,
        },
      })
    })
    socket.addEventListener('message', (event) => {
      if (socket === this.socket) this.receive(event.data)
    })
    socket.addEventListener('close', () => this.drop(socket))
  }

  /** Forget `socket` (closed, or presumed dead) and schedule a fresh connection. */
  private drop(socket: WebSocket): void {
    if (socket !== this.socket) return
    this.socket = null
    this.joined = false
    this.joinRef = null
    this.stopHeartbeat()
    // The server sends the whole presence state again after the rejoin.
    this.presence.clear()
    this.emitPresence()
    this.disconnectListeners.forEach((listener) => listener())
    if (this.closed) return
    if (this.retryTimer !== undefined) window.clearTimeout(this.retryTimer)
    this.retryTimer = window.setTimeout(() => this.open(), RETRY_MS)
  }

  /** Reconnect now; a half-open socket may take minutes to fire its own close event. */
  private reconnect(): void {
    const socket = this.socket
    if (!socket) return
    this.drop(socket)
    socket.close()
  }

  /** Returns the message ref, or null when the socket is not open. */
  private send(topic: string, event: string, payload: unknown): string | null {
    const socket = this.socket
    if (!socket || socket.readyState !== WebSocket.OPEN) return null
    const ref = String(++this.ref)
    const joinRef = event === 'phx_join' ? ref : this.joinRef
    socket.send(JSON.stringify({ topic, event, payload, ref, join_ref: topic === 'phoenix' ? undefined : joinRef }))
    return ref
  }

  private startHeartbeat(): void {
    this.stopHeartbeat()
    this.heartbeat = window.setInterval(() => {
      if (this.send('phoenix', 'heartbeat', {}) === null || this.heartbeatTimeout !== undefined) return
      this.heartbeatTimeout = window.setTimeout(() => {
        this.heartbeatTimeout = undefined
        this.reconnect()
      }, HEARTBEAT_TIMEOUT_MS)
    }, HEARTBEAT_MS)
  }

  private stopHeartbeat(): void {
    if (this.heartbeat !== undefined) window.clearInterval(this.heartbeat)
    if (this.heartbeatTimeout !== undefined) window.clearTimeout(this.heartbeatTimeout)
    this.heartbeat = undefined
    this.heartbeatTimeout = undefined
  }

  private emitPresence(): void {
    this.presenceListeners.forEach((listener) => listener(this.presence))
  }

  private receive(raw: unknown): void {
    let frame: { topic?: string; event?: string; payload?: unknown; ref?: string | null }
    try { frame = JSON.parse(String(raw)) as typeof frame } catch { return }
    if (frame.topic === 'phoenix') {
      if (frame.event === 'phx_reply' && this.heartbeatTimeout !== undefined) {
        window.clearTimeout(this.heartbeatTimeout)
        this.heartbeatTimeout = undefined
      }
      return
    }
    if (frame.topic !== this.topic) return
    if (frame.event === 'phx_reply') {
      // Only the reply to our own join; replies to other pushes must not re-run the join listeners.
      if (this.joined || frame.ref == null || frame.ref !== this.joinRef) return
      const reply = frame.payload as { status?: string; response?: { reason?: string } } | undefined
      const ok = reply?.status === 'ok'
      this.joined = ok
      if (ok && this.presenceMeta) this.track(this.presenceMeta)
      this.joinListeners.forEach((listener) => listener(ok, reply?.response?.reason))
      return
    }
    if (frame.event === 'phx_error' || frame.event === 'phx_close') {
      // The channel died on a live socket: rejoin from scratch rather than keep sending into nothing.
      if (!this.closed) this.reconnect()
      return
    }
    if (frame.event === 'presence_state' || frame.event === 'presence_diff') {
      applyPresence(this.presence, frame.event, frame.payload)
      this.emitPresence()
      return
    }
    if (frame.event !== 'broadcast') return
    const envelope = frame.payload as { event?: string; payload?: unknown } | undefined
    if (envelope?.event !== 'room') return
    const message = parseMessage(envelope.payload)
    if (message) this.listeners.forEach((listener) => listener(message))
  }
}

/** Apply a Phoenix presence_state (replace all) or presence_diff (joins/leaves, matched by phx_ref) to `presence`. */
export function applyPresence(presence: Map<string, PresenceMeta[]>, event: string, payload: unknown): void {
  if (!payload || typeof payload !== 'object') return
  const metasOf = (entry: unknown): PresenceMeta[] => {
    const metas = (entry as { metas?: unknown } | null)?.metas
    return Array.isArray(metas) ? metas.filter((meta): meta is PresenceMeta => !!meta && typeof meta === 'object') : []
  }
  if (event === 'presence_state') {
    presence.clear()
    for (const [key, entry] of Object.entries(payload)) {
      const metas = metasOf(entry)
      if (metas.length > 0) presence.set(key, metas)
    }
    return
  }
  const { joins, leaves } = payload as { joins?: Record<string, unknown>; leaves?: Record<string, unknown> }
  for (const [key, entry] of Object.entries(joins ?? {})) {
    const known = presence.get(key) ?? []
    const refs = new Set(known.map((meta) => meta.phx_ref))
    presence.set(key, [...known, ...metasOf(entry).filter((meta) => !refs.has(meta.phx_ref))])
  }
  for (const [key, entry] of Object.entries(leaves ?? {})) {
    const gone = new Set(metasOf(entry).map((meta) => meta.phx_ref))
    const left = (presence.get(key) ?? []).filter((meta) => !gone.has(meta.phx_ref))
    if (left.length > 0) presence.set(key, left)
    else presence.delete(key)
  }
}

// --- Hook ---

/** `[room]` lines in the console during development, or anywhere with localStorage 'dcmetronome:debug-room' set. */
function debug(...args: unknown[]): void {
  let on = import.meta.env.DEV
  try { on ||= localStorage.getItem('dcmetronome:debug-room') !== null } catch { /* storage blocked */ }
  if (on) console.debug('[room]', ...args)
}

function clearTimer(timer: { current: number | undefined }): void {
  if (timer.current !== undefined) window.clearTimeout(timer.current)
  timer.current = undefined
}

const EMPTY_STATE = (actor: string, core: RoomCore): SharedState => ({
  revision: 0, writer: '', host: '', core, playing: false, source: actor, sourceStartsAt: null,
})

/**
 * Temporary rooms over Supabase Realtime broadcast. Everyone can change the shared tempo, rhythm and transport;
 * the highest (revision, writer) wins. Starts are scheduled START_LEAD_MS ahead on the starter's clock and
 * converted with a per-peer clock offset (fastest of several probes), so every device starts on the same instant.
 * The creator is the host and can close the room for everyone. Who is connected comes from Realtime presence.
 */
export function useRoom(settings: Settings, update: SettingsUpdater) {
  const [room, setRoom] = useState<RoomSnapshot | null>(null)
  const [playback, setPlayback] = useState<RoomPlayback | null>(null)
  const [transport, setTransport] = useState<RoomTransport | null>(null)
  // Lazy initialisers: render must stay pure, so ids are drawn once and refs are not read while rendering.
  const [initialActor] = useState(() => crypto.randomUUID() as string)
  const [self, setSelf] = useState(initialActor)
  const [host, setHost] = useState('')
  const [presence, setPresence] = useState<{ actor: string; name: string }[]>([])
  const [name, setNameState] = useState(() => cleanName(readJson<string>(local, NAME_KEY)))
  const socketRef = useRef<RealtimeRoom | null>(null)
  const actorRef = useRef(initialActor)
  const nameRef = useRef(name)
  const sharedRef = useRef<SharedState>(EMPTY_STATE(initialActor, roomCore(settings)))
  const settingsRef = useRef(settings)
  const lastBroadcastCore = useRef('')
  const lastTransportKey = useRef('')
  /** Local time of the start last handed to the engine (null when stopped). */
  const committedStartsAt = useRef<number | null>(null)
  /** The running start was scheduled without a clock estimate of its source: re-align once one arrives. */
  const guessedStart = useRef(false)
  const knownPeers = useRef(new Set<string>())
  const probePending = useRef(new Map<string, number>())
  const clockSamples = useRef(new Map<string, ClockSample[]>())
  const clockTimers = useRef<number[]>([])
  const clockInterval = useRef<number | undefined>(undefined)
  const pendingTransport = useRef<number | undefined>(undefined)
  const editTimer = useRef<number | undefined>(undefined)
  const responseTimer = useRef<number | undefined>(undefined)
  const roomRef = useRef<RoomSnapshot | null>(null)

  useEffect(() => {
    settingsRef.current = settings
  }, [settings])

  const showRoom = useCallback((next: RoomSnapshot | null) => {
    roomRef.current = next
    setRoom(next)
  }, [])

  const offsetFor = useCallback((actor: string): number | null => {
    if (actor === actorRef.current) return 0
    return bestOffset(clockSamples.current.get(actor) ?? [], Date.now())
  }, [])

  const localStartsAt = useCallback((state: SharedState): number | null => {
    if (state.sourceStartsAt === null) return null
    return state.sourceStartsAt - (offsetFor(state.source) ?? 0)
  }, [offsetFor])

  const stopClock = useCallback(() => {
    clockTimers.current.forEach((timer) => window.clearTimeout(timer))
    clockTimers.current = []
    if (clockInterval.current !== undefined) window.clearInterval(clockInterval.current)
    clockInterval.current = undefined
  }, [])

  /** Push the shared state to the local engine; restarts only when the transport itself changed. */
  const commitTransport = useCallback(() => {
    clearTimer(pendingTransport)
    const state = sharedRef.current
    setHost(state.host)
    let startsAt = localStartsAt(state)
    guessedStart.current = state.playing && offsetFor(state.source) === null
    // A start seconds away can only be a wrong clock estimate: better slightly off now than silent for seconds.
    if (state.playing && startsAt !== null && startsAt - Date.now() > MAX_START_AHEAD_MS) startsAt = Date.now() + START_LEAD_MS
    setPlayback({ ...state.core, playing: state.playing, startsAt })
    const key = `${state.playing}:${state.source}:${state.sourceStartsAt ?? ''}`
    if (key === lastTransportKey.current) return
    lastTransportKey.current = key
    const command = {
      playing: state.playing,
      startsAt: state.playing ? startsAt : null,
      eventId: `${key}:${Date.now()}`,
    }
    committedStartsAt.current = command.startsAt
    debug('transport', { playing: command.playing, startsInMs: command.startsAt === null ? null : command.startsAt - Date.now() })
    setTransport(command)
  }, [localStartsAt, offsetFor])

  const applyTransport = useCallback(() => {
    const state = sharedRef.current
    const key = `${state.playing}:${state.source}:${state.sourceStartsAt ?? ''}`
    const needsClock = state.playing && key !== lastTransportKey.current && offsetFor(state.source) === null
    if (!needsClock) return commitTransport()
    // Starting on another device's clock without an estimate of it could be off by seconds: wait for one.
    setHost(state.host)
    setPlayback({ ...state.core, playing: false, startsAt: null })
    clearTimer(pendingTransport)
    pendingTransport.current = window.setTimeout(commitTransport, CLOCK_WAIT_MS)
  }, [commitTransport, offsetFor])

  const sendState = useCallback((kind: 'state' | 'state-response') => {
    const state = sharedRef.current
    socketRef.current?.broadcast({
      kind,
      actor: actorRef.current,
      revision: state.revision,
      writer: state.writer,
      host: state.host,
      core: state.core,
      playing: state.playing,
      source: state.source,
      startsAt: state.sourceStartsAt,
    })
  }, [])

  /** A change by the host: bump the revision, broadcast it and play it here. Guests never write. */
  const write = useCallback((patch: Partial<Pick<SharedState, 'core' | 'playing' | 'source' | 'sourceStartsAt'>>) => {
    const prev = sharedRef.current
    if (prev.host !== actorRef.current) return
    debug('send state', { revision: prev.revision + 1, ...patch, startsInMs: patch.sourceStartsAt ? patch.sourceStartsAt - Date.now() : undefined })
    sharedRef.current = { ...prev, ...patch, revision: prev.revision + 1, writer: actorRef.current }
    lastBroadcastCore.current = coreKey(sharedRef.current.core)
    sendState('state')
    applyTransport()
  }, [applyTransport, sendState])

  const sendClockProbe = useCallback(() => {
    if (!socketRef.current) return
    const probeId = crypto.randomUUID()
    const sentAt = Date.now()
    probePending.current.set(probeId, sentAt)
    window.setTimeout(() => probePending.current.delete(probeId), PROBE_TIMEOUT_MS)
    socketRef.current.broadcast({ kind: 'clock-probe', actor: actorRef.current, probeId, sentAt })
  }, [])

  /** A few quick probes (every peer answers each), so a new peer is measured before anyone presses play. */
  const probeBurst = useCallback(() => {
    for (let i = 0; i < CLOCK_BURST; i++) clockTimers.current.push(window.setTimeout(sendClockProbe, i * CLOCK_BURST_GAP_MS))
  }, [sendClockProbe])

  const startClock = useCallback(() => {
    stopClock()
    probeBurst()
    clockInterval.current = window.setInterval(sendClockProbe, CLOCK_INTERVAL_MS)
  }, [probeBurst, sendClockProbe, stopClock])

  /** First sight of a peer (any message, or presence): measure its clock right away. */
  const meetPeer = useCallback((actor: string) => {
    if (actor === actorRef.current || knownPeers.current.has(actor)) return
    knownPeers.current.add(actor)
    probeBurst()
  }, [probeBurst])

  /** Close the connection and forget the room. Leaves the URL and the saved guest/host records alone. */
  const teardown = useCallback(() => {
    socketRef.current?.close()
    socketRef.current = null
    stopClock()
    clearTimer(pendingTransport)
    clearTimer(editTimer)
    clearTimer(responseTimer)
    probePending.current.clear()
    clockSamples.current.clear()
    knownPeers.current.clear()
    guessedStart.current = false
    sharedRef.current = EMPTY_STATE(actorRef.current, roomCore(settingsRef.current))
    lastBroadcastCore.current = ''
    lastTransportKey.current = ''
    committedStartsAt.current = null
    showRoom(null)
    setPlayback(null)
    setTransport(null)
    setHost('')
    setPresence([])
  }, [showRoom, stopClock])

  const leave = useCallback(() => {
    teardown()
    setUrlRoom(null)
    writeHost(null)
    const restore = readRestore()
    writeRestore(null)
    if (restore) {
      update((prev) => ({
        ...prev,
        bpm: restore.bpm,
        tempoPercent: restore.tempoPercent,
        current: restore.current,
        selected: restore.selected,
        sections: restore.sections ?? prev.sections,
        loopSections: restore.loopSections ?? [],
        program: restore.program ?? prev.program,
      }))
    }
  }, [teardown, update])

  /** Host only: tell everyone the room is closed, then leave it. */
  const closeRoom = useCallback(() => {
    if (!socketRef.current || sharedRef.current.host !== actorRef.current) return
    socketRef.current.broadcast({ kind: 'close', actor: actorRef.current })
    leave()
  }, [leave])

  const setName = useCallback((value: string) => {
    const next = cleanName(value)
    nameRef.current = next
    setNameState(next)
    writeJson(local, NAME_KEY, next || null)
    socketRef.current?.track({ name: next })
  }, [])

  const connect = useCallback(async (mode: 'create' | 'join', requestedCode?: string): Promise<boolean> => {
    const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
    const key = (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY) as string | undefined
    const fail = (code: string, error: string) => {
      showRoom({ code, status: 'connecting', error, inviteUrl: '' })
      return false
    }
    if (!url || !key) {
      return fail(requestedCode ?? '', 'Room sync is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_PUBLISHABLE_KEY to the Vercel project.')
    }
    const code = mode === 'create' ? makeCode() : parseRoomCode(requestedCode ?? '')
    if (!code) return fail(requestedCode ?? '', 'Enter a valid 16-character room code or paste an invite link.')

    // Leaving a previous room gives a guest their own settings back. That update only lands on the next render,
    // so a guest moving on to another room carries the earlier snapshot over instead of the room's settings.
    const prior = readRestore()
    const priorHost = readHost()
    const wasInRoom = !!roomRef.current && !roomRef.current.error
    if (roomRef.current) leave()
    else teardown()

    // A fresh identity per room, except the host coming back to its own room (a reload) keeps the host's.
    const rejoiningHost = mode === 'join' && priorHost?.code === code
    const actor = rejoiningHost ? priorHost.actor : crypto.randomUUID()
    actorRef.current = actor
    setSelf(actor)
    sharedRef.current = EMPTY_STATE(actor, roomCore(settingsRef.current))
    if (mode === 'create') {
      writeRestore(null)
      writeHost({ code, actor })
    } else if (rejoiningHost) {
      writeHost(priorHost)
    } else if (prior?.code === code) {
      writeRestore(prior)
    } else {
      const own = wasInRoom && prior ? prior : settingsRef.current
      writeRestore({
        code, bpm: own.bpm, tempoPercent: own.tempoPercent, current: own.current, selected: own.selected,
        sections: own.sections, loopSections: own.loopSections, program: own.program,
      })
    }

    const realtime = new RealtimeRoom(url, key, code, actor)
    realtime.track({ name: nameRef.current })
    socketRef.current = realtime
    const base: RoomSnapshot = { code, status: 'connecting', error: null, inviteUrl: inviteUrl(code) }
    showRoom(base)
    let peerFound = false
    let resolved = false
    let joinTimer: number | undefined
    const current = () => socketRef.current === realtime

    return await new Promise<boolean>((resolve) => {
      const finish = (ok: boolean, error?: string) => {
        if (resolved) return
        resolved = true
        window.clearTimeout(joinTimer)
        window.clearTimeout(connectionTimer)
        if (!current()) return resolve(false)
        if (ok) {
          showRoom({ ...base, status: 'connected' })
          setUrlRoom(code)
        } else {
          teardown()
          showRoom({ ...base, error: error ?? 'Could not join the room.' })
          setUrlRoom(null)
          writeRestore(null)
          writeHost(null)
        }
        resolve(ok)
      }

      const connectionTimer = window.setTimeout(() => {
        finish(false, 'Could not connect to the room service. Check the Supabase configuration and try again.')
      }, 15_000)

      realtime.onJoin((ok, reason) => {
        if (!current()) return
        if (!ok) return finish(false, reason ? `Could not join the room: ${reason}` : undefined)
        startClock()
        // Also after a reconnect: whoever wrote the latest state answers, so missed changes arrive.
        realtime.broadcast({ kind: 'request-state', actor })
        if (resolved) {
          showRoom({ ...base, status: 'connected' })
          return
        }
        if (mode === 'create') {
          const core = roomCore(settingsRef.current)
          sharedRef.current = { revision: 1, writer: actor, host: actor, core, playing: false, source: actor, sourceStartsAt: null }
          lastBroadcastCore.current = coreKey(core)
          sendState('state')
          commitTransport()
          finish(true)
          return
        }
        joinTimer = window.setTimeout(() => {
          if (!peerFound) return finish(false, 'Room not found or everyone has left.')
          // People are here but no state came (the host is offline): connect and wait for the host.
          finish(true)
        }, JOIN_WAIT_MS)
      })

      realtime.onDisconnect(() => {
        if (!current() || !roomRef.current) return
        stopClock()
        if (resolved) showRoom({ ...base, status: 'reconnecting' })
      })

      realtime.onPresence((state) => {
        if (!current()) return
        const list = presenceList(state)
        list.forEach((peer) => meetPeer(peer.actor))
        setPresence(list)
      })

      realtime.onMessage((message) => {
        if (!current() || message.actor === actor) return
        peerFound = true
        meetPeer(message.actor)

        if (message.kind === 'clock-probe') {
          realtime.broadcast({ kind: 'clock-reply', actor, probeId: message.probeId, sentAt: message.sentAt, remoteTime: Date.now() })
          return
        }

        if (message.kind === 'clock-reply') {
          const sentAt = probePending.current.get(message.probeId!)
          if (sentAt === undefined || sentAt !== message.sentAt) return
          const now = Date.now()
          const samples = (clockSamples.current.get(message.actor) ?? []).filter((sample) => now - sample.at < CLOCK_SAMPLE_MAX_AGE_MS)
          samples.push(clockSample(sentAt, message.remoteTime!, now))
          clockSamples.current.set(message.actor, samples.slice(-CLOCK_SAMPLES_KEPT))
          const state = sharedRef.current
          if (message.actor !== state.source) return
          if (pendingTransport.current !== undefined) {
            commitTransport()
          } else if (guessedStart.current && state.playing) {
            // That start was a guess (no estimate of the starter's clock yet): re-align once, on the right bar.
            lastTransportKey.current = ''
            commitTransport()
          } else if (state.playing && shouldReschedule(committedStartsAt.current, localStartsAt(state), now)) {
            // Nothing has sounded yet: move the start to the better estimate, silently. The shared start is the
            // same; only its conversion to this clock improved.
            debug('reschedule', { byMs: localStartsAt(state)! - committedStartsAt.current! })
            lastTransportKey.current = ''
            commitTransport()
          } else if (state.playing) {
            // A better estimate only refines the stored start (used by "resync" and the next start); restarting
            // audio for a few milliseconds would be far more noticeable than the error.
            setPlayback((prev) => (prev ? { ...prev, startsAt: localStartsAt(state) } : prev))
          }
          return
        }

        const state = sharedRef.current
        if (message.kind === 'close') {
          // Only the host may close the room; anyone else's "close" is ignored.
          if (!state.host || message.actor !== state.host) return
          leave()
          showRoom({ code, status: 'connecting', error: 'The host closed the room.', inviteUrl: '' })
          return
        }

        if (message.kind === 'request-state') {
          if (state.revision === 0) return
          clearTimer(responseTimer)
          if (state.writer === actor) return sendState('state-response')
          const [min, max] = FALLBACK_RESPONSE_MS
          responseTimer.current = window.setTimeout(() => {
            responseTimer.current = undefined
            sendState('state-response')
          }, min + Math.random() * (max - min))
          return
        }

        const incoming = { revision: message.revision!, writer: message.writer!, host: message.host! }
        // Someone already answered with this state (or a newer one): no fallback answer needed.
        if (compareRevision(incoming, state) >= 0) clearTimer(responseTimer)
        if (!acceptsState(incoming, state)) {
          debug('ignore state', { from: message.actor, revision: incoming.revision, writer: incoming.writer })
          return
        }
        debug('apply state', { revision: incoming.revision, playing: message.playing, startsInMs: message.startsAt ? message.startsAt - Date.now() : null })
        sharedRef.current = {
          revision: incoming.revision,
          writer: incoming.writer,
          host: message.host!,
          core: message.core!,
          playing: message.playing!,
          source: message.source!,
          sourceStartsAt: message.startsAt ?? null,
        }
        lastBroadcastCore.current = coreKey(message.core!)
        // A new start on another device's clock: measure that clock again now, so fresh estimates arrive within the
        // start's lead time (and reschedule it before its first click if they differ).
        const next = sharedRef.current
        if (next.playing && next.source !== actor && `${next.playing}:${next.source}:${next.sourceStartsAt ?? ''}` !== lastTransportKey.current) {
          probeBurst()
        }
        update((prev) => withRoomCore(prev, message.core!))
        applyTransport()
        if (mode === 'join') finish(true)
      })
    })
  }, [applyTransport, commitTransport, leave, localStartsAt, meetPeer, probeBurst, sendState, showRoom, startClock, stopClock, teardown, update])

  // Invite links are consumed once per app load (and survive a reload, since the URL keeps ?room=).
  useEffect(() => {
    const code = new URLSearchParams(window.location.search).get('room')
    if (code && !roomRef.current) void connect('join', code)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // The host's edits: broadcast once the host pauses, and restart a playing room on a fresh shared bar.
  useEffect(() => {
    if (!room || room.status !== 'connected' || sharedRef.current.host !== actorRef.current) return
    if (coreKey(roomCore(settings)) === lastBroadcastCore.current) return
    clearTimer(editTimer)
    editTimer.current = window.setTimeout(() => {
      editTimer.current = undefined
      if (roomRef.current?.status !== 'connected') return
      const core = roomCore(settingsRef.current)
      if (coreKey(core) === lastBroadcastCore.current) return
      // Selecting a section only to edit it (program off) changes nothing that plays: no restart for everyone.
      const restart = sharedRef.current.playing && playKey(core) !== playKey(sharedRef.current.core)
      if (restart) write({ core, source: actorRef.current, sourceStartsAt: Date.now() + START_LEAD_MS })
      else write({ core })
    }, EDIT_DEBOUNCE_MS)
  }, [settings, room, write])

  /**
   * In a room: returns true; the host's press starts or stops everyone (a guest's, or one while reconnecting, does
   * nothing here: App decides what a guest's Play means). Outside a room: false.
   */
  const toggleTransport = useCallback((): boolean => {
    const current = roomRef.current
    if (!current || current.error) return false
    if (current.status !== 'connected' || sharedRef.current.host !== actorRef.current) return true
    const playing = !sharedRef.current.playing
    write({ playing, source: actorRef.current, sourceStartsAt: playing ? Date.now() + START_LEAD_MS : null })
    return true
  }, [write])

  /** Restart local audio in step with the room, mid-song if need be (after enabling audio, or to fix drift). */
  const resync = useCallback(() => {
    const state = sharedRef.current
    const startsAt = localStartsAt(state)
    if (!state.playing || startsAt === null) return
    setPlayback({ ...state.core, playing: true, startsAt })
    committedStartsAt.current = startsAt
    setTransport({
      playing: true,
      startsAt,
      eventId: `resync:${Date.now()}`,
    })
  }, [localStartsAt])

  // Unmount (also StrictMode's simulated one): close the socket but keep ?room= so the remount rejoins.
  useEffect(() => () => teardown(), [teardown])

  // Everyone presence reports, plus this device even before presence answers (or when it is unavailable).
  const inRoom = !!room && !room.error
  const peers: RoomPeer[] = !inRoom ? [] : [
    { actor: self, name: name || fallbackName(self), isHost: host === self, isYou: true },
    ...presence
      .filter((peer) => peer.actor !== self)
      .map((peer) => ({ ...peer, isHost: peer.actor === host, isYou: false }))
      .sort((a, b) => Number(b.isHost) - Number(a.isHost) || a.name.localeCompare(b.name)),
  ]

  const hostPeer = presence.find((peer) => peer.actor === host)
  return {
    room,
    playback,
    transport,
    peers,
    isHost: inRoom && host !== '' && host === self,
    /** In a room but not its host (also while the host is still unknown): tempo, rhythm and play/stop are locked. */
    isGuest: inRoom && (host === '' || host !== self),
    /** The host's display name, or null while unknown. */
    hostName: host === self ? name || fallbackName(self) : hostPeer?.name ?? null,
    /** Whether the host is connected (presence). True for the host itself. */
    hostOnline: host !== '' && (host === self || !!hostPeer),
    name,
    setName,
    create: () => connect('create'),
    join: (code: string) => connect('join', code),
    leave,
    closeRoom,
    toggleTransport,
    resync,
  }
}

/**
 * What the engine plays in a room: the room's tempo, rhythm and program. The gap, random-mute and speed trainers stay
 * off, since they would make the devices drift apart (random mute is random per device).
 */
export function settingsForRoom(settings: Settings, playback: RoomPlayback | null): Settings {
  if (!playback) return settings
  return {
    ...withRoomCore(settings, playback),
    gap: { ...settings.gap, enabled: false },
    randomMute: { ...settings.randomMute, enabled: false },
    practice: { ...settings.practice, enabled: false },
  }
}
