<!--
  API istemcisi sayfası (Postman gibi; activity bar'daki </> simgesi, ana alanı kaplar). Solda koleksiyonlar ve
  geçmiş, ortada sekmeler + istek düzenleyici + yanıt, sağda (açılınca) ortamlar. İstekleri Rust gönderir
  (src-tauri/src/api.rs). Klavye: ⌘↩ gönder, ⌘N yeni istek, ⌘L URL, ⌘S taslağı kaydet, Esc iptal/kapat.
-->
<script lang="ts">
  import { onMount } from 'svelte'
  import Icon from '../Icon.svelte'
  import { confirm } from '../dialog.svelte'
  import { ago } from '../format'
  import { menu } from '../menu.svelte'
  import { now } from '../now.svelte'
  import { ui } from '../ui.svelte'
  import EnvDrawer from './EnvDrawer.svelte'
  import ImportDialog from './ImportDialog.svelte'
  import NodeSettings from './NodeSettings.svelte'
  import RequestPane from './RequestPane.svelte'
  import TreeNode from './TreeNode.svelte'
  import { api } from './client.svelte'
  import { cloneFresh, methodColor, methodShort, type HistoryEntry } from './types'

  let side = $state<'collections' | 'history'>('collections')
  let filter = $state('')
  let envOpen = $state(false)
  let importing = $state(false)
  let pane = $state<ReturnType<typeof RequestPane>>()

  onMount(() => {
    void api.init()
  })

  const cur = $derived(api.current)
  const curReq = $derived(api.reqOf(cur))
  const curNode = $derived.by(() => {
    if (!cur?.node) return null
    const n = api.find(cur.id)?.node
    return n && n.kind !== 'request' ? n : null
  })
  const total = $derived.by(() => {
    let n = 0
    const walk = (x: { kind: string; items?: unknown[] }) => {
      if (x.kind === 'request') n++
      else (x.items as typeof x[]).forEach(walk)
    }
    api.collections.forEach(walk)
    return n
  })

  const historyShown = $derived.by(() => {
    const q = filter.trim().toLowerCase()
    return q ? api.history.filter((h) => h.request.url.toLowerCase().includes(q) || h.request.name.toLowerCase().includes(q)) : api.history
  })

  function tabLabel(key: string): { name: string; method: string | null; draft: boolean } {
    const t = api.tab(key)
    const r = api.reqOf(t)
    if (r) return { name: r.name, method: r.method, draft: !!t?.draft }
    const n = api.find(t?.id ?? null)?.node
    return { name: n?.name ?? '?', method: null, draft: false }
  }

  function closeTab(key: string) {
    const t = api.tab(key)
    if (t?.draft && (t.draft.url || t.draft.body.raw)) {
      confirm.ask({
        title: `close ${t.draft.name}?`,
        body: 'This request is not saved in a collection. It is still in history if you sent it.',
        action: 'close',
        danger: true,
        run: () => api.close(key),
      })
    } else api.close(key)
  }

  function tabMenu(e: MouseEvent, key: string) {
    e.preventDefault()
    menu.show(e.clientX, e.clientY, [
      { label: 'close', action: () => closeTab(key) },
      { label: 'close others', action: () => api.tabs.filter((t) => t.key !== key && !t.draft).forEach((t) => api.close(t.key)) },
      { label: 'close all saved', action: () => api.tabs.filter((t) => !t.draft).forEach((t) => api.close(t.key)) },
    ])
  }

  function openHistory(h: HistoryEntry) {
    const r = cloneFresh(h.request)
    api.openDraft(r)
  }

  function statusClass(s: number | null): string {
    return s === null ? 'err' : s >= 500 ? 's5' : s >= 400 ? 's4' : s >= 300 ? 's3' : 's2'
  }

  function newCollection() {
    side = 'collections'
    api.addCollection()
  }

  function onkeydown(e: KeyboardEvent) {
    if (!ui.api || confirm.open || menu.open || importing || e.defaultPrevented) return
    const mod = e.metaKey || e.ctrlKey
    const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement || e.target instanceof HTMLSelectElement
    if (mod && e.key === 'Enter') {
      e.preventDefault()
      if (curReq) void api.send()
    } else if (mod && e.key.toLowerCase() === 'n' && !e.shiftKey) {
      e.preventDefault()
      api.openDraft()
    } else if (mod && e.key.toLowerCase() === 'l') {
      e.preventDefault()
      pane?.focusUrl()
    } else if (mod && e.key.toLowerCase() === 's') {
      e.preventDefault()
      document.querySelector<HTMLButtonElement>('.apipage .tbtn.save')?.click()
    } else if (e.key === 'Escape') {
      if (api.results[api.active ?? '']?.loading) {
        e.preventDefault()
        api.cancel()
      } else if (envOpen) {
        // çekmece kendi kapanışını yönetir (kaydedilmemiş değişiklik sorusu)
      } else if (typing) (e.target as HTMLElement).blur()
      else {
        e.preventDefault()
        ui.api = false
      }
    }
  }
</script>

<svelte:window onkeydowncapture={onkeydown} />

<section class="page apipage" aria-label="api client">
  <header>
    <span class="label">api.client</span>
    <span class="stats"><b>{api.collections.length}</b> collection{api.collections.length === 1 ? '' : 's'} · <b>{total}</b> requests</span>
    <span class="grow"></span>
    <label class="env" title="environment">
      <span class="dot" class:on={!!api.env} aria-hidden="true"></span>
      <select bind:value={api.envId} aria-label="environment">
        <option value={null}>no environment</option>
        {#each api.envs as e (e.id)}<option value={e.id}>{e.name}</option>{/each}
      </select>
    </label>
    <button class="hbtn" class:on={envOpen} onclick={() => (envOpen = !envOpen)}>environments</button>
    <button class="hbtn" onclick={() => (importing = true)}>import</button>
    <button class="hbtn add" onclick={() => api.openDraft()}>+ new request <kbd>⌘N</kbd></button>
    <button class="close" title="close (Esc)" aria-label="close api client" onclick={() => (ui.api = false)}><Icon name="x" /></button>
  </header>

  {#if api.error}
    <div class="err" role="alert">⚠ {api.error}<button class="x" aria-label="dismiss" onclick={() => (api.error = null)}><Icon name="x" /></button></div>
  {/if}

  <div class="main" class:drawer={envOpen}>
    <aside class="side" aria-label="collections and history">
      <div class="stabs" role="tablist">
        <button role="tab" aria-selected={side === 'collections'} class:on={side === 'collections'} onclick={() => (side = 'collections')}>collections</button>
        <button role="tab" aria-selected={side === 'history'} class:on={side === 'history'} onclick={() => (side = 'history')}>history{#if api.history.length}<span>{api.history.length}</span>{/if}</button>
      </div>
      <div class="sbar">
        <label class="search">
          <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6" /><path d="m20 20-4.2-4.2" /></svg>
          <input type="search" placeholder="filter" aria-label="filter" bind:value={filter} spellcheck="false" autocapitalize="off" />
        </label>
        {#if side === 'collections'}
          <button class="sbtn" title="new collection" aria-label="new collection" onclick={newCollection}><Icon name="plus" size={13} /></button>
        {:else if api.history.length}
          <button class="sbtn" title="clear history" aria-label="clear history" onclick={() => confirm.ask({ title: 'clear history?', body: `All ${api.history.length} entries are removed.`, action: 'clear', danger: true, run: () => api.clearHistory() })}><Icon name="x" size={13} /></button>
        {/if}
      </div>

      <div class="list" role={side === 'collections' ? 'tree' : 'list'}>
        {#if side === 'collections'}
          {#each api.collections as c (c.id)}
            <TreeNode node={c} {filter} />
          {/each}
          {#if api.loaded && !api.collections.length}
            <div class="sempty">
              <p>No collections yet.</p>
              <button class="link" onclick={newCollection}>+ new collection</button>
              <button class="link" onclick={() => (importing = true)}>import from Postman</button>
            </div>
          {/if}
        {:else}
          {#each historyShown as h, i (h.id)}
            {@const day = new Date(h.at).toDateString()}
            {#if i === 0 || new Date(historyShown[i - 1].at).toDateString() !== day}
              <div class="day">{day === new Date(now.value).toDateString() ? 'today' : new Date(h.at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}</div>
            {/if}
            <button class="hrow" title="{h.request.method} {h.request.url}{h.error ? `\n${h.error}` : ''}" onclick={() => openHistory(h)}>
              <span class="m" style:color={methodColor(h.request.method)}>{methodShort(h.request.method)}</span>
              <span class="u">{h.request.url || h.request.name}</span>
              <span class="st {statusClass(h.status)}">{h.status ?? 'err'}</span>
              <span class="t">{ago(now.value - h.at)}</span>
            </button>
          {/each}
          {#if !historyShown.length}
            <div class="sempty"><p>{filter ? 'No match.' : 'Requests you send show up here.'}</p></div>
          {/if}
        {/if}
      </div>
    </aside>

    <div class="work">
      {#if api.tabs.length}
        <div class="tabs" role="tablist" aria-label="open requests">
          {#each api.tabs as t (t.key)}
            {@const l = tabLabel(t.key)}
            <div class="tab" class:on={api.active === t.key} class:draft={l.draft} role="tab" tabindex="0" aria-selected={api.active === t.key}
              onclick={() => (api.active = t.key)}
              onkeydown={(e) => e.key === 'Enter' && (api.active = t.key)}
              onauxclick={(e) => e.button === 1 && closeTab(t.key)}
              oncontextmenu={(e) => tabMenu(e, t.key)}>
              {#if l.method}<span class="m" style:color={methodColor(l.method)}>{methodShort(l.method)}</span>{:else}<span class="m">⚙</span>{/if}
              <span class="nm">{l.name}</span>
              {#if api.results[t.key]?.loading}<span class="busy" aria-label="sending"></span>{/if}
              <button class="tx" aria-label="close {l.name}" onclick={(e) => { e.stopPropagation(); closeTab(t.key) }}><Icon name="x" size={11} /></button>
            </div>
          {/each}
          <button class="tadd" title="new request (⌘N)" aria-label="new request" onclick={() => api.openDraft()}><Icon name="plus" size={13} /></button>
        </div>
      {/if}

      <div class="content">
        {#if cur && curReq}
          {#key cur.key}
            <RequestPane bind:this={pane} tab={cur} req={curReq} />
          {/key}
        {:else if curNode}
          {#key curNode.id}<NodeSettings node={curNode} />{/key}
        {:else if api.loaded}
          <div class="empty">
            <svg viewBox="0 0 64 64" aria-hidden="true"><path d="M22 18 8 32l14 14M42 18l14 14-14 14M36 12 28 52" /></svg>
            <h2>Send HTTP requests without leaving the terminal</h2>
            <p>Collections, environments with secrets in your keychain, history, and import from Postman or cURL.
              Requests go straight from your computer to the address you type.</p>
            <div class="row">
              <button class="primary" onclick={() => api.openDraft()}>+ new request</button>
              <button class="ghost" onclick={() => (importing = true)}>import from Postman / cURL</button>
            </div>
            <p class="keys"><kbd>⌘N</kbd> new <kbd>⌘↩</kbd> send <kbd>⌘L</kbd> URL <kbd>⌘S</kbd> save</p>
          </div>
        {/if}
      </div>
    </div>

    {#if envOpen}<EnvDrawer onclose={() => (envOpen = false)} />{/if}
  </div>
</section>

{#if importing}<ImportDialog onclose={() => (importing = false)} />{/if}

<style>
  .page { height: 100%; display: flex; flex-direction: column; min-height: 0; background: rgb(var(--bg-rgb)); border: 1px solid var(--line-soft); animation: fade 0.16s ease-out; }
  @keyframes fade { from { opacity: 0; } }
  header { display: flex; align-items: center; gap: 10px; height: 22px; border-bottom: 1px solid var(--line-soft); flex: none; }
  .label { height: 100%; display: flex; align-items: center; padding: 0 8px; background: var(--accent); color: var(--ink); font-weight: 700; letter-spacing: 0.04em; }
  .stats { color: var(--dim); white-space: nowrap; }
  .stats b { color: var(--hi); font-weight: 400; }
  .grow { flex: 1; }
  kbd { font: inherit; font-size: 0.8em; padding: 0 4px; border: 1px solid var(--line); color: var(--dim); line-height: 1.3; }
  .env { display: flex; align-items: center; gap: 6px; }
  .env .dot { width: 7px; height: 7px; border-radius: 50%; background: var(--faint); }
  .env .dot.on { background: var(--green); box-shadow: 0 0 6px rgba(var(--green-rgb), 0.7); }
  .env select { all: unset; appearance: auto; color: var(--hi); font: inherit; cursor: pointer; max-width: 180px; }
  .hbtn { all: unset; padding: 0 6px; color: var(--txt2); cursor: pointer; white-space: nowrap; }
  .hbtn:hover, .hbtn:focus-visible, .hbtn.on { color: var(--hi); }
  .hbtn.on { text-decoration: underline; text-decoration-color: var(--accent); text-underline-offset: 3px; }
  .hbtn.add { color: var(--accent); font-weight: 700; }
  .hbtn.add kbd { color: var(--accent); border-color: rgba(var(--accent-rgb), 0.4); }
  .close { all: unset; padding: 0 10px; color: var(--txt2); cursor: pointer; }
  .close:hover, .close:focus-visible { color: var(--hi); }
  .err { display: flex; align-items: center; gap: 8px; color: var(--red); padding: 3px 10px; border-bottom: 1px solid rgba(var(--red-rgb), 0.4); background: rgba(var(--red-rgb), 0.08); flex: none; }
  .x { all: unset; margin-left: auto; color: var(--txt2); cursor: pointer; padding: 0 4px; }
  .x:hover { color: var(--hi); }

  .main { flex: 1; min-height: 0; display: grid; grid-template-columns: 260px minmax(0, 1fr); }
  .main.drawer { grid-template-columns: 260px minmax(0, 1fr) 460px; }

  .side { min-height: 0; display: flex; flex-direction: column; border-right: 1px solid var(--line-soft); background: rgba(var(--panel-rgb), 0.6); }
  .stabs { display: flex; border-bottom: 1px solid var(--line-soft); }
  .stabs button { all: unset; flex: 1; text-align: center; padding: 3px 0; color: var(--dim); cursor: pointer; border-bottom: 2px solid transparent; }
  .stabs button span { color: var(--faint); margin-left: 5px; font-size: 0.85em; }
  .stabs button:hover { color: var(--hi); }
  .stabs button.on { color: var(--hi); border-bottom-color: var(--accent); }
  .sbar { display: flex; gap: 4px; padding: 6px; }
  .search { flex: 1; display: flex; align-items: center; gap: 6px; height: 20px; padding: 0 6px; border: 1px solid var(--line-soft); color: var(--dim); }
  .search:focus-within { border-color: var(--accent); color: var(--accent); }
  .search svg { width: 12px; height: 12px; flex: none; fill: none; stroke: currentColor; stroke-width: 2; }
  .search input { all: unset; flex: 1; min-width: 0; color: var(--hi); font: inherit; }
  .sbtn { all: unset; width: 22px; display: grid; place-items: center; border: 1px solid var(--line-soft); color: var(--txt2); cursor: pointer; }
  .sbtn:hover, .sbtn:focus-visible { color: var(--accent); border-color: var(--accent); }
  .list { flex: 1; min-height: 0; overflow: auto; padding-bottom: 12px; }
  .sempty { padding: 16px 12px; color: var(--dim); display: flex; flex-direction: column; gap: 6px; align-items: flex-start; }
  .sempty p { margin: 0; }
  .day { padding: 8px 10px 2px; color: var(--faint); font-size: 0.8em; text-transform: uppercase; letter-spacing: 0.05em; }
  .hrow { all: unset; box-sizing: border-box; width: 100%; display: grid; grid-template-columns: 4.6ch 1fr auto auto; gap: 6px; align-items: center; height: 24px; padding: 0 8px; color: var(--txt2); cursor: pointer; }
  .hrow:hover, .hrow:focus-visible { background: rgba(var(--accent-rgb), 0.06); color: var(--hi); }
  .hrow .m, .tab .m { font-size: 0.78em; font-weight: 700; text-align: right; }
  .hrow .u { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .hrow .t { color: var(--faint); font-size: 0.8em; }
  .st { font-size: 0.8em; }
  .s2 { color: var(--green); }
  .s3 { color: var(--cyan); }
  .s4 { color: var(--warn); }
  .s5, .err.st { color: var(--red); }

  .work { min-width: 0; min-height: 0; display: flex; flex-direction: column; }
  .tabs { display: flex; align-items: stretch; height: 28px; border-bottom: 1px solid var(--line-soft); overflow-x: auto; flex: none; scrollbar-width: none; }
  .tab { display: flex; align-items: center; gap: 6px; padding: 0 6px 0 10px; max-width: 220px; border-right: 1px solid var(--line-soft); color: var(--dim); cursor: pointer; white-space: nowrap; border-top: 2px solid transparent; outline: none; }
  .tab:hover, .tab:focus-visible { color: var(--hi); }
  .tab.on { color: var(--hi); background: rgba(var(--accent-rgb), 0.06); border-top-color: var(--accent); }
  .tab.draft .nm { font-style: italic; }
  .tab .nm { overflow: hidden; text-overflow: ellipsis; }
  .tab .busy { width: 7px; height: 7px; border-radius: 50%; background: var(--accent); animation: pulse 0.9s ease-in-out infinite; flex: none; }
  @keyframes pulse { 50% { opacity: 0.25; } }
  .tx { all: unset; width: 16px; height: 16px; display: grid; place-items: center; color: var(--faint); opacity: 0; }
  .tab:hover .tx, .tab.on .tx, .tx:focus-visible { opacity: 1; }
  .tx:hover { color: var(--red); }
  .tadd { all: unset; padding: 0 10px; display: grid; place-items: center; color: var(--dim); cursor: pointer; }
  .tadd:hover, .tadd:focus-visible { color: var(--accent); }
  .content { flex: 1; min-height: 0; }

  .empty { height: 100%; display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 10px; padding: 24px; color: var(--dim); }
  .empty svg { width: 64px; height: 64px; fill: none; stroke: var(--accent); stroke-width: 2.4; stroke-linecap: round; stroke-linejoin: round; opacity: 0.85; }
  .empty h2 { margin: 0; color: var(--hi); font-size: 1.1em; }
  .empty p { margin: 0; max-width: 480px; line-height: 1.5; }
  .empty .row { display: flex; gap: 8px; margin-top: 6px; }
  .keys { color: var(--faint); font-size: 0.85em; display: flex; gap: 6px; align-items: center; }
  .primary, .ghost, .link { all: unset; cursor: pointer; white-space: nowrap; }
  .primary, .ghost { padding: 3px 12px; font-weight: 700; }
  .primary { background: var(--accent); color: var(--ink); }
  .primary:hover, .primary:focus-visible { filter: brightness(1.15); }
  .ghost { border: 1px solid var(--line); color: var(--txt2); }
  .ghost:hover, .ghost:focus-visible { border-color: var(--accent); color: var(--hi); }
  .link { color: var(--accent); }
  .link:hover { text-decoration: underline; }

  @media (max-width: 900px) {
    .main, .main.drawer { grid-template-columns: 200px minmax(0, 1fr); }
    .main.drawer .work { display: none; }
    .main.drawer { grid-template-columns: 200px minmax(0, 1fr); }
    .stats { display: none; }
  }
  @media (prefers-reduced-motion: reduce) {
    .page, .tab .busy { animation: none; }
  }
</style>
