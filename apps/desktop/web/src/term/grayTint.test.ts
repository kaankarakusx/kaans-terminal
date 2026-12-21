import { describe, expect, it } from 'vitest'
import { GrayTint, tintFor } from './grayTint'

const enc = new TextEncoder()
const dec = new TextDecoder()
const run = (t: GrayTint, ...chunks: string[]) => chunks.map((c) => dec.decode(t.push(enc.encode(c)))).join('')

describe('GrayTint', () => {
  it('Claude kullanıcı mesajı grilerini palet zeminine çevirir (eski ve yeni sürüm)', () => {
    for (const g of [50, 55]) {
      expect(run(new GrayTint(), `a\x1b[48;2;${g};${g};${g}mhi`)).toBe('a\x1b[100mhi')
    }
    for (const g of [61, 70]) {
      expect(run(new GrayTint(), `\x1b[48;2;${g};${g};${g}m`)).toBe('\x1b[48;5;239m')
    }
  })

  it('renkli, çok koyu ya da açık zeminlere ve yazı rengine dokunmaz', () => {
    const t = new GrayTint()
    for (const s of [
      '\x1b[48;2;0;0;0m',
      '\x1b[48;2;20;20;20m',
      '\x1b[48;2;120;120;120m',
      '\x1b[48;2;65;30;30m',
      '\x1b[38;2;50;50;50m',
      '\x1b[1;48;2;50;50;50m',
      '\x1b[48;2;50;50m',
    ]) {
      expect(run(t, s)).toBe(s)
    }
  })

  it('parça sınırında bölünen diziyi birleştirir', () => {
    const t = new GrayTint()
    expect(run(t, 'x\x1b[48;2;5', '0;50;50my')).toBe('x\x1b[100my')
    expect(run(t, 'a\x1b', '[48;2;50;50;50m')).toBe('a\x1b[100m')
    expect(run(t, 'b\x1b', '[31mc')).toBe('b\x1b[31mc')
  })

  it('yarım dizi flush ile olduğu gibi verilir', () => {
    const t = new GrayTint()
    expect(run(t, 'z\x1b[48')).toBe('z')
    expect(t.pending).toBe(true)
    expect(dec.decode(t.flush()!)).toBe('\x1b[48')
    expect(t.pending).toBe(false)
  })

  it('değişiklik yoksa aynı diziyi döndürür', () => {
    const t = new GrayTint()
    const b = enc.encode('plain \x1b[31mred\x1b[0m')
    expect(t.push(b)).toBe(b)
  })

  it('nötr aralığı', () => {
    expect(tintFor(52, 50, 49)).not.toBeNull()
    expect(tintFor(60, 50, 50)).toBeNull()
  })
})
