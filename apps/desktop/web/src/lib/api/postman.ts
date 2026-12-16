// Postman'den geçiş: Collection v2.0 / v2.1 ve Environment / Globals JSON dışa aktarımları.
// Çevrilemeyen parçalar (script, dosya alanı, OAuth…) isteğin `notes` listesine yazılır; hiçbiri sessizce kaybolmaz.

import { auth, collection, folder, kv, request, uid, type ApiRequest, type Auth, type BodyMode, type Collection, type Environment, type Item, type Kv } from './types'
import { looksLikeCurl, parseCurl } from './curl'
import { splitUrl } from './url'

type Json = Record<string, unknown>
const obj = (v: unknown): Json | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Json) : null)
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : [])
const str = (v: unknown): string => (typeof v === 'string' ? v : v == null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v))

export interface Imported {
  collections: Collection[]
  environments: Environment[]
  /** Yalnızca istek (cURL) */
  requests: ApiRequest[]
  warnings: string[]
}

function kvs(list: unknown): Kv[] {
  return arr(list)
    .map(obj)
    .filter((x): x is Json => !!x && (x.key != null || x.value != null))
    .map((x) => kv(str(x.key), str(x.value), x.disabled !== true))
}

/** v2.1: [{key, value}], v2.0: {key: value} */
function authParam(a: Json, type: string, key: string): string {
  const p = a[type]
  if (Array.isArray(p)) return str(p.map(obj).find((x) => x?.key === key)?.value)
  const o = obj(p)
  return o ? str(o[key]) : ''
}

function convertAuth(v: unknown, fallback: Auth['type'], notes: string[]): Auth {
  const a = obj(v)
  if (!a) return auth(fallback)
  const type = str(a.type)
  switch (type) {
    case 'noauth': return auth('none')
    case 'bearer': return { ...auth('bearer'), token: authParam(a, 'bearer', 'token') }
    case 'basic': return { ...auth('basic'), username: authParam(a, 'basic', 'username'), password: authParam(a, 'basic', 'password') }
    case 'apikey':
      return {
        ...auth('apikey'),
        key: authParam(a, 'apikey', 'key'),
        value: authParam(a, 'apikey', 'value'),
        place: authParam(a, 'apikey', 'in') === 'query' ? 'query' : 'header',
      }
    default:
      notes.push(`${type || 'unknown'} auth is not supported yet: set it up again`)
      return auth(fallback)
  }
}

function convertUrl(u: unknown): { url: string; off: Kv[] } {
  if (typeof u === 'string') return { url: u, off: [] }
  const o = obj(u)
  if (!o) return { url: '', off: [] }
  const query = arr(o.query).map(obj).filter((x): x is Json => !!x)
  const off = query.filter((x) => x.disabled === true).map((x) => kv(str(x.key), str(x.value), false))
  let url = str(o.raw)
  if (!url) {
    const host = Array.isArray(o.host) ? o.host.map(str).join('.') : str(o.host)
    const path = Array.isArray(o.path) ? o.path.map((p) => (typeof p === 'string' ? p : str(obj(p)?.value))).join('/') : str(o.path)
    const proto = o.protocol ? `${str(o.protocol)}://` : ''
    const port = o.port ? `:${str(o.port)}` : ''
    const on = query.filter((x) => x.disabled !== true).map((x) => (x.value == null ? str(x.key) : `${str(x.key)}=${str(x.value)}`))
    url = `${proto}${host}${port}${path ? `/${path}` : ''}${on.length ? `?${on.join('&')}` : ''}`
  } else if (off.length) {
    // raw bazen kapalı parametreleri de içerir: onları URL'den çıkar
    const s = splitUrl(url)
    const offKeys = new Set(off.map((k) => `${k.key}=${k.value}`))
    const params = s.params.filter(([k, v]) => !offKeys.has(`${k}=${v}`))
    if (params.length !== s.params.length) url = s.base + (params.length ? `?${params.map(([k, v]) => (v ? `${k}=${v}` : k)).join('&')}` : '') + s.hash
  }
  // Postman'in yol değişkenleri (:id) bizde {{id}} değil; olduğu gibi kalır ama not düşülür
  return { url, off }
}

