import { makeId } from '../settings'
import type { ScoreFormat } from '../types'
import { readMidiBars } from './midi'
import { barsToProgram, type ImportResult } from './toProgram'

/** What the file picker accepts. */
export const SONG_FILE_ACCEPT = '.mid,.midi,.gp,.gp3,.gp4,.gp5,.gpx,.musicxml,.xml,.mxl'

/** Song files larger than this are refused (a long Guitar Pro file is a few hundred KB). */
const MAX_SONG_BYTES = 20 * 1024 * 1024

/** The file a song was read from, to keep it for the Score tab. */
export interface SongSource {
  /** Content id (contentId). */
  id: string
  fileName: string
  format: ScoreFormat
  bytes: Uint8Array
}

export interface ImportedSong extends ImportResult {
  /** File name without its extension: the suggested preset name. */
  name: string
  source: SongSource
}

/** The file name without its extension. */
export function baseName(fileName: string): string {
  const dot = fileName.lastIndexOf('.')
  return (dot > 0 ? fileName.slice(0, dot) : fileName).trim() || 'Imported song'
}

function isMidi(bytes: Uint8Array): boolean {
  return bytes[0] === 0x4d && bytes[1] === 0x54 && bytes[2] === 0x68 && bytes[3] === 0x64 // "MThd"
}

/** MusicXML: its extensions, or XML text (also after a byte order mark). Compressed .mxl is a zip like .gp. */
export function songFormat(fileName: string, bytes: Uint8Array): ScoreFormat {
  if (isMidi(bytes)) return 'midi'
  if (/\.(musicxml|xml|mxl)$/i.test(fileName)) return 'musicxml'
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0
  return bytes[start] === 0x3c ? 'musicxml' : 'guitarpro' // "<"
}

/**
 * The id a song file is stored under: the first 32 hex digits of its SHA-256, so the same file imported twice is
 * stored once. A random id where the browser offers no hashing (pages not served over https).
 */
export async function contentId(bytes: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle
  if (!subtle) return makeId()
  try {
    const digest = new Uint8Array(await subtle.digest('SHA-256', bytes as Uint8Array<ArrayBuffer>))
    return [...digest.subarray(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join('')
  } catch {
    return makeId()
  }
}

/**
 * Read a MIDI, Guitar Pro or MusicXML file into program sections (named sections, signature changes, tempo changes),
 * each with its place in the file (scoreRange). MIDI is recognized by its header; anything else is handed to
 * alphaTab's reader (loaded on demand). Throws an Error with a message for the user when the file cannot be read.
 */
export async function importSong(file: File): Promise<ImportedSong> {
  if (file.size > MAX_SONG_BYTES) throw new Error('The file is too large.')
  const bytes = new Uint8Array(await file.arrayBuffer())
  const name = baseName(file.name)
  const format = songFormat(file.name, bytes)
  const source: SongSource = { id: await contentId(bytes), fileName: file.name, format, bytes }
  if (format === 'midi') return { name, source, ...barsToProgram(readMidiBars(bytes), 'Intro', source.id) }

  let bars
  try {
    const { readGuitarProBars } = await import('./guitarPro')
    bars = (await readGuitarProBars(bytes)).bars
  } catch (error) {
    // The reader's own message is technical; keep it for the console.
    console.warn('Could not read the song file', error)
    throw new Error(
      'This file could not be read. Use a MIDI (.mid), Guitar Pro (.gp, .gpx, .gp3–.gp5) or MusicXML (.musicxml, .xml, .mxl) file.',
      { cause: error },
    )
  }
  return { name, source, ...barsToProgram(bars, 'Intro', source.id) }
}
