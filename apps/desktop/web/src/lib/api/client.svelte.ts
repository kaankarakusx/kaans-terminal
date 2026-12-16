// API istemcisi durumu: koleksiyonlar, ortamlar, geçmiş, açık sekmeler, yanıtlar. Rust: src-tauri/src/api.rs.
// Koleksiyon/geçmiş değişince kendiliğinden (gecikmeli) kaydedilir; ortamlar çekmecede "save" ile (gizliler
// Anahtar Zinciri'ne gider). Tauri dışında (tarayıcı demosu) bellekte sahte veri ve sahte yanıt.

import { invoke } from '@tauri-apps/api/core'
import { inTauri } from '../engine.svelte'
import { DYNAMIC_VARS } from './url'
import {
  auth as blankAuth,
  cloneFresh,
  collection as newCollection,
  folder as newFolder,
  request as newRequest,
  uid,
  type ApiRequest,
  type ApiResponse,
  type Auth,
  type Collection,
  type Environment,
  type Folder,
  type HistoryEntry,
  type Item,
  type Node,
} from './types'

export interface Tab {
  key: string
  /** Kayıtlı istek ya da (node: true) koleksiyon/klasör ayarları */
  id: string | null
  /** Kaydedilmemiş istek */
  draft?: ApiRequest
  node?: boolean
}

export interface Result {
  loading: boolean
  started: number
  res?: ApiResponse
  error?: string
  token: number
}

interface Found {
  node: Node
  /** Kökten (koleksiyon) ebeveyne */
  parents: (Collection | Folder)[]
}

const HISTORY_MAX = 200
const TABS_KEY = 'api.tabs'
const ENV_KEY = 'api.env'

function demoData(): { collections: Collection[]; envs: Environment[] } {
  const c = newCollection('demo api')
  c.vars = [{ id: uid('kv'), key: 'base', value: 'https://api.example.com', enabled: true }]
  c.auth = { ...blankAuth('bearer'), token: '{{token}}' }
  const users = newFolder('users')
  users.items = [
    newRequest({ name: 'list users', url: '{{base}}/v1/users?page=1&limit=20' }),
    newRequest({
      name: 'create user',
      method: 'POST',
      url: '{{base}}/v1/users',
      body: { mode: 'json', raw: '{\n  "name": "Ada",\n  "email": "ada@example.com"\n}', form: [] },
    }),
    newRequest({ name: 'delete user', method: 'DELETE', url: '{{base}}/v1/users/{{userId}}' }),
  ]
  c.items = [users, newRequest({ name: 'health', url: '{{base}}/health', auth: blankAuth('none') })]
  return {
    collections: [c],
    envs: [
      { id: 'env-dev', name: 'dev', vars: [{ id: 'v1', key: 'base', value: 'http://localhost:8787', secret: false, enabled: true }, { id: 'v2', key: 'token', value: null, secret: true, enabled: true, hasValue: true }] },
      { id: 'env-prod', name: 'prod', vars: [{ id: 'v3', key: 'token', value: null, secret: true, enabled: true, hasValue: false }] },
    ],
  }
}

function demoResponse(req: { method: string; url: string }): ApiResponse {
  const body = JSON.stringify({ ok: true, method: req.method, url: req.url, data: [{ id: 1, name: 'Ada' }, { id: 2, name: 'Linus' }], at: new Date().toISOString() }, null, 0)
  return {
    status: req.method === 'POST' ? 201 : 200,
    statusText: req.method === 'POST' ? 'Created' : 'OK',
    ms: 80 + Math.round(Math.random() * 200),
    size: body.length,
    headers: [['content-type', 'application/json; charset=utf-8'], ['x-request-id', uid('rq')], ['cache-control', 'no-store']],
    body,
    binary: false,
    truncated: false,
    url: req.url,
    contentType: 'application/json; charset=utf-8',
    sent: { method: req.method, url: req.url, headers: [['Accept', '*/*']], unresolved: [] },
  }
}

