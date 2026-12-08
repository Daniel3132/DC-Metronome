import { useCallback, useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { BeatFlash } from './components/BeatFlash/BeatFlash'
import { BeatGrid } from './components/BeatGrid/BeatGrid'
import { MainPanel } from './components/MainPanel/MainPanel'
import { MixerPanel } from './components/MixerPanel/MixerPanel'
import { PresetsPanel } from './components/PresetsPanel/PresetsPanel'
import { ShortcutsHelp } from './components/ShortcutsHelp/ShortcutsHelp'
import { ThemePicker } from './components/ThemePicker/ThemePicker'
import { SoundPanel } from './components/SoundPanel/SoundPanel'
import { StatusBar } from './components/StatusBar/StatusBar'
import { TapTempoButton, type TapTempoHandle } from './components/TapTempoButton/TapTempoButton'
import { TempoControl } from './components/TempoControl/TempoControl'
import { Transport } from './components/Transport/Transport'
import { VoicePanel } from './components/VoicePanel/VoicePanel'
import { RoomMenu } from './components/RoomMenu/RoomMenu'
import { ScorePanel } from './components/ScorePanel/ScorePanel'
import { CheckIcon, FlashIcon, MetronomeIcon, SaveIcon, XIcon } from './components/icons/icons'
import { Button, IconButton, Toggle } from './components/ui/ui'
import type { PanelProps } from './components/panelTypes'
import {
  clampTempoPercent,
  findPart,
  practiceAt,
  selectPart,
  selectSection,
  shownTempo,
  stagePart,
  stageRef,
  withShownTempo,
} from './core/settings'
import type { PartRef, Rhythm, Settings } from './core/types'
import { useKeyboardShortcuts } from './state/useKeyboardShortcuts'
import { useMetronome } from './state/useMetronome'
import { presetChanged } from './state/presetSummary'
import { lockRoomFields, useRoom } from './state/room'
import { getPresetsState, presetActions, UNDO_MS, usePresets } from './state/usePresets'
import { scoreController } from './score/scoreController'
import { deleteUnusedScores } from './score/scoreFiles'
import { useSettings, type SettingsUpdater } from './state/useSettings'
import { useSettingsHistory } from './state/useSettingsHistory'
import './App.css'

type TabId = 'quick' | 'voice' | 'sound' | 'mixer' | 'presets' | 'score'

/** The first tab is the main one: rhythm, silence, speed trainer and program. The others hold the less used setup. */
const TABS: readonly { id: TabId; label: string }[] = [
  { id: 'quick', label: 'Quick' },
  { id: 'voice', label: 'Voice' },
  { id: 'sound', label: 'Sound' },
  { id: 'mixer', label: 'Mixer' },
  { id: 'presets', label: 'Presets' },
  { id: 'score', label: 'Score' },
]
const MAIN_TAB: TabId = 'quick'
/** How long a room hint stays on screen (ms). */
const NOTICE_MS = 3500

/** Anything a click can operate. A click on none of these (empty space, a card's background) clears the selection. */
const CONTROLS = [
  'button',
  'a[href]',
  'input',
  'select',
  'textarea',
  'label',
  '[role="radio"]',
  '[role="radiogroup"]',
  '[role="slider"]',
  '[role="switch"]',
  '[role="tab"]',
  '[role="option"]',
  '[role="listbox"]',
  '[role="dialog"]',
  'dialog',
  '.ui-stepper-control',
  '.ui-slider-control',
  '.ui-select-wrap',
].join(', ')

/** Tabs whose feature is switched on get a dot, so an active trainer is never forgotten. */
function tabIndicator(tab: TabId, settings: Settings): string | null {
  switch (tab) {
    case 'quick':
      return settings.program.enabled ||
        settings.gap.enabled ||
        settings.practice.enabled
        ? 'on'
        : null
    case 'voice':
      return settings.voice.enabled || settings.voice.announceSections ? 'on' : null
    case 'mixer':
      return settings.mixer.muted ? 'muted' : null
    default:
      return null
  }
}

function TabContent({ tab, ...props }: PanelProps & { tab: TabId }) {
  switch (tab) {
    case 'quick':
      return <MainPanel {...props} />
    case 'sound':
      return <SoundPanel {...props} />
    case 'voice':
      return <VoicePanel {...props} />
    case 'mixer':
      return <MixerPanel {...props} />
    case 'presets':
      return <PresetsPanel {...props} />
    case 'score':
      // Not the playback props: the score follows the metronome on its own, without a re-render per pulse.
      return <ScorePanel settings={props.settings} onChange={props.onChange} />
  }
}

function finishedMessage(settings: Settings): string {
  const practiceStops = settings.practice.enabled && settings.practice.atTarget === 'stop'
  const programStops = settings.program.enabled && !settings.program.loop
  // The snapshot does not say which one ended playback; only name it when there is a single candidate.
  if (practiceStops && !programStops) return 'Practice finished'
  if (programStops && !practiceStops) return 'Program finished'
  return 'Finished'
}

/*
 * App re-renders on every pulse (useMetronome subscribes here), but the React Compiler caches every element whose
 * props did not change, so only the parts that receive pulse data (beat grid, status bar, flash, the open panel)
 * actually re-render. Keep the props of the other stage components to slow-changing primitives.
 */
export default function App() {
  const [settings, setSettings] = useSettings()
  // The room applies the host's state through the raw setter; everything the user does goes through `update` below.
  const roomSession = useRoom(settings, setSettings)
  const metronome = useMetronome(settings, roomSession.playback)
  const { playback } = metronome

  // A short message at the bottom of the screen (room hints for guests).
  const [notice, setNotice] = useState<{ id: number; text: string } | null>(null)
  const showNotice = useCallback((text: string) => setNotice({ id: Date.now(), text }), [])
  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(null), NOTICE_MS)
    return () => window.clearTimeout(timer)
  }, [notice])

  // Guests follow the host: their edits to the room's tempo and rhythm are undone (with a hint); the rest stays theirs.
  // Stable identity (panels pass it to effects), so it reads the latest values from refs.
  const isGuest = roomSession.isGuest
  const guestRef = useRef(isGuest)
  const settingsRef = useRef(settings)
  useEffect(() => {
    guestRef.current = isGuest
    settingsRef.current = settings
  }, [isGuest, settings])
  // Once per start: delete stored song files that neither the settings nor a preset refer to any more.
  useEffect(() => {
    void deleteUnusedScores(settingsRef.current, getPresetsState().presets)
  }, [])
  // The Score tab shows the linked song and follows the program's sections that came from it, even while closed.
  useEffect(() => {
    scoreController.sync(settings.score, settings.sections)
  }, [settings.score, settings.sections])
  const guardedUpdate = useCallback<SettingsUpdater>((fn) => {
    if (!guestRef.current) return setSettings(fn)
    if (lockRoomFields(settingsRef.current, fn(settingsRef.current)).locked) showNotice('The host controls the tempo and rhythm.')
    setSettings((prev) => lockRoomFields(prev, fn(prev)).settings)
  }, [setSettings, showNotice])
  // Every user edit is an undo step (Ctrl+Z); what a room applies is not.
  const { update, undo, redo } = useSettingsHistory(settings, guardedUpdate)
  const [tab, setTab] = useState<TabId>(MAIN_TAB)
  const { activeName, activePreset, deleted } = usePresets()
  // The setup no longer matches the active preset: its name gets a "*", so you know saving to it is worth it.
  const presetDirty = activePreset !== null && presetChanged(settings, activePreset.settings)
  // Briefly true after the header save button overwrote the active preset (its icon turns into a check).
  const [presetSaved, setPresetSaved] = useState(false)
  const tapTempo = useRef<TapTempoHandle>(null)
  const tabList = useRef<HTMLDivElement>(null)
  const idBase = useId()

  const roomPlaying = !!roomSession.playback?.playing
  // The room plays but this device does not (the browser blocked audio, or the guest stopped it here).
  const localSilent = roomSession.room?.status === 'connected' && roomPlaying && playback.status === 'stopped'

  const togglePlayback = () => {
    // Joining in, not stopping everyone: the button here shows "stopped".
    if (localSilent) {
      enableRoomAudio()
      return Promise.resolve()
    }
    if (roomSession.isGuest) {
      if (playback.status !== 'stopped') {
        metronome.stop()
        showNotice('Stopped on this device. Press play to hear the room again.')
      } else {
        showNotice('Only the host can start and stop the room.')
      }
      return Promise.resolve()
    }
    if (roomSession.toggleTransport()) return Promise.resolve()
    return metronome.toggle()
  }

  const { start: startMetronome, stop: stopMetronome, keepAwake } = metronome
  useEffect(() => {
    const command = roomSession.transport
    if (!command) return
    stopMetronome()
    if (command.playing) void startMetronome(command.startsAt ?? undefined)
  }, [startMetronome, stopMetronome, roomSession.transport])

  const inRoom = !!roomSession.room && !roomSession.room.error
  useEffect(() => {
    keepAwake(inRoom)
  }, [keepAwake, inRoom])

  // Out of a room by any route (left, the host closed it, a failed rejoin): the room's playback ends here too.
  const wasInRoom = useRef(false)
  useEffect(() => {
    if (wasInRoom.current && !inRoom) stopMetronome()
    wasInRoom.current = inRoom
  }, [inRoom, stopMetronome])

  function createRoom() {
    void metronome.prepareAudio()
    void roomSession.create()
  }

  function joinRoom(code: string) {
    void metronome.prepareAudio()
    void roomSession.join(code)
  }

  function leaveRoom() {
    roomSession.leave()
    metronome.stop()
  }

  function enableRoomAudio() {
    void metronome.prepareAudio().then((ready) => {
      if (ready) roomSession.resync()
    })
  }

  const pulse = playback.status === 'playing' ? playback.pulse : null
  // The stage shows what plays while playing (the sounding part, or the free rhythm), else the selection; the quick
  // controls and beat pads edit exactly that (stagePart), so a change is heard and seen at once.
  const shownFrom = stagePart(settings, pulse)
  const playingSection = pulse !== null ? shownFrom?.section : undefined
  const shownRhythm: Rhythm = shownFrom?.part ?? settings.current
  const shownTarget: PartRef | null = stageRef(shownFrom)
  const shownName = shownFrom
    ? [
        shownFrom.section.name.trim() || `Section ${shownFrom.sectionIndex + 1}`,
        shownFrom.section.parts.length > 1 ? `part ${shownFrom.partIndex + 1}/${shownFrom.section.parts.length}` : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : null
  const playingBpm = pulse !== null ? Math.round(pulse.bpm * 10) / 10 : null
  const playingBaseBpm = pulse !== null ? pulse.baseBpm : null
  const playingSectionName = settings.program.enabled && playingSection ? playingSection.name : null
  // A program section playing at its own tempo: the big readout, tap tempo and the tempo shortcuts show and edit that
  // tempo. Not with the speed trainer (its tempo wins) nor with the program off (picked sections play the main tempo).
  const tempoSectionId =
    settings.program.enabled && !settings.practice.enabled && playingSection && playingSection.tempo !== null
      ? playingSection.id
      : null

  const setBpm = (bpm: number) => update((prev) => withShownTempo(prev, tempoSectionId, bpm))

  function saveActivePreset() {
    if (presetActions.saveActive(settings)) setPresetSaved(true)
  }

  useEffect(() => {
    if (!presetSaved) return
    const timer = window.setTimeout(() => setPresetSaved(false), 1500)
    return () => window.clearTimeout(timer)
  }, [presetSaved])

  useKeyboardShortcuts({
    undo: () => showNotice(undo() ? 'Undone' : 'Nothing to undo'),
    redo: () => showNotice(redo() ? 'Redone' : 'Nothing to redo'),
    togglePlay: () => void togglePlayback(),
    tap: () => tapTempo.current?.tap(),
    nudgeBpm: (delta) =>
      update((prev) => withShownTempo(prev, tempoSectionId, shownTempo(prev, tempoSectionId) + delta)),
    nudgeTempoPercent: (delta) =>
      update((prev) => ({ ...prev, tempoPercent: clampTempoPercent(prev.tempoPercent + delta) })),
    toggleMute: () => update((prev) => ({ ...prev, mixer: { ...prev.mixer, muted: !prev.mixer.muted } })),
    toggleSilence: () => update((prev) => ({ ...prev, gap: { ...prev.gap, enabled: !prev.gap.enabled } })),
    toggleVoice: () => update((prev) => ({ ...prev, voice: { ...prev.voice, enabled: !prev.voice.enabled } })),
    toggleProgram: () => update((prev) => ({ ...prev, program: { ...prev.program, enabled: !prev.program.enabled } })),
    toggleSpeedTrainer: () =>
      update((prev) => ({
        ...prev,
        practice: { ...practiceAt(prev.practice, prev.bpm), enabled: !prev.practice.enabled },
      })),
    toggleFlash: () => update((prev) => ({ ...prev, visual: { ...prev.visual, flash: !prev.visual.flash } })),
    openTab: (index) => {
      const next = TABS[index]
      if (next) setTab(next.id)
    },
    closeTab: () => setTab(MAIN_TAB),
    // From no selection, "next" selects the first section and "previous" the last.
    stepSection: (delta) =>
      update((prev) => {
        const current = findPart(prev, prev.selected)?.sectionIndex
        const index =
          current === undefined
            ? delta > 0
              ? 0
              : prev.sections.length - 1
            : Math.min(Math.max(0, current + delta), prev.sections.length - 1)
        return selectSection(prev, index)
      }),
  })

  // Clicking outside every control clears the section selection (the controls go back to the free rhythm). Only
  // listened for while something is selected, since every update makes new settings.
  const hasSelection = settings.selected !== null
  useEffect(() => {
    if (!hasSelection) return
    const onClick = (e: MouseEvent) => {
      if (e.button !== 0 || !(e.target instanceof Element) || e.target.closest(CONTROLS)) return
      // The end of a text selection is not a click on empty space.
      if (!window.getSelection()?.isCollapsed) return
      update((prev) => selectPart(prev, null))
    }
    document.addEventListener('click', onClick)
    return () => document.removeEventListener('click', onClick)
  }, [hasSelection, update])

  // Keep the selected tab visible in the horizontally scrolling tab bar (phones), also after a reload.
  useEffect(() => {
    const list = tabList.current
    const selected = list?.querySelector<HTMLElement>('[aria-selected="true"]')
    if (!list || !selected || list.scrollWidth <= list.clientWidth) return
    list.scrollLeft = selected.offsetLeft - (list.clientWidth - selected.offsetWidth) / 2
  }, [tab])

  function onTabKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next: number
    switch (e.key) {
      case 'ArrowRight':
        next = (index + 1) % TABS.length
        break
      case 'ArrowLeft':
        next = (index - 1 + TABS.length) % TABS.length
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = TABS.length - 1
        break
      default:
        return
    }
    e.preventDefault()
    setTab(TABS[next].id)
    tabList.current?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus()
  }

  const tabId = (id: TabId) => `${idBase}-tab-${id}`
  const panelId = (id: TabId) => `${idBase}-panel-${id}`

  return (
    <div className="app">
      <BeatFlash pulse={settings.visual.flash ? pulse : null} />

      <header className="app__header">
        <div className="app__brand">
          <MetronomeIcon size={20} className="app__logo" />
          <h1 className="app__title">DC Metronome</h1>
        </div>
        <div className="app__header-actions">
          <span className="app__flash" title="Flash the screen on every beat, brighter on accents (F)">
            <FlashIcon size={14} />
            <Toggle
              size="sm"
              hideLabel
              label="Flash"
              checked={settings.visual.flash}
              onChange={(flash) => update((prev) => ({ ...prev, visual: { ...prev.visual, flash } }))}
            />
          </span>
          <ThemePicker />
          <RoomMenu
            room={roomSession.room}
            peers={roomSession.peers}
            isHost={roomSession.isHost}
            hostName={roomSession.hostName}
            hostOnline={roomSession.hostOnline}
            roomPlaying={roomPlaying}
            localSilent={localSilent}
            localError={playback.error}
            name={roomSession.name}
            onRename={roomSession.setName}
            onCreate={createRoom}
            onJoin={joinRoom}
            onLeave={leaveRoom}
            onCloseRoom={roomSession.closeRoom}
            onEnableAudio={enableRoomAudio}
          />
          <ShortcutsHelp />
        </div>
      </header>

      <main className="app__main">
        <section className="app__stage" aria-label="Metronome">
          <TempoControl
            settings={settings}
            onChange={update}
            playingBpm={playingBpm}
            playingBaseBpm={playingBaseBpm}
            tempoSectionId={tempoSectionId}
          />
          <Transport
            status={playback.status}
            error={playback.error}
            finished={playback.ended ? finishedMessage(settings) : null}
            onToggle={togglePlayback}
            aside={<TapTempoButton ref={tapTempo} onTempo={setBpm} />}
          />
          <BeatGrid rhythm={shownRhythm} target={shownTarget} name={shownName} onChange={update} pulse={pulse} />
          <StatusBar
            pulse={pulse}
            startTime={playback.startTime}
            sectionName={playingSectionName}
            programEnabled={settings.program.enabled}
            gap={settings.gap}
          />
        </section>

        <section className="app__settings" aria-label="Settings">
          <div className="app__tabbar">
            <div ref={tabList} className="app__tabs" role="tablist" aria-label="Settings">
              {TABS.map((t, index) => {
                const selected = t.id === tab
                const indicator = tabIndicator(t.id, settings)
                return (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    id={tabId(t.id)}
                    className="app__tab"
                    aria-selected={selected}
                    aria-controls={panelId(t.id)}
                    aria-keyshortcuts={String(index + 1)}
                    title={`${t.label} (${index + 1})`}
                    tabIndex={selected ? 0 : -1}
                    onClick={() => setTab(t.id)}
                    onKeyDown={(e) => onTabKeyDown(e, index)}
                  >
                    {t.label}
                    {/* The dot always takes its space, so switching a feature on never resizes the tab bar. */}
                    <span
                      className={`app__tab-dot${indicator !== null ? ` app__tab-dot--${indicator}` : ' app__tab-dot--off'}`}
                      aria-hidden="true"
                    />
                    {indicator !== null && <span className="sr-only">({indicator})</span>}
                  </button>
                )
              })}
            </div>
            {activeName !== null && (
              <div className="app__preset">
                <button
                  type="button"
                  className="app__active-preset"
                  title={`Active preset: ${activeName}${presetDirty ? ' (unsaved changes)' : ''}. Open the presets`}
                  onClick={() => setTab('presets')}
                >
                  <span className="app__active-preset-label">Preset</span>
                  <span className="app__active-preset-name">{activeName}</span>
                  {presetDirty && (
                    <>
                      <span className="app__active-preset-dirty" aria-hidden="true">
                        *
                      </span>
                      <span className="sr-only">, unsaved changes</span>
                    </>
                  )}
                </button>
                <IconButton
                  size="sm"
                  variant="ghost"
                  className={`app__preset-save${presetSaved ? ' is-saved' : ''}`}
                  label={
                    presetSaved
                      ? `Saved to ${activeName}`
                      : presetDirty
                        ? `Save changes to ${activeName}`
                        : `Save the current setup to ${activeName}`
                  }
                  icon={presetSaved ? <CheckIcon size={16} /> : <SaveIcon size={16} />}
                  onClick={saveActivePreset}
                />
                <span className="sr-only" role="status">
                  {presetSaved ? `Saved to ${activeName}.` : ''}
                </span>
              </div>
            )}
          </div>
          {TABS.map((t) => (
            <div
              key={t.id}
              id={panelId(t.id)}
              className={t.id === MAIN_TAB ? 'app__tabpanel app__tabpanel--main' : 'app__tabpanel'}
              role="tabpanel"
              aria-labelledby={tabId(t.id)}
              hidden={t.id !== tab}
            >
              {/* Only the open tab is mounted: panels that read playback re-render on every pulse. */}
              {t.id === tab && <TabContent tab={t.id} settings={settings} onChange={update} metronome={metronome} />}
            </div>
          ))}
        </section>
      </main>

      {notice !== null && (
        <div key={notice.id} className="app__undo app__notice" role="status">
          <span className="app__undo-text">{notice.text}</span>
          <IconButton size="sm" variant="ghost" label="Dismiss" icon={<XIcon size={16} />} onClick={() => setNotice(null)} />
        </div>
      )}

      {deleted !== null && (
        // Keyed per deletion, so the countdown line restarts when another preset is deleted.
        <div key={deleted.preset.id} className="app__undo" role="status" style={{ '--undo-ms': `${UNDO_MS}ms` } as CSSProperties}>
          <span className="app__undo-text">
            Deleted <strong>{deleted.preset.name}</strong>
          </span>
          <Button size="sm" variant="secondary" onClick={() => presetActions.undoRemove()}>
            Undo
          </Button>
          <IconButton size="sm" variant="ghost" label="Dismiss" icon={<XIcon size={16} />} onClick={() => presetActions.dismissUndo()} />
          <span className="app__undo-countdown" aria-hidden="true" />
        </div>
      )}
    </div>
  )
}
