// cURL komutu ↔ istek. Tarayıcının "Copy as cURL (bash)" çıktısı ve elle yazılan komutlar.

import { auth, kv, request, type ApiRequest, type Auth, type Kv } from './types'
import { splitUrl, withParams } from './url'

/** Kabuk benzeri bölme: '…', "…", $'…', \ kaçışları, satır sonu devamları */
export function shellWords(input: string): string[] {
  const s = input.replace(/\\\r?\n/g, ' ')
  const out: string[] = []
  let cur = ''
  let has = false
  let i = 0
  while (i < s.length) {
    const c = s[i]
    if (/\s/.test(c)) {
      if (has) out.push(cur)
      cur = ''
      has = false
      i++
    } else if (c === "'") {
      const end = s.indexOf("'", i + 1)
      cur += s.slice(i + 1, end < 0 ? s.length : end)
      has = true
      i = end < 0 ? s.length : end + 1
    } else if (c === '$' && s[i + 1] === "'") {
      i += 2
      while (i < s.length && s[i] !== "'") {
        if (s[i] === '\\' && i + 1 < s.length) {
          const n = s[i + 1]
          const map: Record<string, string> = { n: '\n', t: '\t', r: '\r', "'": "'", '\\': '\\', '"': '"', '0': '\0' }
          if (n === 'u' || n === 'x') {
            const len = n === 'u' ? 4 : 2
            const hex = s.slice(i + 2, i + 2 + len)
            cur += String.fromCharCode(parseInt(hex, 16))
            i += 2 + len
            continue
          }
          cur += map[n] ?? '\\' + n
          i += 2
        } else cur += s[i++]
      }
      has = true
      i++
    } else if (c === '"') {
      i++
      while (i < s.length && s[i] !== '"') {
        if (s[i] === '\\' && i + 1 < s.length && '"\\$`\n'.includes(s[i + 1])) {
          cur += s[i + 1]
          i += 2
        } else cur += s[i++]
      }
      has = true
      i++
    } else if (c === '\\' && i + 1 < s.length) {
      cur += s[i + 1]
      has = true
      i += 2
    } else {
      cur += c
      has = true
      i++
    }
  }
  if (has) out.push(cur)
  return out
}

export function looksLikeCurl(text: string): boolean {
  return /^\s*curl(\.exe)?\s/i.test(text)
}

/** Değer alan seçenekler (bilinmeyen bir sonraki kelimeyi URL sanmasın) */
const WITH_ARG = new Set([
  '-o', '--output', '-m', '--max-time', '--connect-timeout', '-w', '--write-out', '-x', '--proxy', '-U',
  '--proxy-user', '--cacert', '--cert', '--key', '-E', '-r', '--range', '--retry', '-c', '--cookie-jar',
  '--resolve', '-T', '--upload-file', '--limit-rate', '-K', '--config',
])

