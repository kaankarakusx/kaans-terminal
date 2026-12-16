// URL ↔ sorgu parametreleri (Params tablosu). Değerler yazıldığı gibi kalır (kodlamayı Rust yapar: encode_loose).

export interface Split {
  base: string
  params: [string, string][]
  hash: string
}

export function splitUrl(url: string): Split {
  let hash = ''
  const h = url.indexOf('#')
  if (h >= 0) {
    hash = url.slice(h)
    url = url.slice(0, h)
  }
  const q = url.indexOf('?')
  if (q < 0) return { base: url, params: [], hash }
  const params = url
    .slice(q + 1)
    .split('&')
    .filter((p) => p !== '')
    .map((p): [string, string] => {
      const eq = p.indexOf('=')
      return eq < 0 ? [p, ''] : [p.slice(0, eq), p.slice(eq + 1)]
    })
  return { base: url.slice(0, q), params, hash }
}

export function joinUrl(s: Split): string {
  const q = s.params
    .filter(([k, v]) => k !== '' || v !== '')
    .map(([k, v]) => (v === '' ? k : `${k}=${v}`))
    .join('&')
  return s.base + (q ? `?${q}` : '') + s.hash
}

/** URL'deki sorguyu verilen parametrelerle değiştirir */
export function withParams(url: string, params: [string, string][]): string {
  return joinUrl({ ...splitUrl(url), params })
}

/** Metindeki `{{değişken}}` adları */
export function varNames(text: string): string[] {
  const out: string[] = []
  for (const m of text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) if (!out.includes(m[1])) out.push(m[1])
  return out
}

/** Vurgulama için parçalar: düz metin ya da değişken */
export function varParts(text: string): { text: string; name?: string }[] {
  const out: { text: string; name?: string }[] = []
  let last = 0
  for (const m of text.matchAll(/\{\{\s*([^{}]+?)\s*\}\}/g)) {
    if (m.index > last) out.push({ text: text.slice(last, m.index) })
    out.push({ text: m[0], name: m[1] })
    last = m.index + m[0].length
  }
  if (last < text.length) out.push({ text: text.slice(last) })
  return out
}

export const DYNAMIC_VARS = ['$guid', '$randomUUID', '$timestamp', '$isoTimestamp', '$randomInt']
