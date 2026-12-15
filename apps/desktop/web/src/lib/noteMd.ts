// note paneli için küçük Markdown çözümleyici. HTML üretmez (XSS yok): bloklar ve biçimli metin parçaları döner,
// bileşen onları metin olarak çizer. Ham HTML yazılırsa düz metin görünür. Bağlantılar yalnızca http(s)/mailto.
// Desteklenen: # başlıklar (1–6), paragraf (satır sonları korunur), - / * / + / 1. listeler (iç içe), - [ ] yapılacak,
// > alıntı, ``` kod bloğu, --- çizgi, | tablo |; satır içi **kalın**, *italik*, ~~üstü çizili~~, `kod`, [ad](url),
// çıplak http(s) bağlantıları. `_` ile vurgu yok (snake_case adları bozulmasın).

export interface Span {
  text: string
  bold?: boolean
  italic?: boolean
  strike?: boolean
  code?: boolean
  href?: string
}

export type Align = 'left' | 'center' | 'right' | null

export type Block =
  | { k: 'h'; level: number; spans: Span[] }
  | { k: 'p'; lines: Span[][] }
  | { k: 'li'; depth: number; marker: string | null; todo: boolean | null; line: number; spans: Span[] }
  | { k: 'quote'; lines: Span[][] }
  | { k: 'code'; lang: string; text: string }
  | { k: 'hr' }
  | { k: 'table'; align: Align[]; head: Span[][]; rows: Span[][][] }
  | { k: 'gap' }

type Style = Omit<Span, 'text'>

// Sıra önemli: kod > bağlantı > çıplak url > kalın > üstü çizili > italik.
const INLINE =
  /(`+)([^`]|[^`][\s\S]*?[^`])\1(?!`)|\[([^\]\n]+)\]\(\s*([^)\s]+)\s*\)|(https?:\/\/[^\s<>"'`)\]]+)|\*\*(?=\S)([\s\S]*?\S)\*\*|~~(?=\S)([\s\S]*?\S)~~|\*(?=[^\s*])([\s\S]*?[^\s*])\*/g

export function safeHref(url: string): string | null {
  return /^(https?:\/\/|mailto:)/i.test(url) ? url : null
}

export function inline(s: string, style: Style = {}): Span[] {
  const out: Span[] = []
  const push = (text: string, st: Style) => {
    if (!text) return
    const last = out[out.length - 1]
    if (last && sameStyle(last, st)) last.text += text
    else out.push({ text, ...st })
  }
  let last = 0
  for (const m of s.matchAll(new RegExp(INLINE.source, 'g'))) {
    const start = m.index!
    let text = m[0]
    if (m[5]) text = m[5].replace(/[.,;:!?]+$/, '') // cümle sonu noktalaması bağlantıya dahil değil
    push(s.slice(last, start), style)
    if (m[2] !== undefined) {
      const body = m[2].length > 2 && m[2].startsWith(' ') && m[2].endsWith(' ') ? m[2].slice(1, -1) : m[2]
      push(body, { ...style, code: true })
    } else if (m[3] !== undefined) {
      const href = safeHref(m[4])
      for (const sp of inline(m[3], href ? { ...style, href } : style)) push(sp.text, rest(sp))
      if (!href) push(` (${m[4]})`, style)
    } else if (m[5]) {
      push(text, { ...style, href: text })
    } else if (m[6] !== undefined) {
      for (const sp of inline(m[6], { ...style, bold: true })) push(sp.text, rest(sp))
    } else if (m[7] !== undefined) {
      for (const sp of inline(m[7], { ...style, strike: true })) push(sp.text, rest(sp))
    } else if (m[8] !== undefined) {
      for (const sp of inline(m[8], { ...style, italic: true })) push(sp.text, rest(sp))
    }
    last = start + text.length
  }
  push(s.slice(last), style)
  return out
}

function rest(sp: Span): Style {
  const { text: _, ...st } = sp
  return st
}

function sameStyle(a: Style, b: Style): boolean {
  return (
    !!a.bold === !!b.bold &&
    !!a.italic === !!b.italic &&
    !!a.strike === !!b.strike &&
    !!a.code === !!b.code &&
    a.href === b.href
  )
}

const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+#.-]*)/
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/
const HR = /^\s{0,3}([-*_])(\s*\1){2,}\s*$/
const QUOTE = /^\s{0,3}>\s?(.*)$/
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/
const TODO = /^\[([ xX])\]\s?(.*)$/
const TABLE_SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/