class ApiClient {
  collections = $state<Collection[]>([])
  envs = $state<Environment[]>([])
  history = $state<HistoryEntry[]>([])
  envId = $state<string | null>(localStorage.getItem(ENV_KEY))
  loaded = $state(false)
  error = $state<string | null>(null)
  tabs = $state<Tab[]>([])
  active = $state<string | null>(null)
  results = $state<Record<string, Result>>({})
  /** Ad değiştirilen düğüm (ağaçta satır içi) */
  renaming = $state<string | null>(null)

  private started = false
  private seq = 0

  /** id → düğüm + ebeveynler */
  index = $derived.by(() => {
    const m = new Map<string, Found>()
    const walk = (n: Node, parents: (Collection | Folder)[]) => {
      m.set(n.id, { node: n, parents })
      if (n.kind !== 'request') for (const c of n.items) walk(c, [...parents, n])
    }
    for (const c of this.collections) walk(c, [])
    return m
  })

  env = $derived(this.envs.find((e) => e.id === this.envId) ?? null)

  async init() {
    if (this.started) return
    this.started = true
    try {
      if (inTauri) {
        const s = await invoke<{ collections: Collection[]; environments: Environment[]; history: HistoryEntry[] }>('api_load')
        this.collections = Array.isArray(s.collections) ? s.collections : []
        this.envs = s.environments
        this.history = Array.isArray(s.history) ? s.history : []
      } else {
        const d = demoData()
        this.collections = d.collections
        this.envs = d.envs
        if (!this.envId) this.envId = 'env-dev'
      }
    } catch (e) {
      this.error = String(e)
    }
    if (this.envId && !this.envs.some((e) => e.id === this.envId)) this.envId = null
    this.restoreTabs()
    this.loaded = true

    $effect.root(() => {
      let t: ReturnType<typeof setTimeout> | undefined
      let first = true
      $effect(() => {
        const doc = $state.snapshot(this.collections)
        if (first) {
          first = false
          return
        }
        clearTimeout(t)
        t = setTimeout(() => void this.saveDoc('collections', doc), 400)
      })
      let th: ReturnType<typeof setTimeout> | undefined
      let firstH = true
      $effect(() => {
        const doc = $state.snapshot(this.history)
        if (firstH) {
          firstH = false
          return
        }
        clearTimeout(th)
        th = setTimeout(() => void this.saveDoc('history', doc), 800)
      })
      let tt: ReturnType<typeof setTimeout> | undefined
      $effect(() => {
        const tabs = $state.snapshot(this.tabs)
        const active = this.active
        clearTimeout(tt)
        tt = setTimeout(() => localStorage.setItem(TABS_KEY, JSON.stringify({ tabs, active })), 300)
      })
      $effect(() => {
        if (this.envId) localStorage.setItem(ENV_KEY, this.envId)
        else localStorage.removeItem(ENV_KEY)
      })
    })
  }

  private async saveDoc(kind: 'collections' | 'history', doc: unknown) {
    if (!inTauri) return
    try {
      await invoke('api_save_doc', { kind, doc })
    } catch (e) {
      this.error = `could not save ${kind}: ${e}`
    }
  }

  private restoreTabs() {
    try {
      const s = JSON.parse(localStorage.getItem(TABS_KEY) ?? 'null') as { tabs: Tab[]; active: string | null } | null
      if (!s) return
      this.tabs = s.tabs.filter((t) => t.draft || (t.id && this.index.has(t.id)))
      this.active = this.tabs.some((t) => t.key === s.active) ? s.active : (this.tabs[0]?.key ?? null)
    } catch {
      /* bozuk kayıt: boş başla */
    }
  }

  // ---------- ağaç ----------

  find(id: string | null): Found | null {
    return id ? (this.index.get(id) ?? null) : null
  }

  /** Bir düğümün içindeki bütün kimlikler (kendisi dahil) */
  private ids(n: Node): string[] {
    return n.kind === 'request' ? [n.id] : [n.id, ...n.items.flatMap((c) => this.ids(c))]
  }

  addCollection(name = 'new collection'): Collection {
    const c = newCollection(name)
    this.collections.push(c)
    this.renaming = c.id
    return this.collections[this.collections.length - 1]
  }

  addFolder(parentId: string) {
    const p = this.find(parentId)?.node
    if (!p || p.kind === 'request') return
    const f = newFolder()
    p.items.push(f)
    p.open = true
    this.renaming = f.id
  }

