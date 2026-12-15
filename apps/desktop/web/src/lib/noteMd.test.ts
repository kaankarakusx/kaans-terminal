import { describe, expect, it } from 'vitest'
import { inline, parseNote, toggleTodo } from './noteMd'

describe('noteMd inline', () => {
  it('biçimler', () => {
    expect(inline('a **b** *c* ~~d~~ `e`')).toEqual([
      { text: 'a ' },
      { text: 'b', bold: true },
      { text: ' ' },
      { text: 'c', italic: true },
      { text: ' ' },
      { text: 'd', strike: true },
      { text: ' ' },
      { text: 'e', code: true },
    ])
  })
  it('iç içe ve kod içinde biçim yok', () => {
    expect(inline('**a *b* c**')).toEqual([{ text: 'a ', bold: true }, { text: 'b', bold: true, italic: true }, { text: ' c', bold: true }])
    expect(inline('`**x**`')).toEqual([{ text: '**x**', code: true }])
  })
  it('bağlantılar: yalnızca http(s)/mailto', () => {
    expect(inline('[site](https://x.dev) ok')).toEqual([{ text: 'site', href: 'https://x.dev' }, { text: ' ok' }])
    expect(inline('[bad](javascript:alert(1))')[0].href).toBeUndefined()
    expect(inline('see https://a.b/c.')).toEqual([{ text: 'see ' }, { text: 'https://a.b/c', href: 'https://a.b/c' }, { text: '.' }])
  })
  it('snake_case ve tek yıldız bozulmaz', () => {
    expect(inline('my_var_name 2 * 3')).toEqual([{ text: 'my_var_name 2 * 3' }])
  })
  it('HTML düz metin kalır', () => {
    expect(inline('<img src=x onerror=1>')).toEqual([{ text: '<img src=x onerror=1>' }])
  })
})

describe('noteMd blocks', () => {
  it('başlık, liste, yapılacak, alıntı, çizgi', () => {
    const b = parseNote('# T\n- a\n  - b\n1. c\n- [x] d\n> q\n---\npara\nline2')
    expect(b.map((x) => x.k)).toEqual(['h', 'li', 'li', 'li', 'li', 'quote', 'hr', 'p'])
    expect(b[2]).toMatchObject({ depth: 1, marker: null, todo: null })
    expect(b[3]).toMatchObject({ marker: '1.' })
    expect(b[4]).toMatchObject({ todo: true, line: 4 })
    expect(b[7]).toMatchObject({ lines: [[{ text: 'para' }], [{ text: 'line2' }]] })
  })
  it('kod bloğu olduğu gibi', () => {
    const b = parseNote('```ts\nconst a = **1**\n\n# not heading\n```\nafter')
    expect(b[0]).toEqual({ k: 'code', lang: 'ts', text: 'const a = **1**\n\n# not heading' })
    expect(b[1].k).toBe('p')
  })
  it('kapanmayan kod bloğu metin sonuna kadar', () => {
    expect(parseNote('```\nx')).toEqual([{ k: 'code', lang: '', text: 'x' }])
  })
  it('tablo', () => {
    const b = parseNote('| a | b |\n|:--|--:|\n| 1 | x\\|y |')
    expect(b[0]).toMatchObject({ k: 'table', align: ['left', 'right'] })
    if (b[0].k !== 'table') throw new Error()
    expect(b[0].rows[0][1]).toEqual([{ text: 'x|y' }])
  })
  it('ardışık boş satırlar tek boşluk', () => {
    expect(parseNote('a\n\n\n\nb\n\n').map((x) => x.k)).toEqual(['p', 'gap', 'p'])
  })
})

describe('toggleTodo', () => {
  it('işaretler ve kaldırır', () => {
    expect(toggleTodo('x\n- [ ] a', 1)).toBe('x\n- [x] a')
    expect(toggleTodo('  * [X] a', 0)).toBe('  * [ ] a')
    expect(toggleTodo('- a', 0)).toBe('- a')
  })
})