function cells(line: string): string[] {
  let s = line.trim()
  if (s.startsWith('|')) s = s.slice(1)
  if (s.endsWith('|') && !s.endsWith('\\|')) s = s.slice(0, -1)
  // \| kaçışlı boru hücreyi bölmez (lookbehind yok: eski WebKit desteklemiyor)
  return s
    .replace(/\\\|/g, '\u0000')
    .split('|')
    .map((c) => c.trim().replace(/\u0000/g, '|'))
}

function special(line: string, next: string | undefined): boolean {
  return (
    FENCE.test(line) ||
    HEADING.test(line) ||
    HR.test(line) ||
    QUOTE.test(line) ||
    ITEM.test(line) ||
    (line.includes('|') && next !== undefined && TABLE_SEP.test(next) && next.includes('-'))
  )
}

export function parseNote(text: string): Block[] {
  const src = text.replace(/\r\n?/g, '\n').split('\n')
  const out: Block[] = []
  let i = 0
  while (i < src.length) {
    const line = src[i]
    let m: RegExpMatchArray | null

    if (!line.trim()) {
      if (out.length && out[out.length - 1].k !== 'gap') out.push({ k: 'gap' })
      i++
      continue
    }

    if ((m = line.match(FENCE))) {
      const fence = m[1]
      const body: string[] = []
      i++
      const close = (l: string) => {
        const t = l.trim()
        return t.length >= fence.length && t === fence[0].repeat(t.length)
      }
      while (i < src.length && !close(src[i])) {
        body.push(src[i])
        i++
      }
      i++ // kapanış (yoksa metin sonu)
      out.push({ k: 'code', lang: m[2] ?? '', text: body.join('\n') })
      continue
    }

    if ((m = line.match(HEADING))) {
      out.push({ k: 'h', level: m[1].length, spans: inline(m[2]) })
      i++
      continue
    }

    if (HR.test(line)) {
      out.push({ k: 'hr' })
      i++
      continue
    }

    if (QUOTE.test(line)) {
      const lines: Span[][] = []
      while (i < src.length && (m = src[i].match(QUOTE))) {
        lines.push(inline(m[1]))
        i++
      }
      out.push({ k: 'quote', lines })
      continue
    }

    if ((m = line.match(ITEM))) {
      const depth = Math.min(6, Math.floor(m[1].replace(/\t/g, '  ').length / 2))
      const ordered = /\d/.test(m[2])
      const t = m[3].match(TODO)
      out.push({
        k: 'li',
        depth,
        marker: ordered ? m[2] : null,
        todo: t ? t[1] !== ' ' : null,
        line: i,
        spans: inline(t ? t[2] : m[3]),
      })
      i++
      continue
    }

    const next = src[i + 1]
    if (line.includes('|') && next !== undefined && TABLE_SEP.test(next) && next.includes('-')) {
      const head = cells(line)
      const align: Align[] = cells(next).map((c) =>
        c.startsWith(':') && c.endsWith(':') ? 'center' : c.endsWith(':') ? 'right' : c.startsWith(':') ? 'left' : null,
      )
      i += 2
      const rows: Span[][][] = []
      while (i < src.length && src[i].trim() && src[i].includes('|')) {
        const r = cells(src[i])
        rows.push(head.map((_, c) => inline(r[c] ?? '')))
        i++
      }
      out.push({ k: 'table', align: head.map((_, c) => align[c] ?? null), head: head.map((h) => inline(h)), rows })
      continue
    }

    const lines: Span[][] = []
    while (i < src.length && src[i].trim() && (lines.length === 0 || !special(src[i], src[i + 1]))) {
      lines.push(inline(src[i].trim()))
      i++
    }
    out.push({ k: 'p', lines })
  }
  if (out.length && out[out.length - 1].k === 'gap') out.pop()
  return out
}

/** `line` numaralı satırdaki "- [ ]" kutusunu işaretle / kaldır. */
export function toggleTodo(text: string, line: number): string {
  const lines = text.split('\n')
  if (line < 0 || line >= lines.length) return text
  lines[line] = lines[line].replace(
    /^(\s*(?:[-*+]|\d{1,9}[.)])\s+\[)([ xX])\]/,
    (_, a: string, c: string) => `${a}${c === ' ' ? 'x' : ' '}]`,
  )
  return lines.join('\n')
}