  addRequest(parentId: string) {
    const p = this.find(parentId)?.node
    if (!p || p.kind === 'request') return
    const r = newRequest()
    p.items.push(r)
    p.open = true
    this.open(r.id)
    this.renaming = r.id
  }

  duplicate(id: string) {
    const f = this.find(id)
    if (!f) return
    const copy = cloneFresh(f.node)
    copy.name = `${f.node.name} copy`
    if (copy.kind === 'collection') this.collections.splice(this.collections.indexOf(f.node as Collection) + 1, 0, copy)
    else {
      const p = f.parents.at(-1)!
      p.items.splice(p.items.indexOf(f.node as Item) + 1, 0, copy)
      if (copy.kind === 'request') this.open(copy.id)
    }
  }

  remove(id: string) {
    const f = this.find(id)
    if (!f) return
    const gone = new Set(this.ids(f.node))
    if (f.node.kind === 'collection') this.collections = this.collections.filter((c) => c.id !== id)
    else {
      const p = f.parents.at(-1)!
      p.items = p.items.filter((c) => c.id !== id)
    }
    for (const t of this.tabs.filter((t) => t.id && gone.has(t.id))) this.close(t.key)
  }

  /** Düğümü başka bir kaba taşır (sürükle-bırak); kendi altına taşınamaz */
  move(id: string, targetId: string, index?: number) {
    const f = this.find(id)
    const t = this.find(targetId)?.node
    if (!f || !t || t.kind === 'request' || f.node.kind === 'collection') return
    if (this.ids(f.node).includes(targetId)) return
    const from = f.parents.at(-1)!
    const node = f.node as Item
    const i = from.items.indexOf(node)
    from.items.splice(i, 1)
    let at = index ?? t.items.length
    if (from === t && index !== undefined && i < index) at--
    t.items.splice(Math.max(0, Math.min(at, t.items.length)), 0, node)
    t.open = true
  }

  // ---------- sekmeler ----------

  tab(key: string | null): Tab | null {
    return this.tabs.find((t) => t.key === key) ?? null
  }

  get current(): Tab | null {
    return this.tab(this.active)
  }

  reqOf(t: Tab | null): ApiRequest | null {
    if (!t) return null
    if (t.draft) return t.draft
    const n = this.find(t.id)?.node
    return n?.kind === 'request' && !t.node ? n : null
  }

  /** Kayıtlı isteği (ya da ayarlar için kabı) açar; açıksa ona geçer */
  open(id: string, node = false) {
    const t = this.tabs.find((x) => x.id === id && !!x.node === node)
    if (t) {
      this.active = t.key
      return
    }
    const key = uid('tab')
    this.tabs.push({ key, id, node })
    this.active = key
  }

  openDraft(r: ApiRequest = newRequest({ name: 'untitled' })) {
    const key = uid('tab')
    this.tabs.push({ key, id: null, draft: r })
    this.active = key
  }

  close(key: string) {
    const i = this.tabs.findIndex((t) => t.key === key)
    if (i < 0) return
    this.tabs.splice(i, 1)
    delete this.results[key]
    if (this.active === key) this.active = this.tabs[Math.min(i, this.tabs.length - 1)]?.key ?? null
  }

  /** Taslağı koleksiyona/klasöre kaydeder; sekme artık kayıtlı isteği gösterir */
  saveDraft(key: string, parentId: string) {
    const t = this.tab(key)
    const p = this.find(parentId)?.node
    if (!t?.draft || !p || p.kind === 'request') return
    const r = $state.snapshot(t.draft) as ApiRequest
    p.items.push(r)
    p.open = true
    t.id = r.id
    delete t.draft
  }

  // ---------- değişkenler ve yetki ----------

  collectionOf(t: Tab | null): Collection | null {
    if (!t?.id) return null
    const f = this.find(t.id)
    if (!f) return null
    return (f.node.kind === 'collection' ? f.node : f.parents[0]) as Collection
  }

