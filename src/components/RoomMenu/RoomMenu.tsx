import { useEffect, useId, useRef, useState, type FormEvent } from 'react'
import { MAX_NAME_LENGTH, parseRoomCode, type RoomPeer, type RoomSnapshot } from '../../state/room'
import { Badge, Button, IconButton } from '../ui/ui'
import { CheckIcon, XIcon } from '../icons/icons'
import './RoomMenu.css'

interface RoomMenuProps {
  room: RoomSnapshot | null
  /** Everyone connected, this device first. */
  peers: RoomPeer[]
  /** This device created the room: it controls tempo, rhythm and play/stop, and may close the room. */
  isHost: boolean
  /** The host's name, or null while unknown. */
  hostName: string | null
  hostOnline: boolean
  /** The room is playing (whether or not this device is). */
  roomPlaying: boolean
  /** The room plays but this device is silent (audio blocked, or stopped here). */
  localSilent: boolean
  /** The local engine's error (e.g. the browser blocked audio). */
  localError: string | null
  /** This device's display name ('' = a generated "Guest" name). */
  name: string
  onRename: (name: string) => void
  onCreate: () => void
  onJoin: (code: string) => void
  onLeave: () => void
  onCloseRoom: () => void
  onEnableAudio: () => void
}

export function RoomMenu({
  room, peers, isHost, hostName, hostOnline, roomPlaying, localSilent, localError, name, onRename, onCreate, onJoin, onLeave,
  onCloseRoom, onEnableAudio,
}: RoomMenuProps) {
  const id = useId()
  const popoverId = `${id}-room`
  const titleId = `${id}-title`
  const popover = useRef<HTMLDivElement>(null)
  const [code, setCode] = useState('')
  const [copied, setCopied] = useState(false)
  const [copyError, setCopyError] = useState('')
  const [nameDraft, setNameDraft] = useState<string | null>(null)
  const [confirmClose, setConfirmClose] = useState(false)

  function playbackLine(): string {
    if (!isHost && !hostOnline) return hostName ? `${hostName} (the host) is offline. The room follows again when they return.` : 'Waiting for the host…'
    if (localSilent) return 'The room is playing, but not on this device.'
    if (roomPlaying) return isHost ? 'Playing for everyone.' : `Playing · following ${hostName ?? 'the host'}.`
    return isHost ? 'Stopped. Press Start to play for everyone.' : `Stopped · ${hostName ?? 'the host'} starts the playback.`
  }

  function commitName() {
    if (nameDraft !== null && nameDraft !== name) onRename(nameDraft)
    setNameDraft(null)
  }

  // Opened from an invite link: show the room so the guest can enable audio. The URL keeps ?room= while in a room,
  // so this runs on load only, not on every status change.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('room')) {
      try { popover.current?.showPopover() } catch { /* Already open, or the browser is navigating away. */ }
    }
  }, [])

  // A failed join (an invite to a closed room, a bad configuration) should be seen, not hidden behind the button.
  useEffect(() => {
    if (!room?.error) return
    try { popover.current?.showPopover() } catch { /* Already open. */ }
  }, [room?.error])

  async function copyInvite() {
    if (!room?.inviteUrl) return
    try {
      await navigator.clipboard.writeText(room.inviteUrl)
      setCopied(true)
      setCopyError('')
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setCopyError('Copy was blocked by the browser. Select and copy the link above.')
    }
  }

  function join(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onJoin(code)
  }

  return (
    <>
      <Button variant={room?.status === 'connected' ? 'secondary' : 'ghost'} size="sm" popoverTarget={popoverId}>
        {room?.status === 'reconnecting' ? 'Room · Reconnecting' : localSilent ? 'Room · Tap to hear' : room?.status === 'connected' ? 'Room · Live' : 'Room'}
      </Button>
      <div ref={popover} id={popoverId} popover="auto" className="room-menu" role="dialog" aria-labelledby={titleId}>
        <header className="room-menu__header">
          <div>
            <h2 id={titleId}>Metronome room</h2>
            <p>Share a live rhythm with people you invite.</p>
          </div>
          <IconButton label="Close" size="sm" icon={<XIcon size={18} />} popoverTarget={popoverId} popoverTargetAction="hide" />
        </header>

        {room && (room.status === 'connected' || room.status === 'reconnecting') ? (
          <div className="room-menu__active">
            <div className={`room-menu__status${room.status === 'reconnecting' ? ' is-reconnecting' : ''}`} role="status">
              <span aria-hidden="true" /> {room.status === 'connected' ? 'Connected' : 'Reconnecting…'}
            </div>
            <div className={`room-menu__playback${localSilent ? ' is-silent' : ''}`}>
              <p role="status">{playbackLine()}</p>
              {localSilent && (
                <>
                  {localError && <p className="room-menu__hint">Your browser needs a tap before it plays sound.</p>}
                  <Button variant="primary" size="md" onClick={onEnableAudio}>Tap to hear the room</Button>
                </>
              )}
            </div>
            <label className="room-menu__label" htmlFor={`${id}-invite`}>Invite link</label>
            <input id={`${id}-invite`} className="room-menu__input" readOnly value={room.inviteUrl} onFocus={(event) => event.currentTarget.select()} />
            <div className="room-menu__code-row">
              <span>Room code <strong>{room.code}</strong></span>
              <Button variant="secondary" size="sm" onClick={() => void copyInvite()} icon={copied ? <CheckIcon size={16} /> : undefined}>
                {copied ? 'Copied' : 'Copy invite'}
              </Button>
            </div>
            {copyError && <p className="room-menu__error" role="status">{copyError}</p>}

            <section className="room-menu__people" aria-labelledby={`${id}-people`}>
              <h3 id={`${id}-people`} className="room-menu__label">
                Connected <span className="room-menu__count">{peers.length}</span>
              </h3>
              <ul className="room-menu__peers">
                {peers.map((peer) => (
                  <li key={peer.actor} className={`room-menu__peer${peer.isYou ? ' is-you' : ''}`}>
                    <span className="room-menu__avatar" aria-hidden="true">{peer.name.slice(0, 1).toUpperCase()}</span>
                    <span className="room-menu__peer-name">{peer.name}</span>
                    {peer.isHost && <Badge tone="accent">Host</Badge>}
                    {peer.isYou && <Badge>You</Badge>}
                  </li>
                ))}
              </ul>
              <form
                className="room-menu__rename"
                onSubmit={(event) => {
                  event.preventDefault()
                  commitName()
                }}
              >
                <label className="room-menu__label" htmlFor={`${id}-name`}>Your name</label>
                <input
                  id={`${id}-name`}
                  className="room-menu__input"
                  value={nameDraft ?? name}
                  placeholder={peers.find((peer) => peer.isYou)?.name ?? 'Your name'}
                  maxLength={MAX_NAME_LENGTH}
                  autoComplete="nickname"
                  onChange={(event) => setNameDraft(event.currentTarget.value)}
                  onBlur={commitName}
                />
              </form>
            </section>

            <p className="room-menu__note">
              {isHost
                ? 'You are the host: your tempo, rhythm, program and start/stop play for everyone. Sounds and mixer stay local to each person; trainers pause.'
                : 'The host controls tempo, rhythm, the program and start/stop. Your sounds and mixer stay yours; your own program comes back when you leave.'}
            </p>
            <div className="room-menu__exit">
              <Button variant="ghost" size="sm" onClick={onLeave}>Leave room</Button>
              {isHost && !confirmClose && (
                <Button variant="danger" size="sm" disabled={room.status !== 'connected'} onClick={() => setConfirmClose(true)}>
                  Close room
                </Button>
              )}
            </div>
            {isHost && confirmClose && (
              <div className="room-menu__confirm" role="alertdialog" aria-labelledby={`${id}-confirm`}>
                <p id={`${id}-confirm`}>Close the room for everyone? Everyone is disconnected and the invite link stops working.</p>
                <div className="room-menu__exit">
                  <Button variant="ghost" size="sm" onClick={() => setConfirmClose(false)}>Cancel</Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setConfirmClose(false)
                      onCloseRoom()
                    }}
                  >
                    Close for everyone
                  </Button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="room-menu__actions">
            {room?.error && <p className="room-menu__error" role="alert">{room.error}</p>}
            {room?.status === 'connecting' && !room.error && <p className="room-menu__note" role="status">Connecting to room {room.code}…</p>}
            <Button variant="primary" size="md" onClick={onCreate}>Create a room</Button>
            <div className="room-menu__divider"><span>or join an existing room</span></div>
            <form onSubmit={join} className="room-menu__join">
              <label className="room-menu__label" htmlFor={`${id}-code`}>Room code</label>
              <div className="room-menu__code-row">
                <input
                  id={`${id}-code`}
                  className="room-menu__input room-menu__input--code"
                  value={code}
                  onChange={(event) => setCode(event.currentTarget.value)}
                  placeholder="Room code or invite link"
                  autoComplete="off"
                  spellCheck={false}
                />
                <Button variant="secondary" size="sm" type="submit" disabled={parseRoomCode(code) === null}>Join</Button>
              </div>
            </form>
            <p className="room-menu__note">Room sync is temporary. Rooms end when everyone leaves.</p>
          </div>
        )}
      </div>
    </>
  )
}
