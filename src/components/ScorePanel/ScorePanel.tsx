import { useEffect, useRef, useState, useSyncExternalStore, type ChangeEvent } from 'react'
import { SONG_FILE_ACCEPT } from '../../core/import/importSong'
import type { Settings } from '../../core/types'
import { SCORE_SPEEDS, SCORE_ZOOMS, scoreController } from '../../score/scoreController'
import type { SettingsUpdater } from '../../state/useSettings'
import { MinusIcon, PauseIcon, PlayIcon, PlusIcon, RepeatIcon, StopIcon, UploadIcon } from '../icons/icons'
import { Badge, Button, IconButton, Panel, Select, Toggle } from '../ui/ui'
import './ScorePanel.css'

/**
 * Only settings and onChange (no playback props): this panel must not re-render on every metronome pulse. The bar
 * highlight that follows the metronome is drawn by scoreController directly.
 */
export interface ScorePanelProps {
  settings: Settings
  onChange: SettingsUpdater
}

const percent = (value: number) => `${Math.round(value * 100)} %`

export function ScorePanel({ settings }: ScorePanelProps) {
  const view = useSyncExternalStore(scoreController.subscribe, scoreController.getState)
  const host = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)
  const [locateError, setLocateError] = useState<string | null>(null)
  const [locating, setLocating] = useState(false)

  useEffect(() => {
    const element = host.current
    if (!element) return
    scoreController.attach(element)
    return () => scoreController.detach(element)
  }, [])

  const { link, status, player } = view
  const ready = status === 'ready'
  const zoomIndex = (SCORE_ZOOMS as readonly number[]).indexOf(view.zoom)
  const followed = settings.sections.filter((section) => link !== null && section.scoreRange?.score === link.id).length

  async function onFilePicked(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setLocating(true)
    setLocateError(null)
    try {
      setLocateError(await scoreController.locate(file))
    } catch {
      setLocateError('The file could not be read.')
    } finally {
      setLocating(false)
    }
  }

  function zoomBy(step: number) {
    const next = SCORE_ZOOMS[zoomIndex + step]
    if (next !== undefined) scoreController.setZoom(next)
  }

  return (
    <Panel
      className="score-panel"
      title={link ? link.name : 'Score'}
      description={
        link
          ? `${link.fileName}${followed > 0 ? ` · ${followed} program section${followed === 1 ? '' : 's'} linked to its bars` : ''}`
          : 'Read and play the song you imported into the program.'
      }
      headerAction={
        link && link.format !== 'midi' ? (
          <Toggle
            label="Follow"
            checked={view.follow}
            onChange={(follow) => scoreController.setFollow(follow)}
            size="sm"
          />
        ) : null
      }
    >
      {status === 'none' && (
        <p className="score-panel__message">
          No score yet. Import a Guitar Pro or MusicXML file in <strong>Program → Import</strong> and it shows up here,
          with the bar the metronome is playing highlighted.
        </p>
      )}
      {status === 'midi' && (
        <p className="score-panel__message">
          MIDI files have no notation. Import a Guitar Pro or MusicXML version of “{link?.name}” to see the score.
        </p>
      )}
      {status === 'missing' && (
        <div className="score-panel__message">
          <p>The file “{link?.fileName}” is not stored in this browser. Pick it again to show the score.</p>
          <input
            ref={fileInput}
            type="file"
            accept={SONG_FILE_ACCEPT}
            hidden
            aria-label="Song file"
            onChange={(event) => void onFilePicked(event)}
          />
          <Button
            variant="primary"
            icon={<UploadIcon />}
            disabled={locating}
            onClick={() => fileInput.current?.click()}
          >
            {locating ? 'Reading…' : 'Locate file…'}
          </Button>
          {locateError && (
            <p className="score-panel__error" role="alert">
              {locateError}
            </p>
          )}
        </div>
      )}
      {status === 'error' && (
        <div className="score-panel__message">
          <p className="score-panel__error" role="alert">
            {view.error}
          </p>
          <Button onClick={() => scoreController.retry()}>Try again</Button>
        </div>
      )}

      {(status === 'loading' || status === 'ready') && (
        <div className="score-panel__toolbar" role="toolbar" aria-label="Score player">
          <div className="score-panel__group">
            <Button
              variant="primary"
              size="sm"
              icon={player === 'playing' ? <PauseIcon size={18} /> : <PlayIcon size={18} />}
              disabled={!ready || player === 'loading'}
              onClick={() => void scoreController.playPause()}
              title="Play the score with its own sounds (stops the metronome)"
            >
              {player === 'playing' ? 'Pause' : player === 'loading' ? 'Loading…' : 'Play'}
            </Button>
            <IconButton
              size="sm"
              variant="secondary"
              label="Stop and go back to the start"
              icon={<StopIcon size={18} />}
              disabled={player === 'off' || player === 'loading'}
              onClick={() => scoreController.stop()}
            />
            <Button
              size="sm"
              variant={view.loop ? 'primary' : 'ghost'}
              icon={<RepeatIcon size={18} />}
              aria-pressed={view.loop}
              onClick={() => scoreController.setLoop(!view.loop)}
              title="Play the score again when it ends"
            >
              Loop
            </Button>
          </div>
          <div className="score-panel__group">
            <Select
              label="Speed"
              value={String(view.speed)}
              options={SCORE_SPEEDS.map((speed) => ({ value: String(speed), label: percent(speed) }))}
              onChange={(value) => scoreController.setSpeed(Number(value))}
            />
            {view.tracks.length > 1 && (
              <Select
                label="Track"
                value={String(view.track)}
                options={view.tracks.map((track) => ({ value: String(track.index), label: track.name }))}
                onChange={(value) => scoreController.setTrack(Number(value))}
              />
            )}
          </div>
          <div className="score-panel__group score-panel__zoom" role="group" aria-label="Zoom">
            <IconButton
              size="sm"
              label="Zoom out"
              icon={<MinusIcon size={16} />}
              disabled={zoomIndex <= 0}
              onClick={() => zoomBy(-1)}
            />
            <span className="score-panel__zoom-value" aria-live="polite">
              {percent(view.zoom)}
            </span>
            <IconButton
              size="sm"
              label="Zoom in"
              icon={<PlusIcon size={16} />}
              disabled={zoomIndex < 0 || zoomIndex >= SCORE_ZOOMS.length - 1}
              onClick={() => zoomBy(1)}
            />
          </div>
          {status === 'loading' && <Badge>Loading score…</Badge>}
          {view.error && status === 'ready' && (
            <p className="score-panel__error" role="alert">
              {view.error}
            </p>
          )}
        </div>
      )}

      {/* scoreController puts the rendered score here (and takes it back when the tab closes). */}
      <div ref={host} className="score-panel__host" />
    </Panel>
  )
}
