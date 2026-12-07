import { editedPart, sanitizeSettings } from '../core/settings'
import { stableJson } from '../core/stableJson'
import type { Settings } from '../core/types'

function plural(count: number, word: string): string {
  return `${count} ${word}${count === 1 ? '' : 's'}`
}

/** One line about what a preset plays: "120 BPM · 4 sections · gap 2:1 · voice". */
export function describeSettings(s: Settings): string {
  const section = editedPart(s)
  const parts = [
    s.practice.enabled ? `${s.practice.startBpm} → ${s.practice.targetBpm} BPM` : `${s.bpm} BPM`,
    s.program.enabled ? `program, ${plural(s.sections.length, 'section')}` : `${section.beatsPerBar}/${section.beatUnit}`,
  ]
  if (s.tempoPercent !== 100) parts.push(`${s.tempoPercent} %`)
  if (s.gap.enabled) parts.push(`gap ${s.gap.playBars}:${s.gap.muteBars}`)
  if (s.voice.enabled) parts.push('voice')
  return parts.join(' · ')
}

/** Default name for saving the current setup. */
export function suggestedName(s: Settings): string {
  const section = editedPart(s)
  return s.program.enabled
    ? `Program, ${plural(s.sections.length, 'section')}`
    : `${s.bpm} BPM ${section.beatsPerBar}/${section.beatUnit}`
}

/**
 * Settings after loading a saved preset: everything from the preset but the volumes. The program is bound to the
 * preset: its sections, selection and "play only" picks come back exactly as saved, whether program mode was on or
 * off when it was saved.
 */
export function applyPreset(prev: Settings, preset: Settings): Settings {
  // Volumes belong to the room and the headphones, not to the exercise.
  return { ...sanitizeSettings(preset), mixer: prev.mixer }
}

/** Settings in the form presets are compared in (see presetChanged). */
function comparable(s: Settings): string {
  return stableJson({ ...s, mixer: undefined, selected: undefined, loopSections: undefined })
}

/**
 * Whether the settings differ from a saved preset in anything loading it would bring back, i.e. whether saving to it
 * would change it. The volumes are never loaded, and the selected or picked sections are where you look in the
 * program, not changes to it.
 */
export function presetChanged(settings: Settings, preset: Settings): boolean {
  return comparable(settings) !== comparable(sanitizeSettings(preset))
}
