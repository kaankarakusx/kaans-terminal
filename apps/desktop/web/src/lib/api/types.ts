// API istemcisi veri modeli. Rust karşılığı: src-tauri/src/api.rs (SendRequest, ApiResponse, Environment).
// Koleksiyon ağacı sayfanındır; Rust yalnızca saklar (`<app_data>/api/collections.json`).

export interface Kv {
  id: string
  key: string
  value: string
  enabled: boolean
}

export type BodyMode = 'none' | 'json' | 'text' | 'xml' | 'html' | 'javascript' | 'urlencoded' | 'form'
export const BODY_MODES: { id: BodyMode; label: string }[] = [
  { id: 'none', label: 'none' },
  { id: 'json', label: 'json' },
  { id: 'text', label: 'text' },
  { id: 'xml', label: 'xml' },
  { id: 'html', label: 'html' },
  { id: 'javascript', label: 'javascript' },
  { id: 'urlencoded', label: 'x-www-form-urlencoded' },
  { id: 'form', label: 'form-data' },
]

export interface Body {
  mode: BodyMode
  raw: string
  form: Kv[]
}

export type AuthType = 'inherit' | 'none' | 'bearer' | 'basic' | 'apikey'

export interface Auth {
  type: AuthType
  token: string
  username: string
  password: string
  key: string
  value: string
  place: 'header' | 'query'
}

export interface ApiRequest {
  kind: 'request'
  id: string
  name: string
  method: string
  url: string
  /** Kapalı sorgu parametreleri (açıklar URL'nin içinde) */
  offParams: Kv[]
  headers: Kv[]
  body: Body
  auth: Auth
  /** İçe aktarmada çevrilemeyen parçalar (ör. dosya alanı, script) */
  notes?: string[]
}

export interface Folder {
  kind: 'folder'
  id: string
  name: string
  items: Item[]
  auth: Auth
  open?: boolean
}

export type Item = ApiRequest | Folder

export interface Collection {
  kind: 'collection'
  id: string
  name: string
  items: Item[]
  auth: Auth
  vars: Kv[]
  open?: boolean
}

export type Node = Collection | Item

export interface EnvVar {
  id: string
  key: string
  /** Gizli değişkende sayfada tutulmaz (null); yeni değer yazılınca dolar */
  value: string | null
  secret: boolean
  enabled: boolean
  hasValue?: boolean
}

export interface Environment {
  id: string
  name: string
  vars: EnvVar[]
}

export interface Sent {
  method: string
  url: string
  headers: [string, string][]
  unresolved: string[]
}

export interface ApiResponse {
  status: number
  statusText: string
  ms: number
  size: number
  headers: [string, string][]
  body: string
  binary: boolean
  truncated: boolean
  url: string
  contentType: string
  sent: Sent
}

export interface HistoryEntry {
  id: string
  at: number
  status: number | null
  ms: number | null
  error?: string
  request: ApiRequest
}

export const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const

let seq = 0
export function uid(prefix: string): string {
  seq = (seq + 1) % 1_000_000
  return `${prefix}-${Date.now().toString(36)}${seq.toString(36)}${Math.floor(Math.random() * 1296).toString(36)}`
}

export function kv(key = '', value = '', enabled = true): Kv {
  return { id: uid('kv'), key, value, enabled }
}

export function auth(type: AuthType = 'inherit'): Auth {
  return { type, token: '', username: '', password: '', key: '', value: '', place: 'header' }
}

export function request(partial: Partial<ApiRequest> = {}): ApiRequest {
  return {
    kind: 'request',
    id: uid('req'),
    name: 'new request',
    method: 'GET',
    url: '',
    offParams: [],
    headers: [],
    body: { mode: 'none', raw: '', form: [] },
    auth: auth('inherit'),
    ...partial,
  }
}

export function folder(name = 'new folder'): Folder {
  return { kind: 'folder', id: uid('fld'), name, items: [], auth: auth('inherit'), open: true }
}

export function collection(name = 'new collection'): Collection {
  return { kind: 'collection', id: uid('col'), name, items: [], auth: auth('none'), vars: [], open: true }
}

/** Derin kopya, bütün kimlikler yenilenir (çoğaltma) */
export function cloneFresh<T extends Node>(n: T): T {
  const c = JSON.parse(JSON.stringify(n)) as T
  const walk = (x: Node) => {
    x.id = uid(x.kind === 'request' ? 'req' : x.kind === 'folder' ? 'fld' : 'col')
    if (x.kind !== 'request') x.items.forEach(walk)
  }
  walk(c)
  return c
}

/** Metot rengi (token'lardan) */
export function methodColor(m: string): string {
  switch (m.toUpperCase()) {
    case 'GET': return 'var(--green)'
    case 'POST': return 'var(--amber)'
    case 'PUT': return 'var(--cyan)'
    case 'PATCH': return 'var(--violet)'
    case 'DELETE': return 'var(--red)'
    default: return 'var(--txt2)'
  }
}

/** Kısa metot etiketi (ağaç için) */
export function methodShort(m: string): string {
  const u = m.toUpperCase()
  return u === 'DELETE' ? 'DEL' : u === 'OPTIONS' ? 'OPT' : u === 'PATCH' ? 'PATCH' : u
}
