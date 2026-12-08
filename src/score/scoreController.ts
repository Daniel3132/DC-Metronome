// The Score tab's engine: one alphaTab view of the linked song file, its synth player, and the bar highlight that follows
// the metronome. A singleton outside React, so the rendered score (and a running synth) survive tab switches: the
// panel only lends it a host element while it is open. alphaTab itself is loaded on demand (dynamic import) when a
// score is first shown; nothing here runs before that.

import type { AlphaTabApi, model } from '@coderline/alphatab'
import { getEngine } from '../audio/engine'
import { contentId } from '../core/import/importSong'
import { playOrder } from '../core/import/guitarPro'
import { followIndex, masterBarAt } from '../core/scoreFollow'
import type { PlaybackSnapshot, ScoreLink, Section } from '../core/types'
import { readItem, writeItem } from '../state/uiPrefs'
import { getScoreData, saveScore } from './scoreFiles'

type AlphaTabModule = typeof import('@coderline/alphatab')

export type ScoreStatus =
  /** No score linked. */
  | 'none'
  /** The linked file is MIDI, which has no notation to show. */
  | 'midi'
  /** Reading the stored file and rendering it. */
  | 'loading'
  /** The linked file is not stored in this browser (storage failed or was cleared). */
  | 'missing'
  | 'error'
  | 'ready'

/** alphaTab's synth: off until the first Play (so viewing never downloads the sound font). */
export type ScorePlayerState = 'off' | 'loading' | 'paused' | 'playing'

export interface ScoreTrack {
  index: number
  name: string
}

export interface ScoreViewState {
  status: ScoreStatus
  link: ScoreLink | null
  /** Message for status 'error', or for a player that could not start. */
  error: string | null
  tracks: readonly ScoreTrack[]
  /** Index of the shown track. */
  track: number
  player: ScorePlayerState
  /** Playback speed of the synth, 0.5–1.5. */
  speed: number
  loop: boolean
  /** Highlight the bar the metronome is playing (sections imported from this score). */
  follow: boolean
  /** Display scale. */
  zoom: number
}

export const SCORE_SPEEDS = [0.5, 0.6, 0.75, 0.9, 1, 1.1, 1.25, 1.5] as const
export const SCORE_ZOOMS = [0.6, 0.75, 0.9, 1, 1.15, 1.3, 1.5] as const

const ZOOM_KEY = 'dcmetronome.score.zoom'
const FOLLOW_KEY = 'dcmetronome.score.follow'
const TRACK_KEY_PREFIX = 'dcmetronome.score.track.'
/** After the user scrolls the score, following waits this long before scrolling it again (ms). */
const USER_SCROLL_PAUSE_MS = 3000
/** Give up waiting for the synth (sound font download, audio setup) after this long (ms). */
const PLAYER_TIMEOUT_MS = 30000
/** Space kept above a followed bar when scrolling to it (px). */
const SCROLL_MARGIN = 24

const PLAYER_FAILED = 'The player could not start. Check your connection and reload the page.'
const RENDER_FAILED = 'This score could not be shown.'

function storedZoom(): number {
  const value = Number(readItem(ZOOM_KEY))
  return (SCORE_ZOOMS as readonly number[]).includes(value) ? value : 1
}

function storedTrack(id: string): number {
  const value = Number(readItem(TRACK_KEY_PREFIX + id))
  return Number.isInteger(value) && value >= 0 ? value : 0
}

function trackName(name: string, index: number): string {
  return name.trim() || `Track ${index + 1}`
}

class ScoreController {
  private state: ScoreViewState = {
    status: 'none',
    link: null,
    error: null,
    tracks: [],
    track: 0,
    player: 'off',
    speed: 1,
    loop: false,
    follow: readItem(FOLLOW_KEY) !== '0',
    zoom: storedZoom(),
  }
  private readonly listeners = new Set<() => void>()

  private sections: readonly Section[] = []
  /** The panel's element the view is shown in; null while the tab is closed. */
  private host: HTMLElement | null = null
  private dom: { viewport: HTMLDivElement; sheet: HTMLDivElement; atElement: HTMLDivElement; highlight: HTMLDivElement } | null = null

  private lib: AlphaTabModule | null = null
  private api: AlphaTabApi | null = null
  private apiPromise: Promise<AlphaTabApi> | null = null
  /** Id of the score the view holds (loaded or loading). */
  private shownId: string | null = null
  /** Bumped by every load, so a superseded one stops. */
  private loadToken = 0
  /** Master bar indexes in play order, from the shown score. */
  private order: number[] = []
  private playerPromise: Promise<boolean> | null = null