function convertRequest(item: Json, warnings: string[]): ApiRequest {
  const notes: string[] = []
  const r = typeof item.request === 'string' ? { url: item.request, method: 'GET' } : (obj(item.request) ?? {})
  const { url, off } = convertUrl(r.url)
  let headers: Kv[]
  if (typeof r.header === 'string') {
    headers = r.header
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean)
      .map((l) => {
        const c = l.indexOf(':')
        return c < 0 ? kv(l, '') : kv(l.slice(0, c).trim(), l.slice(c + 1).trim())
      })
  } else headers = kvs(r.header)

  const req = request({
    name: str(item.name) || 'request',
    method: (str(r.method) || 'GET').toUpperCase(),
    url,
    offParams: off,
    headers,
    auth: convertAuth(r.auth, 'inherit', notes),
  })

  const b = obj(r.body)
  if (b && b.disabled !== true) {
    const mode = str(b.mode)
    if (mode === 'raw') {
      const lang = str(obj(obj(b.options)?.raw)?.language)
      const ct = headers.find((h) => h.key.toLowerCase() === 'content-type')?.value.toLowerCase() ?? ''
      const m: BodyMode = (['json', 'xml', 'html', 'javascript', 'text'] as const).find((x) => x === lang) ??
        (ct.includes('json') ? 'json' : ct.includes('xml') ? 'xml' : 'text')
      req.body = { mode: m, raw: str(b.raw), form: [] }
    } else if (mode === 'urlencoded') req.body = { mode: 'urlencoded', raw: '', form: kvs(b.urlencoded) }
    else if (mode === 'formdata') {
      const form: Kv[] = []
      for (const f of arr(b.formdata).map(obj)) {
        if (!f) continue
        if (f.type === 'file') notes.push(`form field "${str(f.key)}" is a file: file upload is not supported yet`)
        else form.push(kv(str(f.key), str(f.value), f.disabled !== true))
      }
      req.body = { mode: 'form', raw: '', form }
      const i = headers.findIndex((h) => h.key.toLowerCase() === 'content-type' && h.value.toLowerCase().startsWith('multipart/'))
      if (i >= 0) headers.splice(i, 1)
    } else if (mode === 'graphql') {
      const g = obj(b.graphql) ?? {}
      let variables: unknown = {}
      try {
        variables = g.variables ? JSON.parse(str(g.variables)) : {}
      } catch {
        variables = str(g.variables)
      }
      req.body = { mode: 'json', raw: JSON.stringify({ query: str(g.query), variables }, null, 2), form: [] }
      notes.push('GraphQL body was converted to JSON')
    } else if (mode === 'file') notes.push('binary file body is not supported yet')
  }

  const scripts = arr(item.event).map(obj).filter((e) => e && arr(obj(e.script)?.exec).some((l) => str(l).trim()))
  if (scripts.length) notes.push(`${scripts.map((e) => str(e?.listen)).join(' & ')} script was not imported (scripts are not supported yet)`)
  if (/(^|\/):[A-Za-z_]\w*/.test(splitUrl(url).base.replace(/^[a-z]+:\/\/[^/]+/i, ''))) {
    notes.push('path variables like :id are sent as typed: replace them with a value or {{variable}}')
  }
  if (notes.length) {
    req.notes = notes
    warnings.push(`${req.name}: ${notes.join('; ')}`)
  }
  return req
}

function convertItems(list: unknown, warnings: string[]): Item[] {
  const out: Item[] = []
  for (const it of arr(list).map(obj)) {
    if (!it) continue
    if (Array.isArray(it.item)) {
      const f = folder(str(it.name) || 'folder')
      f.open = false
      const notes: string[] = []
      f.auth = convertAuth(it.auth, 'inherit', notes)
      if (notes.length) warnings.push(`${f.name}: ${notes.join('; ')}`)
      f.items = convertItems(it.item, warnings)
      out.push(f)
    } else if (it.request !== undefined) out.push(convertRequest(it, warnings))
  }
  return out
}

export function importCollection(j: Json, warnings: string[]): Collection {
  const info = obj(j.info) ?? {}
  const c = collection(str(info.name) || 'imported collection')
  const notes: string[] = []
  c.auth = convertAuth(j.auth, 'none', notes)
  if (notes.length) warnings.push(`${c.name}: ${notes.join('; ')}`)
  c.vars = kvs(j.variable)
  c.items = convertItems(j.item, warnings)
  const events = arr(j.event).map(obj).filter((e) => e && arr(obj(e.script)?.exec).some((l) => str(l).trim()))
  if (events.length) warnings.push(`${c.name}: collection scripts were not imported`)
  return c
}

export function importEnvironment(j: Json): Environment {
  const scope = str(j._postman_variable_scope)
  return {
    id: uid('env'),
    name: str(j.name) || (scope === 'globals' ? 'globals' : 'imported environment'),
    vars: arr(j.values)
      .map(obj)
      .filter((x): x is Json => !!x && x.key != null)
      .map((x) => ({
        id: uid('var'),
        key: str(x.key),
        value: str(x.value),
        secret: x.type === 'secret',
        enabled: x.enabled !== false,
      })),
  }
}

/** Yapıştırılan metin ya da dosya içeriği: Postman koleksiyonu, ortamı, ikisinin listesi ya da cURL. */
export function importText(text: string): Imported {
  const out: Imported = { collections: [], environments: [], requests: [], warnings: [] }
  const t = text.trim()
  if (!t) return out
  if (looksLikeCurl(t)) {
    // Birden çok komut alt alta yapıştırılabilir
    for (const cmd of t.split(/\n(?=\s*curl(\.exe)?\s)/i).filter((c) => c && looksLikeCurl(c))) out.requests.push(parseCurl(cmd))
    for (const r of out.requests) if (r.notes) out.warnings.push(`${r.name}: ${r.notes.join('; ')}`)
    return out
  }
  let j: unknown
  try {
    j = JSON.parse(t)
  } catch {
    throw new Error('not valid JSON or a curl command')
  }
  const visit = (v: unknown) => {
    const o = obj(v)
    if (Array.isArray(v)) v.forEach(visit)
    else if (!o) return
    else if (obj(o.info) && Array.isArray(o.item)) out.collections.push(importCollection(o, out.warnings))
    else if (obj(o.collection)) visit(o.collection)
    else if (Array.isArray(o.values) && (o.name != null || o._postman_variable_scope)) out.environments.push(importEnvironment(o))
    else if (Array.isArray(o.collections) || Array.isArray(o.environments)) {
      if (arr(o.collections).some((c) => obj(c) && !obj(obj(c)!.info))) out.warnings.push('Postman data dump (v1) collections are not supported: export each collection as v2.1')
      arr(o.collections).forEach(visit)
      arr(o.environments).forEach(visit)
    }
  }
  visit(j)
  if (!out.collections.length && !out.environments.length) throw new Error('no Postman collection or environment found (export as Collection v2.1)')
  return out
}
