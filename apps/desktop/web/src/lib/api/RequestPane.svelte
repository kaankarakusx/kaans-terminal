<!--
  Bir isteğin düzenleyicisi: ad, metot + URL (değişkenler renkli), Params / Headers / Body / Auth ve altta yanıt.
  Kayıtlı istekte her değişiklik koleksiyona yazılır (otomatik kayıt); taslak "save" ile bir kaba konur.
  URL çubuğuna cURL yapıştırmak isteği o komutla doldurur.
-->
<script lang="ts">
  import { untrack } from 'svelte'
  import Icon from '../Icon.svelte'
  import { menu } from '../menu.svelte'
  import AuthEditor from './AuthEditor.svelte'
  import KvTable from './KvTable.svelte'
  import ResponseView from './ResponseView.svelte'
  import { api, type Tab } from './client.svelte'
  import { looksLikeCurl, parseCurl, toCurl } from './curl'
  import { BODY_MODES, METHODS, kv, methodColor, type ApiRequest, type Kv, type Node } from './types'
  import { splitUrl, varNames, varParts, withParams } from './url'

  let { tab, req }: { tab: Tab; req: ApiRequest } = $props()

  const HEADER_NAMES = [
    'Accept', 'Accept-Encoding', 'Accept-Language', 'Authorization', 'Cache-Control', 'Content-Type', 'Cookie',
    'If-Match', 'If-None-Match', 'Origin', 'Referer', 'User-Agent', 'X-Request-Id', 'X-API-Key',
  ]

  let section = $state<'params' | 'headers' | 'body' | 'auth'>('params')
  let urlEl = $state<HTMLInputElement>()
  let scroll = $state(0)
  let copied = $state(false)
  let split = $state(Number(localStorage.getItem('api.split')) || 0.46)
  let paneEl = $state<HTMLDivElement>()
  let dragging = $state(false)

  // ---------- Params ↔ URL ----------
  let paramRows = $state<Kv[]>([])
  let lastUrl: string | null = null
  let lastReq: string | null = null
  $effect(() => {
    const url = req.url
    const id = req.id
    if (url === lastUrl && id === lastReq) return
    lastUrl = url
    lastReq = id
    untrack(() => {
      paramRows = [...splitUrl(url).params.map(([k, v]) => kv(k, v, true)), ...req.offParams.map((p) => ({ ...p }))]
    })
  })
  function paramsChanged() {
    req.url = withParams(req.url, paramRows.filter((r) => r.enabled).map((r) => [r.key, r.value]))
    req.offParams = paramRows.filter((r) => !r.enabled).map((r) => ({ ...r }))
    lastUrl = req.url
  }

  const result = $derived(api.results[tab.key])
  const inherited = $derived(api.effectiveAuth(tab))
  const loc = $derived.by(() => {
    const f = tab.id ? api.find(tab.id) : null
    return f ? f.parents.map((p) => p.name).join(' / ') : null
  })
  const counts = $derived({
    params: paramRows.filter((r) => r.enabled && r.key).length,
    headers: req.headers.filter((h) => h.enabled && h.key).length,
  })
  const usedVars = $derived.by(() => {
    const texts = [req.url, ...req.headers.filter((h) => h.enabled).flatMap((h) => [h.key, h.value]), req.body.mode !== 'none' ? req.body.raw : '',
      ...req.body.form.flatMap((f) => [f.key, f.value]), inherited.auth.token, inherited.auth.username, inherited.auth.password, inherited.auth.key, inherited.auth.value]
    const names: string[] = []
    for (const t of texts) for (const n of varNames(t)) if (!names.includes(n)) names.push(n)
    return names.map((n) => ({ name: n, hit: api.lookup(n, tab) }))
  })
  const known = (name: string) => !!api.lookup(name, tab)

  function syncScroll() {
    requestAnimationFrame(() => (scroll = urlEl?.scrollLeft ?? 0))
  }

  function onpaste(e: ClipboardEvent) {
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (!looksLikeCurl(text)) return
    e.preventDefault()
    try {
      const r = parseCurl(text)
      req.method = r.method
      req.url = r.url
      req.offParams = []
      req.headers = r.headers
      req.body = r.body
      if (r.auth.type !== 'inherit') req.auth = r.auth
      if (r.notes) req.notes = r.notes
      if (/^(new request|untitled)$/.test(req.name)) req.name = r.name
      api.error = null
    } catch (err) {
      api.error = `curl: ${err instanceof Error ? err.message : err}`
    }
  }

  function saveMenu(e: MouseEvent) {
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
    const items: { label: string; action: () => void }[] = []
    const walk = (n: Node, path: string) => {
      if (n.kind === 'request') return
      const label = path ? `${path} / ${n.name}` : n.name
      items.push({ label, action: () => api.saveDraft(tab.key, n.id) })
      n.items.forEach((c) => walk(c, label))
    }
    api.collections.forEach((c) => walk(c, ''))
    items.push({
      label: '+ new collection',
      action: () => {
        const c = api.addCollection(req.name === 'untitled' ? 'my requests' : 'new collection')
        api.renaming = null
        api.saveDraft(tab.key, c.id)
      },
    })
    menu.show(r.left, r.bottom + 2, items)
  }

  async function copyCurl() {
    await navigator.clipboard.writeText(toCurl($state.snapshot(req) as ApiRequest, $state.snapshot(inherited.auth))).catch(() => {})
    copied = true
    setTimeout(() => (copied = false), 1200)
  }

  function beautify() {
    try {
      req.body.raw = JSON.stringify(JSON.parse(req.body.raw), null, 2)
      api.error = null
    } catch (e) {
      api.error = `invalid JSON: ${e instanceof Error ? e.message : e}`
    }
  }

  /** Gövde alanında Tab = 2 boşluk */
  function bodyKey(e: KeyboardEvent) {
    if (e.key !== 'Tab' || e.shiftKey) return
    e.preventDefault()
    const t = e.currentTarget as HTMLTextAreaElement
    t.setRangeText('  ', t.selectionStart, t.selectionEnd, 'end')
    req.body.raw = t.value
  }

  function setMode(m: ApiRequest['body']['mode']) {
    req.body.mode = m
  }

  // Bölme çizgisi sürükleme
  function startDrag(e: PointerEvent) {
    if (!paneEl) return
    e.preventDefault()
    dragging = true
    const box = paneEl.getBoundingClientRect()
    const move = (ev: PointerEvent) => {
      split = Math.min(0.8, Math.max(0.16, (ev.clientY - box.top) / box.height))
    }
    const up = () => {
      dragging = false
      localStorage.setItem('api.split', String(split))
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', up)
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', up)
  }

  export function focusUrl() {
    urlEl?.focus()
    urlEl?.select()
  }
</script>

<div class="pane" class:dragging bind:this={paneEl} style:grid-template-rows="auto {split}fr 5px {1 - split}fr">
  <div class="top">
    <div class="titlebar">
      {#if loc}<span class="loc">{loc} /</span>{/if}
      <input class="title" bind:value={req.name} aria-label="request name" spellcheck="false" />
      {#if tab.draft}<span class="draft" title="not saved in a collection">unsaved</span>{/if}
      <span class="grow"></span>
      <button class="tbtn" onclick={copyCurl} title="copy as cURL"><Icon name={copied ? 'check' : 'copy'} size={12} /><span>{copied ? 'copied' : 'cURL'}</span></button>
      {#if tab.draft}<button class="tbtn save" onclick={saveMenu}>save to… <kbd>⌘S</kbd></button>{/if}
    </div>

    <form class="bar" onsubmit={(e) => { e.preventDefault(); void api.send(tab.key) }}>
      <select class="method" bind:value={req.method} style:color={methodColor(req.method)} aria-label="method">
        {#each METHODS as m (m)}<option value={m}>{m}</option>{/each}
        {#if !(METHODS as readonly string[]).includes(req.method)}<option value={req.method}>{req.method}</option>{/if}
      </select>
      <div class="urlbox">
        <div class="mirror" aria-hidden="true"><span style:transform="translateX({-scroll}px)">{#each varParts(req.url) as p, i (i)}{#if p.name}<b class:miss={!known(p.name)}>{p.text}</b>{:else}{p.text}{/if}{/each}</span></div>
        <input
          bind:this={urlEl}
          class="url"
          bind:value={req.url}
          {onpaste}
          oninput={syncScroll}
          onkeyup={syncScroll}
          onclick={syncScroll}
          onscroll={syncScroll}
          onfocus={syncScroll}
          onblur={syncScroll}
          placeholder={'https://api.example.com/users  ·  {{base}}/users  ·  or paste a curl command'}
          spellcheck="false"
          autocapitalize="off"
          autocomplete="off"
          aria-label="URL"
        />
      </div>
      {#if result?.loading}
        <button type="button" class="send cancel" onclick={() => api.cancel(tab.key)}>cancel</button>
      {:else}
        <button type="submit" class="send">send <kbd>⌘↩</kbd></button>
      {/if}
    </form>

    {#if usedVars.length}
      <div class="vars" aria-label="variables">
        {#each usedVars as v (v.name)}
          <span class="var" class:miss={!v.hit} title={v.hit ? `from ${v.hit.source}` : 'no value: pick an environment or add it'}>
            <b>{v.name}</b>{#if v.hit}<i>{v.hit.source === 'dynamic' ? 'generated' : v.hit.value || '""'}</i>{:else}<i>missing</i>{/if}
          </span>
        {/each}
      </div>
    {/if}

    {#if req.notes?.length}
      <div class="notes" role="status">
        <span>⚠ imported with notes:</span>
        <ul>{#each req.notes as n, i (i)}<li>{n}</li>{/each}</ul>
        <button class="x" aria-label="dismiss notes" onclick={() => delete req.notes}><Icon name="x" size={12} /></button>
      </div>
    {/if}

    <div class="sections" role="tablist" aria-label="request">
      <button role="tab" aria-selected={section === 'params'} class:on={section === 'params'} onclick={() => (section = 'params')}>params{#if counts.params}<span>{counts.params}</span>{/if}</button>
      <button role="tab" aria-selected={section === 'headers'} class:on={section === 'headers'} onclick={() => (section = 'headers')}>headers{#if counts.headers}<span>{counts.headers}</span>{/if}</button>
      <button role="tab" aria-selected={section === 'body'} class:on={section === 'body'} onclick={() => (section = 'body')}>body{#if req.body.mode !== 'none'}<span>{req.body.mode === 'urlencoded' ? 'form' : req.body.mode}</span>{/if}</button>
      <button role="tab" aria-selected={section === 'auth'} class:on={section === 'auth'} onclick={() => (section = 'auth')}>auth<span>{req.auth.type === 'inherit' ? (inherited.auth.type === 'none' ? '' : `↑ ${inherited.auth.type}`) : req.auth.type === 'none' ? '' : req.auth.type}</span></button>
    </div>
  </div>

  <div class="editor">
    {#if section === 'params'}
      <KvTable bind:rows={paramRows} keyHint="param" onchange={paramsChanged} />
      <p class="note">Query params stay in sync with the URL. Unchecked ones are kept but not sent.</p>
    {:else if section === 'headers'}
      <KvTable bind:rows={req.headers} keyHint="header" suggest={HEADER_NAMES} />
      <p class="note">Content-Type is added from the body type and Authorization from auth, unless you set them here.</p>
    {:else if section === 'body'}
      <div class="modes" role="radiogroup" aria-label="body type">
        {#each BODY_MODES as m (m.id)}
          <button role="radio" aria-checked={req.body.mode === m.id} class:on={req.body.mode === m.id} onclick={() => setMode(m.id)}>{m.label}</button>
        {/each}
        <span class="grow"></span>
        {#if req.body.mode === 'json'}<button class="link" onclick={beautify}>beautify</button>{/if}
      </div>
      {#if req.body.mode === 'none'}
        <p class="note">This request has no body.</p>
      {:else if req.body.mode === 'urlencoded' || req.body.mode === 'form'}
        <KvTable bind:rows={req.body.form} keyHint="field" />
        {#if req.body.mode === 'form'}<p class="note">Text fields only for now; file upload comes later.</p>{/if}
      {:else}
        <textarea class="raw" bind:value={req.body.raw} onkeydown={bodyKey} spellcheck="false" autocapitalize="off"
          placeholder={req.body.mode === 'json' ? '{\n  "name": "{{name}}"\n}' : ''} aria-label="body"></textarea>
      {/if}
    {:else}
      <AuthEditor bind:auth={req.auth} {inherited} />
    {/if}
  </div>

  <div class="handle" role="separator" aria-orientation="horizontal" aria-label="resize" onpointerdown={startDrag}></div>

  <div class="bottom">
    <ResponseView {result} oncancel={() => api.cancel(tab.key)} />
  </div>
</div>

<style>
  .pane { height: 100%; min-height: 0; display: grid; grid-template-columns: minmax(0, 1fr); }
  .pane.dragging { cursor: row-resize; user-select: none; }
  .top { display: flex; flex-direction: column; gap: 6px; padding: 8px 12px 0; min-width: 0; }
  .titlebar { display: flex; align-items: center; gap: 6px; min-width: 0; }
  .loc { color: var(--dim); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 40%; }
  .title { all: unset; color: var(--hi); font-weight: 700; min-width: 60px; flex: 0 1 auto; field-sizing: content; padding: 1px 4px; border: 1px solid transparent; }
  .title:hover { border-color: var(--line-soft); }
  .title:focus { border-color: var(--accent); }
  .draft { color: var(--amber); font-size: 0.8em; border: 1px solid rgba(var(--amber-rgb), 0.45); padding: 0 5px; }
  .grow { flex: 1; }
  .tbtn { all: unset; display: inline-flex; align-items: center; gap: 4px; padding: 0 8px; color: var(--txt2); cursor: pointer; white-space: nowrap; }
  .tbtn:hover, .tbtn:focus-visible { color: var(--hi); }
  .tbtn.save { color: var(--accent); font-weight: 700; }
  kbd { font: inherit; font-size: 0.8em; padding: 0 4px; border: 1px solid var(--line); color: var(--dim); }

  .bar { display: flex; height: 30px; border: 1px solid var(--line); background: rgba(var(--bg-rgb), 0.6); }
  .bar:focus-within { border-color: rgba(var(--accent-rgb), 0.7); }
  .method { all: unset; appearance: auto; padding: 0 8px; font: inherit; font-weight: 700; border-right: 1px solid var(--line); cursor: pointer; background: rgba(var(--panel-rgb), 0.8); }
  .urlbox { position: relative; flex: 1; min-width: 0; }
  .mirror, .url { position: absolute; inset: 0; padding: 0 9px; font: inherit; line-height: 28px; white-space: pre; }
  .mirror { overflow: hidden; color: var(--hi); pointer-events: none; }
  .mirror span { display: inline-block; }
  .mirror b { font-weight: 400; color: var(--cyan); background: rgba(var(--cyan-rgb), 0.12); }
  .mirror b.miss { color: var(--warn); background: rgba(var(--warn-rgb), 0.12); }
  .url { all: unset; position: absolute; inset: 0; padding: 0 9px; font: inherit; line-height: 28px; color: transparent; caret-color: var(--hi); }
  .url::placeholder { color: var(--faint); }
  .url::selection { color: transparent; background: var(--selection); }
  .send { all: unset; padding: 0 14px; background: var(--accent); color: var(--ink); font-weight: 700; cursor: pointer; display: inline-flex; align-items: center; gap: 6px; }
  .send kbd { color: var(--ink); border-color: rgba(var(--bg-rgb), 0.35); }
  .send:hover, .send:focus-visible { filter: brightness(1.15); }
  .send.cancel { background: transparent; color: var(--red); border-left: 1px solid var(--line); }

  .vars { display: flex; flex-wrap: wrap; gap: 4px 10px; font-size: 0.85em; }
  .var { display: inline-flex; gap: 5px; max-width: 360px; min-width: 0; }
  .var b { color: var(--cyan); font-weight: 400; }
  .var i { color: var(--dim); font-style: normal; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .var.miss b, .var.miss i { color: var(--warn); }

  .notes { display: flex; gap: 8px; align-items: flex-start; padding: 4px 8px; color: var(--warn); border: 1px solid rgba(var(--warn-rgb), 0.35); background: rgba(var(--warn-rgb), 0.06); font-size: 0.9em; }
  .notes ul { margin: 0; padding-left: 16px; flex: 1; color: var(--txt2); }
  .x { all: unset; color: var(--txt2); cursor: pointer; }
  .x:hover { color: var(--hi); }

  .sections { display: flex; gap: 2px; border-bottom: 1px solid var(--line-soft); }
  .sections button { all: unset; padding: 3px 10px; color: var(--dim); cursor: pointer; border-bottom: 2px solid transparent; display: inline-flex; gap: 5px; }
  .sections button span { color: var(--accent); font-size: 0.85em; }
  .sections button:hover, .sections button:focus-visible { color: var(--hi); }
  .sections button.on { color: var(--hi); border-bottom-color: var(--accent); }

  .editor { min-height: 0; overflow: auto; padding: 8px 12px 10px; display: flex; flex-direction: column; gap: 8px; }
  .note { margin: 0; color: var(--dim); font-size: 0.85em; }
  .modes { display: flex; flex-wrap: wrap; gap: 2px; align-items: center; }
  .modes button { all: unset; padding: 1px 8px; color: var(--dim); cursor: pointer; border: 1px solid transparent; }
  .modes button:hover { color: var(--hi); }
  .modes button.on { color: var(--hi); border-color: rgba(var(--accent-rgb), 0.5); background: rgba(var(--accent-rgb), 0.08); }
  .link { all: unset; color: var(--accent); cursor: pointer; }
  .link:hover { text-decoration: underline; }
  .raw { all: unset; box-sizing: border-box; flex: 1; min-height: 120px; padding: 8px 10px; border: 1px solid var(--line-soft); background: rgba(var(--term-bg-rgb), 0.9); color: var(--hi); font: inherit; line-height: 1.5; white-space: pre; overflow: auto; tab-size: 2; }
  .raw:focus { border-color: rgba(var(--accent-rgb), 0.6); }
  .raw::placeholder { color: var(--faint); }

  .handle { cursor: row-resize; background: var(--line-soft); position: relative; }
  .handle:hover, .dragging .handle { background: rgba(var(--accent-rgb), 0.5); }
  .bottom { min-height: 0; overflow: hidden; }
</style>
