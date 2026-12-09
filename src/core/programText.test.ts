import { describe, expect, it } from 'vitest'
import { MAX_SECTION_PARTS, MAX_SECTION_REPEATS, MAX_SECTIONS, SUBDIVISIONS } from './constants'
import { parseProgram, programToText, SUBDIVISION_TOKENS, toSections, type ParsedSection } from './programText'

function sections(text: string): ParsedSection[] {
  const result = parseProgram(text)
  if (!result.ok) throw new Error(`${result.error} at ${result.at}`)
  return result.sections
}

function error(text: string): { error: string; at: number } {
  const result = parseProgram(text)
  if (result.ok) throw new Error(`"${text}" parsed`)
  return result
}

/** "2/4x1+4/4x2 *3" for a section of two parts repeated 3 times. */
const brief = (list: ParsedSection[]) =>
  list.map(
    (s) =>
      s.parts.map((p) => `${p.beatsPerBar}/${p.beatUnit}x${p.bars}`).join('+') + (s.repeats !== 1 ? ` *${s.repeats}` : ''),
  )

describe('parseProgram', () => {
  it('reads signatures with bar counts, in order, one section each', () => {
    expect(brief(sections('3/8x3,4/4x2'))).toEqual(['3/8x3', '4/4x2'])
  })

  it('defaults to one bar and ignores spaces, empty items and other separators', () => {
    expect(brief(sections(' 4/4 , 3/4 x 2 ;\n 5/8*3 ,, '))).toEqual(['4/4x1', '3/4x2', '5/8x3'])
  })

  it('reads tempos, accent groupings and names', () => {
    expect(sections('intro:7/8(2+2+3)x4@140')).toEqual([
      { name: 'intro', parts: [{ beatsPerBar: 7, beatUnit: 8, grouping: [2, 2, 3], subdivision: null, bars: 4 }], repeats: 1, tempo: 140 },
    ])
    // The modifiers may come in any order.
    expect(sections('4/4@90x2')[0]).toMatchObject({ parts: [{ bars: 2 }], tempo: 90 })
  })

  it('makes a group one section of mixed meters, repeated', () => {
    expect(brief(sections('[2/4, 4/4]x4'))).toEqual(['2/4x1+4/4x1 *4'])
    expect(brief(sections('3/4, [3/4x2, 4/4]x2, 6/8'))).toEqual(['3/4x1', '3/4x2+4/4x1 *2', '6/8x1'])
    expect(brief(sections('[6/8]'))).toEqual(['6/8x1'])
  })

  it('names a group and gives it a tempo, in any order after the brackets', () => {
    expect(sections('riff:[7/8(2+2+3), 4/4x2]@150x3')).toEqual([
      {
        name: 'riff',
        parts: [
          { beatsPerBar: 7, beatUnit: 8, grouping: [2, 2, 3], subdivision: null, bars: 1 },
          { beatsPerBar: 4, beatUnit: 4, grouping: null, subdivision: null, bars: 2 },
        ],
        repeats: 3,
        tempo: 150,
      },
    ])
  })

  it('reads subdivisions after "~", as tokens or names, in any order with the other modifiers', () => {
    const subs = (text: string) => sections(text).map((sec) => sec.parts.map((p) => p.subdivision))
    expect(subs('4/4~8x8@140, 3/4~3, 4/4x2~16, 7/8(2+2+3)~swing, 2/4~5, 6/8~6')).toEqual([
      ['eighths'],
      ['triplets'],
      ['sixteenths'],
      ['swing'],
      ['quintuplets'],
      ['sextuplets'],
    ])
    expect(subs('4/4~gallop, 4/4~rgallop, 4/4~Reverse-Gallop, 4/4~dottedx2, 4/4 ~ swing x 2, 4/4~quarter, 4/4~4, 4/4')).toEqual([
      ['gallop'],
      ['reverse-gallop'],
      ['reverse-gallop'],
      ['dotted'],
      ['swing'],
      ['quarter'],
      ['quarter'],
      [null],
    ])
    expect(sections('4/4~swingx3')[0].parts[0].bars).toBe(3)
  })

  it('gives the parts of a group its subdivision unless they set their own', () => {
    const subs = (text: string) => sections(text).map((sec) => sec.parts.map((p) => p.subdivision))
    expect(subs('[2/4, 4/4~16]~8x3')).toEqual([['eighths', 'sixteenths']])
    expect(subs('[2/4, 4/4~4]~3')).toEqual([['triplets', 'quarter']])
    expect(subs('[[2/4]~8x2, 3/4]')).toEqual([['eighths', 'eighths', null]])
    expect(sections('[2/4, 4/4]x3~8@90')[0]).toMatchObject({ repeats: 3, tempo: 90 })
  })

  it('writes nested groups out in place', () => {
    expect(brief(sections('[[2/4]x2, 3/4]x2'))).toEqual(['2/4x1+2/4x1+3/4x1 *2'])
  })

  it('reports what is wrong and where', () => {
    expect(error('')).toMatchObject({ error: expect.stringContaining('at least one') })
    expect(error('4/5')).toMatchObject({ error: 'The beat unit must be 2, 4, 8 or 16', at: 2 })
    expect(error('17/4').error).toContain('1–16')
    expect(error('4/4x0').error).toContain('at least once')
    expect(error('4/4@20').error).toContain('Tempo')
    expect(error('7/8(3+3)').error).toContain('add up to 7')
    expect(error('3/4(swing)')).toMatchObject({ error: expect.stringContaining('even number of beats'), at: 3 })
    expect(error('6/8(swing)').error).toContain('over 2 or 4')
    expect(error('4/4(swing+2)').error).toContain('")"')
    expect(error('4/4~7')).toMatchObject({ error: expect.stringContaining('Unknown subdivision: "~7"'), at: 3 })
    expect(error('4/4~foo').error).toContain('~8, ~3, ~16')
    expect(error('4/4~').error).toContain('Unknown subdivision: nothing')
    expect(error('4/4~8~3').error).toContain('","')
    expect(error('4/4 3/4').error).toContain('","')
    expect(error('[4/4').error).toContain(']')
    expect(error('[]').error).toContain('Empty')
    expect(error('4/4x1000').error).toContain('bars')
    expect(error('verse 4/4').error).toContain(':')
    expect(error('[2/4@90, 4/4]').error).toContain('after the group')
    expect(error('[a:2/4, 4/4]').error).toContain('Name the whole group')
    expect(error(`[4/4]x${MAX_SECTION_REPEATS + 1}`).error).toContain(`${MAX_SECTION_REPEATS}`)
    expect(error(`[[4/4]x${MAX_SECTION_PARTS + 1}]`).error).toContain(`${MAX_SECTION_PARTS} parts`)
    expect(error(Array.from({ length: MAX_SECTIONS + 1 }, () => '4/4').join(',')).error).toContain(`${MAX_SECTIONS}`)
  })
})

