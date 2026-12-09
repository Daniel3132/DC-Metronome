import { useEffect, useId, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { getSubdivision, SUBDIVISIONS } from '../../core/constants'
import type { SubdivisionId } from '../../core/types'
import { ChevronDownIcon } from '../icons/icons'
import { RhythmNotation } from '../RhythmNotation/RhythmNotation'
import './SubdivisionPicker.css'

interface SubdivisionPickerProps {
  value: SubdivisionId
  onChange: (value: SubdivisionId) => void
  className?: string
  /** Visible field label; defaults to 'Subdivision'. */
  label?: string
  /** Keep the label for screen readers only. */
  hideLabel?: boolean
}

/** Options per row in the popup; arrow up/down move by a row. */
const COLUMNS = 3

/** Space between the trigger and the popup, and the least space kept to the window edges (px). */
const GAP = 4
const EDGE = 8

/**
 * Where the popup goes (fixed, in window coordinates): below the trigger, or above when the window has no room under
 * it; left-aligned with it, or right-aligned when it would run past the right edge; always inside the window.
 */
function popupPosition(trigger: DOMRect, width: number, height: number): CSSProperties {
  const fitsBelow = trigger.bottom + GAP + height + EDGE <= window.innerHeight
  const fitsAbove = trigger.top - GAP - height >= EDGE
  const top = fitsBelow || !fitsAbove ? trigger.bottom + GAP : trigger.top - GAP - height
  const alignEnd = trigger.left + width > window.innerWidth - EDGE
  const left = alignEnd ? trigger.right - width : trigger.left
  return {
    top: Math.max(EDGE, Math.min(top, window.innerHeight - height - EDGE)),
    left: Math.max(EDGE, Math.min(left, window.innerWidth - width - EDGE)),
  }
}

/**
 * Compact subdivision picker: a select-like button showing the current rhythm in notation, opening a grid of all
 * subdivisions (notation + name). The popup floats over everything (rendered in the page body, so no box around the
 * picker can clip or cover it) and takes no space: below the trigger, or above when the window has no room under it.
 */
export function SubdivisionPicker({ value, onChange, className, label = 'Subdivision', hideLabel = false }: SubdivisionPickerProps) {
  const [open, setOpen] = useState(false)
  // Null until measured: the first render is laid out transparent, then placed before it is painted.
  const [position, setPosition] = useState<CSSProperties | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const list = useRef<HTMLDivElement>(null)
  const labelId = useId()
  const listId = useId()
  const current = getSubdivision(value)

  function close(refocus: boolean) {
    setOpen(false)
    setPosition(null)
    if (refocus) trigger.current?.focus()
  }

  // Close on a press outside the picker and its popup; the trigger toggles itself.
  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (root.current?.contains(target) || list.current?.contains(target)) return
      setOpen(false)
      setPosition(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  // Place the popup next to the trigger, follow it while the page scrolls or resizes, and focus the selected rhythm.
  useLayoutEffect(() => {
    if (!open) return
    const place = () => {
      const box = list.current
      const rect = trigger.current?.getBoundingClientRect()
      if (box && rect) setPosition(popupPosition(rect, box.offsetWidth, box.offsetHeight))
    }
    place()
    list.current?.querySelector<HTMLElement>('[aria-selected="true"]')?.focus({ preventScroll: true })
    window.addEventListener('resize', place)
    // Capture: any scrolling ancestor moves the trigger.
    window.addEventListener('scroll', place, true)
    return () => {
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [open])

  function pick(id: SubdivisionId) {
    if (id !== value) onChange(id)
    close(true)
  }

  function onOptionKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let target: number
    switch (e.key) {
      case 'ArrowRight':
        target = index + 1
        break
      case 'ArrowLeft':
        target = index - 1
        break
      case 'ArrowDown':
        target = index + COLUMNS
        break
      case 'ArrowUp':
        target = index - COLUMNS
        break
      case 'Home':
        target = 0
        break
      case 'End':
        target = SUBDIVISIONS.length - 1
        break
      case 'Escape':
        e.preventDefault()
        e.stopPropagation()
        close(true)
        return
      case 'Tab':
        // The popup lives at the end of the page: back on the trigger first, so Tab goes on from there.
        close(true)
        return
      default:
        return
    }
    e.preventDefault()
    const clamped = Math.min(Math.max(0, target), SUBDIVISIONS.length - 1)
    list.current?.querySelectorAll<HTMLButtonElement>('[role="option"]')[clamped]?.focus()
  }

  return (
    <div ref={root} className={['subdivision-picker', className].filter(Boolean).join(' ')}>
      <span id={labelId} className={hideLabel ? 'sr-only' : 'ui-field-label'}>
        {label}
      </span>
      <button
        ref={trigger}
        type="button"
        className="subdivision-picker__trigger"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={`Subdivision: ${current.label}`}
        title={current.label}
        onClick={() => (open ? close(false) : setOpen(true))}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault()
            setOpen(true)
          }
        }}
      >
        <RhythmNotation subdivision={value} height={26} className="subdivision-picker__notation" />
        <ChevronDownIcon className="subdivision-picker__chevron" size={18} />
      </button>

      {open &&
        createPortal(
          <div
            ref={list}
            id={listId}
            role="listbox"
            aria-labelledby={labelId}
            className="subdivision-picker__list"
            // Transparent, not hidden, until placed: hidden elements cannot take the focus given to the selected rhythm.
            style={position ?? { top: 0, left: 0, opacity: 0 }}
          >
            {SUBDIVISIONS.map((sub, index) => {
              const selected = sub.id === value
              return (
                <button
                  key={sub.id}
                  type="button"
                  role="option"
                  aria-selected={selected}
                  tabIndex={selected ? 0 : -1}
                  className="subdivision-picker__option"
                  onClick={() => pick(sub.id)}
                  onKeyDown={(e) => onOptionKeyDown(e, index)}
                >
                  <RhythmNotation subdivision={sub.id} height={26} />
                  <span className="subdivision-picker__name">{sub.label}</span>
                </button>
              )
            })}
          </div>,
          document.body,
        )}
    </div>
  )
}
