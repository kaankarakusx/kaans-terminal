/**
 * Claude Code'un `dark` (ve `dark-daltonized`) teması kullanıcı mesajının zeminini sabit, nötr bir griyle çizer
 * (`ESC[48;2;R;G;Bm`; sürümden sürüme değişir: 55 → 50, üzerine gelince 70 → 61). Bu gri temaya uymaz. Burada
 * terminal çıktısı xterm'e gitmeden önce koyu nötr gri zeminler palet rengine çevrilir; CSS de o palet sınıfını
 * temanın vurgu rengiyle boyar (TerminalPane):
 *   - koyu gri (zemin)        → `ESC[100m`     (ANSI 8 zemin, `.xterm-bg-8`; dark-ansi teması da bunu kullanır)
 *   - biraz açık gri (hover)  → `ESC[48;5;239m` (`.xterm-bg-239`; WebGL çizicide yine gri görünür)
 * Yalnızca tek başına gelen `48;2;r;g;b` dizileri değişir (başka parametreyle birleşmiş SGR'ye dokunulmaz).
 * Parça sınırında yarım kalan bir ESC dizisi bir sonraki parçaya kadar tutulur.
 */

/** Nötr sayılması için kanallar arası en büyük fark */
const MAX_SPREAD = 4
/** Zemin sayılan aralık (ortalama kanal değeri) */
const BASE_MIN = 44
const BASE_MAX = 57
/** Üzerine gelince sayılan aralık */
const HOVER_MAX = 76

const ESC = 0x1b
const enc = new TextEncoder()
const BASE = enc.encode('\x1b[100m')
const HOVER = enc.encode('\x1b[48;5;239m')
const PREFIX = enc.encode('\x1b[48;2;')
/** `ESC[48;2;255;255;255m` = 20 bayt; daha uzun yarım dizi bizim aradığımız olamaz */
const MAX_SEQ = 20

/** Gri değeri için yerine konacak dizi; değilse null. */
export function tintFor(r: number, g: number, b: number): Uint8Array | null {
  if (Math.max(r, g, b) - Math.min(r, g, b) > MAX_SPREAD) return null
  const l = (r + g + b) / 3
  if (l >= BASE_MIN && l <= BASE_MAX) return BASE
  if (l > BASE_MAX && l <= HOVER_MAX) return HOVER
  return null
}

/** `i`'de `ESC[48;2;r;g;bm` varsa {uzunluk, yerine}; dizi henüz bitmediyse 'partial'; değilse null. */
function match(buf: Uint8Array, i: number): { len: number; out: Uint8Array | null } | 'partial' | null {
  for (let k = 0; k < PREFIX.length; k++) {
    if (i + k >= buf.length) return 'partial'
    if (buf[i + k] !== PREFIX[k]) return null
  }
  const nums = [0, 0, 0]
  let n = 0
  let digits = 0
  for (let j = i + PREFIX.length; j < i + MAX_SEQ + 1; j++) {
    if (j >= buf.length) return 'partial'
    const c = buf[j]
    if (c >= 0x30 && c <= 0x39) {
      if (++digits > 3) return null
      nums[n] = nums[n] * 10 + (c - 0x30)
    } else if (c === 0x3b && n < 2 && digits > 0) {
      n++
      digits = 0
    } else if (c === 0x6d && n === 2 && digits > 0) {
      return { len: j + 1 - i, out: tintFor(nums[0], nums[1], nums[2]) }
    } else {
      return null
    }
  }
  return null
}

export class GrayTint {
  private carry: Uint8Array | null = null

  /** Bir çıktı parçasını çevirir. Sonda yarım kalan ESC dizisi saklanır, sonraki parçayla birlikte döner. */
  push(chunk: Uint8Array): Uint8Array {
    let buf = chunk
    if (this.carry) {
      buf = new Uint8Array(this.carry.length + chunk.length)
      buf.set(this.carry)
      buf.set(chunk, this.carry.length)
      this.carry = null
    }
    let parts: Uint8Array[] | null = null
    let from = 0
    let i = buf.indexOf(ESC)
    while (i !== -1) {
      const m = match(buf, i)
      if (m === 'partial') {
        this.carry = buf.slice(i)
        break
      }
      if (m && m.out) {
        parts ??= []
        parts.push(buf.subarray(from, i), m.out)
        from = i + m.len
        i = buf.indexOf(ESC, from)
      } else {
        i = buf.indexOf(ESC, i + 1)
      }
    }
    const end = this.carry ? buf.length - this.carry.length : buf.length
    if (!parts) return from === 0 && end === buf.length ? buf : buf.subarray(from, end)
    parts.push(buf.subarray(from, end))
    const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0))
    let o = 0
    for (const p of parts) {
      out.set(p, o)
      o += p.length
    }
    return out
  }

  /** Saklanan yarım diziyi olduğu gibi verir (yeni parça gelmezse takılı kalmasın). */
  flush(): Uint8Array | null {
    const c = this.carry
    this.carry = null
    return c
  }

  get pending(): boolean {
    return this.carry !== null
  }
}