describe('toSections', () => {
  it('builds sections with the usual accents or the written grouping', () => {
    const [a, b, c] = toSections(sections('6/8x2, 7/8(2+2+3), chorus:4/4@150'))
    expect(a).toMatchObject({ name: 'Section 1', parts: [{ beatsPerBar: 6, beatUnit: 8, bars: 2 }], repeats: 1, tempo: null })
    expect(a.parts[0].beats).toEqual(['accent', 'normal', 'normal', 'medium', 'normal', 'normal'])
    expect(b.parts[0].beats).toEqual(['accent', 'normal', 'medium', 'normal', 'medium', 'normal', 'normal'])
    expect(c).toMatchObject({ name: 'chorus', tempo: 150 })
    expect(new Set([a.id, b.id, c.id]).size).toBe(3)
  })

  it('builds the written subdivisions, beats only where none is written', () => {
    const [a, b] = toSections(sections('4/4~8, [3/4, 2/4~swing]'))
    expect(a.parts[0].subdivision).toBe('eighths')
    expect(b.parts.map((p) => p.subdivision)).toEqual(['quarter', 'swing'])
  })

  it('builds swing accents (the click on 2 and 4 only) from (swing), in any case and spacing', () => {
    const [plain, swing, spaced] = toSections(sections('4/4, 4/4(swing)x8, [2/4( Swing )]x2'))
    expect(plain.parts[0].beats).toEqual(['accent', 'normal', 'normal', 'normal'])
    expect(swing.parts[0]).toMatchObject({ beats: ['mute', 'accent', 'mute', 'accent'], bars: 8 })
    expect(spaced.parts[0].beats).toEqual(['mute', 'accent'])
  })

  it('keeps the parts and repeats of a group', () => {
    const [mixed] = toSections(sections('[2/4, 4/4x2]x3'), 5)
    expect(mixed).toMatchObject({
      name: 'Section 5',
      parts: [
        { beatsPerBar: 2, beatUnit: 4, bars: 1 },
        { beatsPerBar: 4, beatUnit: 4, bars: 2 },
      ],
      repeats: 3,
    })
    expect(mixed.parts[0].id).not.toBe(mixed.parts[1].id)
  })
})

describe('programToText', () => {
  it('round-trips through the parser', () => {
    const text =
      'intro:4/4x4, 3/8x3@180, 7/8(2+2+3)x2, 6/8(6), 3/4, riff:[2/4, 4/4x2]x4@150, [5/8]x2, [3/4, 4/4], 4/4(swing)x8, [2/4(swing), 6/4(swing)]'
    expect(programToText(toSections(sections(text)))).toBe(text)
  })

  it('writes subdivisions, once after a group whose parts all share one', () => {
    const text = '4/4~8x8@140, 3/4~3, [2/4, 4/4]~16x3, [2/4~swing, 4/4], 7/8(2+2+3)~rgallop, [6/8~6, 6/8~dotted]x2, 4/4'
    expect(programToText(toSections(sections(text)))).toBe(text)
    expect(programToText(toSections(sections('[2/4~8, 4/4~8], [2/4~4, 4/4]~8')))).toBe('[2/4, 4/4]~8, [2/4, 4/4~8]')
  })

  it('leaves out a section tempo equal to the main tempo', () => {
    const program = toSections(sections('verse:4/4x4@120, chorus:4/4x4@140, 3/4'))
    expect(programToText(program, 120)).toBe('verse:4/4x4, chorus:4/4x4@140, 3/4')
    expect(programToText(program, 140)).toBe('verse:4/4x4@120, chorus:4/4x4, 3/4')
  })
})

describe('SUBDIVISION_TOKENS', () => {
  it('has a token for every subdivision offered, and no more', () => {
    expect(Object.keys(SUBDIVISION_TOKENS).sort()).toEqual(SUBDIVISIONS.map((s) => s.id).sort())
  })
})