/** cURL komutunu isteğe çevirir. Hata varsa fırlatır. */
export function parseCurl(text: string): ApiRequest {
  const words = shellWords(text.trim())
  if (!words.length || !/^curl(\.exe)?$/i.test(words[0])) throw new Error('not a curl command')
  let method: string | null = null
  let url = ''
  const headers: Kv[] = []
  const data: string[] = []
  const form: Kv[] = []
  const notes: string[] = []
  let get = false
  let head = false
  let json = false
  let a: Auth = auth('inherit')

  // -XPOST, -HAccept:… ve -sSL gibi birleşik kısa seçenekleri ayırır
  const args: string[] = []
  for (const w of words.slice(1)) {
    if (w.length > 2 && /^-[A-Za-z]/.test(w)) {
      const first = w[1]
      if ('XHdFuAbeomwx'.includes(first)) args.push(`-${first}`, w.slice(2))
      else if (/^-[A-Za-z]+$/.test(w)) for (const ch of w.slice(1)) args.push(`-${ch}`)
      else args.push(w)
    } else args.push(w)
  }

  for (let i = 0; i < args.length; i++) {
    const w = args[i]
    const next = () => args[++i] ?? ''
    const eqArg = w.startsWith('--') && w.includes('=') ? w.slice(w.indexOf('=') + 1) : null
    const name = eqArg !== null ? w.slice(0, w.indexOf('=')) : w
    const val = () => (eqArg !== null ? eqArg : next())
    switch (name) {
      case '-X': case '--request': method = val().toUpperCase(); break
      case '-H': case '--header': {
        const h = val()
        const c = h.indexOf(':')
        if (c > 0) headers.push(kv(h.slice(0, c).trim(), h.slice(c + 1).trim()))
        break
      }
      case '-d': case '--data': case '--data-raw': case '--data-binary': case '--data-ascii': {
        const d = val()
        if (d.startsWith('@') && name !== '--data-raw') notes.push(`body was read from a file (${d.slice(1)}): paste its content`)
        else data.push(d)
        break
      }
      case '--data-urlencode': {
        const d = val()
        const eq = d.indexOf('=')
        data.push(eq < 0 ? encodeURIComponent(d) : `${d.slice(0, eq)}=${encodeURIComponent(d.slice(eq + 1))}`)
        break
      }
      case '--json': json = true; data.push(val()); break
      case '-F': case '--form': case '--form-string': {
        const f = val()
        const eq = f.indexOf('=')
        const k = eq < 0 ? f : f.slice(0, eq)
        const v = eq < 0 ? '' : f.slice(eq + 1)
        if (v.startsWith('@') && name !== '--form-string') notes.push(`form field "${k}" was a file (${v.slice(1)}): file upload is not supported yet`)
        else form.push(kv(k, v))
        break
      }
      case '-u': case '--user': {
        const u = val()
        const c = u.indexOf(':')
        a = { ...auth('basic'), username: c < 0 ? u : u.slice(0, c), password: c < 0 ? '' : u.slice(c + 1) }
        break
      }
      case '-b': case '--cookie': headers.push(kv('Cookie', val())); break
      case '-A': case '--user-agent': headers.push(kv('User-Agent', val())); break
      case '-e': case '--referer': headers.push(kv('Referer', val())); break
      case '-G': case '--get': get = true; break
      case '-I': case '--head': head = true; break
      case '--url': url = val(); break
      default:
        if (WITH_ARG.has(name)) {
          if (eqArg === null) next()
        } else if (!w.startsWith('-') && !url) url = w
    }
  }
  if (!url) throw new Error('no URL in the curl command')

  const req = request({ url, headers, auth: a })
  if (notes.length) req.notes = notes
  const ctIdx = headers.findIndex((h) => h.key.toLowerCase() === 'content-type')
  const ct = ctIdx >= 0 ? headers[ctIdx].value.toLowerCase() : ''

  if (get && data.length) {
    const s = splitUrl(req.url)
    req.url = withParams(req.url, [...s.params, ...data.join('&').split('&').filter(Boolean).map((p): [string, string] => {
      const eq = p.indexOf('=')
      return eq < 0 ? [p, ''] : [p.slice(0, eq), p.slice(eq + 1)]
    })])
  } else if (form.length) {
    req.body = { mode: 'form', raw: '', form }
    // Sınır (boundary) olmadan elle yazılmış multipart başlığı isteği bozar: Rust kendisi ekler
    if (ctIdx >= 0 && ct.startsWith('multipart/')) headers.splice(ctIdx, 1)
  } else if (data.length) {
    const raw = data.join('&')
    if (json || ct.includes('json') || (!ct && /^\s*[[{]/.test(raw))) {
      req.body = { mode: 'json', raw: pretty(raw), form: [] }
      if (json && ctIdx < 0) headers.push(kv('Content-Type', 'application/json'), kv('Accept', 'application/json'))
    } else if (ct.includes('x-www-form-urlencoded') || (!ct && /^[^\s=&]+=[^\s]*(&[^\s=&]+=[^\s]*)*$/.test(raw))) {
      req.body = {
        mode: 'urlencoded',
        raw: '',
        form: raw.split('&').filter(Boolean).map((p) => {
          const eq = p.indexOf('=')
          const dec = (x: string) => {
            try { return decodeURIComponent(x.replace(/\+/g, ' ')) } catch { return x }
          }
          return eq < 0 ? kv(dec(p), '') : kv(dec(p.slice(0, eq)), dec(p.slice(eq + 1)))
        }),
      }
    } else if (ct.includes('xml')) req.body = { mode: 'xml', raw, form: [] }
    else req.body = { mode: 'text', raw, form: [] }
  }

  req.method = method ?? (head ? 'HEAD' : (data.length && !get) || form.length ? 'POST' : 'GET')
  req.name = nameFor(req.method, req.url)
  return req
}

function pretty(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}

/** Adresten kısa istek adı: son yol parçası */
export function nameFor(method: string, url: string): string {
  const path = splitUrl(url).base.replace(/^[a-z]+:\/\/[^/]+/i, '').replace(/\/+$/, '')
  const last = path.split('/').filter(Boolean).slice(-2).join('/')
  return `${method.toLowerCase()} ${last || url.replace(/^[a-z]+:\/\//i, '').split(/[/?#]/)[0] || 'request'}`.slice(0, 80)
}

const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`

/** İsteği cURL komutuna çevirir (değişkenler `{{…}}` olduğu gibi kalır) */
export function toCurl(req: ApiRequest, effective: Auth): string {
  const parts = ['curl']
  if (req.method !== 'GET') parts.push('-X', req.method)
  let url = req.url
  const lines: string[] = []
  for (const h of req.headers) if (h.enabled && h.key) lines.push(`-H ${q(`${h.key}: ${h.value}`)}`)
  const hasAuthHeader = req.headers.some((h) => h.enabled && h.key.toLowerCase() === 'authorization')
  if (effective.type === 'bearer' && effective.token && !hasAuthHeader) lines.push(`-H ${q(`Authorization: Bearer ${effective.token}`)}`)
  if (effective.type === 'basic' && !hasAuthHeader) lines.push(`-u ${q(`${effective.username}:${effective.password}`)}`)
  if (effective.type === 'apikey' && effective.key) {
    if (effective.place === 'query') url += `${url.includes('?') ? '&' : '?'}${encodeURIComponent(effective.key)}=${encodeURIComponent(effective.value)}`
    else lines.push(`-H ${q(`${effective.key}: ${effective.value}`)}`)
  }
  const b = req.body
  const hasCt = req.headers.some((h) => h.enabled && h.key.toLowerCase() === 'content-type')
  const ctFor: Partial<Record<string, string>> = { json: 'application/json', xml: 'application/xml', html: 'text/html', javascript: 'application/javascript', text: 'text/plain' }
  if (ctFor[b.mode]) {
    if (!hasCt) lines.push(`-H ${q(`Content-Type: ${ctFor[b.mode]}`)}`)
    if (b.raw) lines.push(`--data-raw ${q(b.raw)}`)
  } else if (b.mode === 'urlencoded') {
    for (const f of b.form) if (f.enabled && f.key) lines.push(`--data-urlencode ${q(`${f.key}=${f.value}`)}`)
  } else if (b.mode === 'form') {
    for (const f of b.form) if (f.enabled && f.key) lines.push(`--form-string ${q(`${f.key}=${f.value}`)}`)
  }
  parts.push(q(url))
  return [parts.join(' '), ...lines].join(' \\\n  ')
}