  private engineSubscribed = false
  private shownBar: number | null = null
  private userScrolledAt = -Infinity

  /** useSyncExternalStore subscribe. Bound. */
  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => {
      this.listeners.delete(listener)
    }
  }

  /** useSyncExternalStore getSnapshot. Bound. */
  getState = (): ScoreViewState => this.state

  private setState(patch: Partial<ScoreViewState>): void {
    this.state = { ...this.state, ...patch }
    for (const listener of this.listeners) listener()
  }

  /** The linked score and the program (for following). Called by App whenever either changes. */
  sync(link: ScoreLink | null, sections: readonly Section[]): void {
    this.sections = sections
    const current = this.state.link
    const same =
      current === link ||
      (current !== null && link !== null && current.id === link.id && current.format === link.format && current.name === link.name)
    if (!same) {
      this.setState({ link, error: null })
      this.refresh()
    }
    this.follow()
  }

  /** Show the view in `host` (the Score panel, on mount). */
  attach(host: HTMLElement): void {
    const dom = this.ensureDom()
    this.host = host
    host.appendChild(dom.viewport)
    this.refresh()
  }

  /** Take the view out of `host` (on unmount). The score stays loaded and the synth keeps playing. */
  detach(host: HTMLElement): void {
    if (this.host !== host) return
    this.host = null
    this.dom?.viewport.remove()
  }

  /** Bring the view in line with the link: load the file when the panel is open and it is not shown yet. */
  private refresh(): void {
    const { link } = this.state
    if (!link) {
      this.unload()
      this.setState({ status: 'none' })
      return
    }
    if (link.format === 'midi') {
      this.unload()
      this.setState({ status: 'midi' })
      return
    }
    if (this.shownId === link.id) return
    if (!this.host) return
    void this.load(link)
  }

  /** Forget the shown score (the view keeps its last rendering hidden; the next load replaces it). */
  private unload(): void {
    this.loadToken += 1
    this.shownId = null
    this.order = []
    this.api?.stop()
    this.setState({ tracks: [], track: 0 })
    this.showBar(null)
    this.updateVisibility('none')
  }

  private async load(link: ScoreLink): Promise<void> {
    const token = ++this.loadToken
    this.shownId = link.id
    this.order = []
    this.showBar(null)
    this.setState({ status: 'loading', error: null, tracks: [], track: storedTrack(link.id) })
    this.updateVisibility('loading')
    let bytes: Uint8Array | null
    try {
      bytes = await getScoreData(link.id)
    } catch {
      bytes = null
    }
    if (token !== this.loadToken) return
    if (!bytes) {
      this.shownId = null
      this.setState({ status: 'missing' })
      this.updateVisibility('missing')
      return
    }
    let api: AlphaTabApi
    try {
      api = await this.ensureApi()
    } catch (error) {
      console.warn('Could not load the score viewer', error)
      if (token !== this.loadToken) return
      this.shownId = null
      this.setState({ status: 'error', error: 'The score viewer could not be loaded. Check your connection and try again.' })
      this.updateVisibility('error')
      return
    }
    if (token !== this.loadToken) return
    api.stop()
    if (!api.load(bytes, [this.state.track])) {
      this.shownId = null
      this.setState({ status: 'error', error: RENDER_FAILED })
      this.updateVisibility('error')
    }
  }

  /** Try the shown link again (after an error). */
  retry(): void {
    this.shownId = null
    this.setState({ error: null })
    this.refresh()
  }

  /**
   * Store a file the user picked for a linked score whose copy is missing. Refused when it is a different file (the
   * program's bar ranges point into the original), except where the browser cannot tell (no hashing outside https).
   */
  async locate(file: File): Promise<string | null> {
    const { link } = this.state
    if (!link) return null
    const bytes = new Uint8Array(await file.arrayBuffer())
    if (globalThis.crypto?.subtle && (await contentId(bytes)) !== link.id) {
      return `“${file.name}” is not the file this program was imported from (${link.fileName}).`
    }
    try {
      await saveScore(link, bytes)
    } catch {
      return 'The file could not be stored in this browser.'
    }
    this.retry()
    return null
  }

  private ensureDom() {
    if (this.dom) return this.dom
    const viewport = document.createElement('div')
    viewport.className = 'score-view'
    viewport.tabIndex = 0
    viewport.setAttribute('aria-label', 'Score')
    const sheet = document.createElement('div')
    sheet.className = 'score-view__sheet'
    const atElement = document.createElement('div')
    atElement.className = 'score-view__alphatab'
    const highlight = document.createElement('div')
    highlight.className = 'score-view__follow'
    highlight.hidden = true
    highlight.setAttribute('aria-hidden', 'true')
    sheet.append(atElement, highlight)
    viewport.append(sheet)
    const userScrolled = () => {
      this.userScrolledAt = performance.now()
    }
    for (const type of ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const) {
      viewport.addEventListener(type, userScrolled, { passive: true })
    }
    this.dom = { viewport, sheet, atElement, highlight }
    return this.dom
  }

  /** The rendered score is only on screen while loading (alphaTab measures it) or ready. */
  private updateVisibility(status: ScoreStatus): void {
    if (this.dom) this.dom.viewport.hidden = status !== 'loading' && status !== 'ready'
  }

  private ensureApi(): Promise<AlphaTabApi> {
    this.apiPromise ??= this.createApi().catch((error: unknown) => {
      this.apiPromise = null
      throw error
    })
    return this.apiPromise
  }

  private async createApi(): Promise<AlphaTabApi> {
    const lib = await import('@coderline/alphatab')
    this.lib = lib
    const dom = this.ensureDom()
    const base = import.meta.env.BASE_URL
    const api = new lib.AlphaTabApi(dom.atElement, {
      // Errors only: alphaTab warns each time the closed tab hides its view, which is expected here.
      core: { fontDirectory: `${base}font/`, logLevel: lib.LogLevel.Error },
      display: { scale: this.state.zoom, layoutMode: lib.LayoutMode.Page, staveProfile: lib.StaveProfile.Default },
      player: {
        playerMode: lib.PlayerMode.Disabled,
        soundFont: `${base}soundfont/sonivox.sf2`,
        scrollElement: dom.viewport,
        scrollMode: lib.ScrollMode.OffScreen,
        enableCursor: true,
        enableUserInteraction: true,
      },
    })
    api.scoreLoaded.on((score) => this.onScoreLoaded(score))
    api.renderStarted.on(() => this.showBar(null, true))
    api.renderFinished.on(() => {
      if (this.state.status === 'loading' && this.shownId !== null) {
        this.setState({ status: 'ready' })
        this.updateVisibility('ready')
      }
      this.follow(true)
    })
    api.playerStateChanged.on((event) => {
      if (this.state.player === 'off') return
      this.setState({ player: event.state === lib.synth.PlayerState.Playing ? 'playing' : 'paused' })
    })
    api.error.on((error) => {
      console.warn('alphaTab', error)
      if (this.state.player === 'loading') this.setState({ player: 'off', error: PLAYER_FAILED })
      else if (this.state.status === 'loading') {
        this.shownId = null
        this.setState({ status: 'error', error: RENDER_FAILED })
        this.updateVisibility('error')
      }
    })
    this.api = api
    this.subscribeEngine()
    return api
  }

  private onScoreLoaded(score: model.Score): void {
    this.order = playOrder(score.masterBars)
    const tracks = score.tracks.map((track, index) => ({ index, name: trackName(track.name, index) }))
    const track = this.state.track < tracks.length ? this.state.track : 0
    this.setState({ tracks, track })
  }

  setTrack(index: number): void {
    const api = this.api
    const track = api?.score?.tracks[index]
    if (!api || !track || index === this.state.track) return
    if (this.state.link) writeItem(TRACK_KEY_PREFIX + this.state.link.id, String(index))
    this.setState({ track: index })
    api.renderTracks([track])
  }

  setZoom(zoom: number): void {
    if (zoom === this.state.zoom) return
    writeItem(ZOOM_KEY, String(zoom))
    this.setState({ zoom })
    const api = this.api
    if (!api) return
    api.settings.display.scale = zoom
    api.updateSettings()
    if (api.score) api.render()
  }

  setFollow(follow: boolean): void {
    writeItem(FOLLOW_KEY, follow ? '1' : '0')
    this.setState({ follow })
    this.follow(true)
  }

  setSpeed(speed: number): void {
    this.setState({ speed })
    if (this.api) this.api.playbackSpeed = speed
  }

  setLoop(loop: boolean): void {
    this.setState({ loop })
    if (this.api) this.api.isLooping = loop
  }

  /** Play or pause the synth. Starting it stops the metronome: only one of them sounds. */
  async playPause(): Promise<void> {
    const api = this.api
    if (!api || this.state.status !== 'ready') return
    if (this.state.player === 'playing') {
      api.pause()
      return
    }
    getEngine().stop()
    if (!(await this.ensurePlayer())) return
    api.playbackSpeed = this.state.speed
    api.isLooping = this.state.loop
    api.play()
  }

  /** Stop the synth and go back to the start. */
  stop(): void {
    if (this.state.player !== 'off') this.api?.stop()
  }

  /** Switch alphaTab's player on (first Play): downloads the sound font and prepares the song. */
  private ensurePlayer(): Promise<boolean> {
    const api = this.api
    const lib = this.lib
    if (!api || !lib) return Promise.resolve(false)
    if (this.state.player !== 'off' && api.isReadyForPlayback) return Promise.resolve(true)
    this.playerPromise ??= new Promise<boolean>((resolve) => {
      let timer = 0
      const done = (ready: boolean) => {
        window.clearTimeout(timer)
        off()
        this.playerPromise = null
        if (!ready) this.setState({ player: 'off', error: PLAYER_FAILED })
        else if (this.state.player === 'loading') this.setState({ player: 'paused', error: null })
        resolve(ready)
      }
      const off = api.playerReady.on(() => done(true))
      timer = window.setTimeout(() => done(api.isReadyForPlayback), PLAYER_TIMEOUT_MS)
      if (this.state.player === 'off') {
        this.setState({ player: 'loading', error: null })
        api.settings.player.playerMode = lib.PlayerMode.EnabledSynthesizer
        api.updateSettings()
      }
    })
    return this.playerPromise
  }

  private subscribeEngine(): void {
    if (this.engineSubscribed) return
    this.engineSubscribed = true
    const engine = getEngine()
    engine.subscribe(() => {
      const snapshot = engine.getSnapshot()
      // The metronome started: the synth makes way.
      if (snapshot.status !== 'stopped' && this.state.player === 'playing') this.api?.pause()
      this.follow(false, snapshot)
    })
  }

  /** Move the highlight to the bar the metronome is playing (or hide it). */
  private follow(force = false, snapshot: PlaybackSnapshot = getEngine().getSnapshot()): void {
    const { link, follow, status } = this.state
    let bar: number | null = null
    if (follow && status === 'ready' && link && snapshot.status === 'playing' && snapshot.pulse) {
      const index = followIndex(snapshot.pulse, this.sections, link.id)
      if (index !== null) bar = masterBarAt(this.order, index)
    }
    if (force || bar !== this.shownBar) this.showBar(bar)
  }

  /** Draw the follow highlight over master bar `bar` and scroll to it; null hides it. */
  private showBar(bar: number | null, keep = false): void {
    if (!keep) this.shownBar = bar
    const dom = this.dom
    if (!dom) return
    const bounds = bar === null ? null : this.api?.boundsLookup?.findMasterBarByIndex(bar)?.visualBounds
    if (!bounds) {
      dom.highlight.hidden = true
      return
    }
    // Bounds are relative to alphaTab's drawing surface; the highlight is placed in the sheet around it.
    const surface = dom.atElement.querySelector<HTMLElement>('.at-surface') ?? dom.atElement
    const sheetBox = dom.sheet.getBoundingClientRect()
    const surfaceBox = surface.getBoundingClientRect()
    const x = surfaceBox.left - sheetBox.left + bounds.x
    const y = surfaceBox.top - sheetBox.top + bounds.y
    const style = dom.highlight.style
    style.transform = `translate(${x}px, ${y}px)`
    style.width = `${bounds.w}px`
    style.height = `${bounds.h}px`
    dom.highlight.hidden = false
    this.scrollTo(y, bounds.h)
  }

  /** Keep the followed bar in view, unless the user moved the score a moment ago. */
  private scrollTo(y: number, height: number): void {
    const viewport = this.dom?.viewport
    if (!viewport || !this.host || performance.now() - this.userScrolledAt < USER_SCROLL_PAUSE_MS) return
    const top = viewport.scrollTop
    const bottom = top + viewport.clientHeight
    if (y >= top && y + height <= bottom) return
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    viewport.scrollTo({ top: Math.max(0, y - SCROLL_MARGIN), behavior: reduced ? 'auto' : 'smooth' })
  }
}

export const scoreController = new ScoreController()