  /** inherit zincirini çözer: istek → klasörler → koleksiyon. Kaynağın adıyla döner. */
  effectiveAuth(t: Tab | null): { auth: Auth; from: string | null } {
    const r = this.reqOf(t)
    if (!r) return { auth: blankAuth('none'), from: null }
    if (r.auth.type !== 'inherit') return { auth: r.auth, from: null }
    const parents = t?.id ? (this.find(t.id)?.parents ?? []) : []
    for (const p of [...parents].reverse()) {
      if (p.auth.type !== 'inherit') return { auth: p.auth, from: p.name }
    }
    return { auth: blankAuth('none'), from: parents[0]?.name ?? null }
  }

  /** Arayüz için değişkenin değeri: ortam (gizli → •••), koleksiyon, dinamik */
  lookup(name: string, t: Tab | null): { value: string; source: 'env' | 'collection' | 'dynamic' } | null {
    const ev = this.env?.vars.find((v) => v.enabled && v.key === name)
    if (ev) {
      if (ev.secret) return ev.hasValue || ev.value ? { value: '•••', source: 'env' } : null
      return { value: ev.value ?? '', source: 'env' }
    }
    const cv = this.collectionOf(t)?.vars.find((v) => v.enabled && v.key === name)
    if (cv) return { value: cv.value, source: 'collection' }
    if (DYNAMIC_VARS.includes(name)) return { value: name, source: 'dynamic' }
    return null
  }

  // ---------- ortamlar ----------

  async saveEnvs(envs: Environment[]): Promise<string | null> {
    try {
      if (inTauri) this.envs = await invoke<Environment[]>('api_save_envs', { envs })
      else
        this.envs = envs.map((e) => ({
          ...e,
          vars: e.vars.map((v) => (v.secret ? { ...v, hasValue: v.value ? true : v.value === '' ? false : !!v.hasValue, value: null } : v)),
        }))
      if (this.envId && !this.envs.some((e) => e.id === this.envId)) this.envId = null
      return null
    } catch (e) {
      return String(e)
    }
  }

  async revealSecret(envId: string, varId: string): Promise<string | null> {
    if (!inTauri) return 'demo-secret'
    try {
      return await invoke<string | null>('api_secret_get', { envId, varId })
    } catch {
      return null
    }
  }

  // ---------- gönderme ----------

  async send(key: string | null = this.active) {
    const t = this.tab(key)
    const r = this.reqOf(t)
    if (!t || !r) return
    const token = ++this.seq
    this.results[t.key] = { loading: true, started: Date.now(), token }
    const payload = {
      method: r.method,
      url: r.url,
      headers: r.headers.map(({ key, value, enabled }) => ({ key, value, enabled })),
      body: { mode: r.body.mode, raw: r.body.raw, form: r.body.form.map(({ key, value, enabled }) => ({ key, value, enabled })) },
      auth: $state.snapshot(this.effectiveAuth(t).auth),
      envId: this.envId,
      vars: (this.collectionOf(t)?.vars ?? []).map(({ key, value, enabled }) => ({ key, value, enabled })),
    }
    let res: ApiResponse | undefined
    let error: string | undefined
    try {
      res = inTauri
        ? await invoke<ApiResponse>('api_send', { req: payload })
        : await new Promise<ApiResponse>((ok, fail) =>
            setTimeout(() => (/localhost:1|nope/.test(payload.url) ? fail('connection refused by localhost:1 (is the server running?)') : ok(demoResponse(payload))), 350),
          )
    } catch (e) {
      error = String(e)
    }
    if (this.results[t.key]?.token !== token) return // iptal edildi ya da yenisi gönderildi
    this.results[t.key] = { loading: false, started: this.results[t.key].started, token, res, error }
    this.history.unshift({
      id: uid('h'),
      at: Date.now(),
      status: res?.status ?? null,
      ms: res?.ms ?? null,
      error,
      request: $state.snapshot(r) as ApiRequest,
    })
    if (this.history.length > HISTORY_MAX) this.history.length = HISTORY_MAX
  }

  cancel(key: string | null = this.active) {
    if (!key) return
    const cur = this.results[key]
    if (cur?.loading) this.results[key] = { loading: false, started: cur.started, token: -1, error: 'cancelled' }
  }

  clearHistory() {
    this.history = []
  }
}

export const api = new ApiClient()
