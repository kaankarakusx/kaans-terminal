<!--
  + new terminal (OZELLIKLER.md §3.2, TASARIM.md §5.7): VS Code'un "Open Recent"i gibi hızlı seçici. Üstte arama
  kutusu; altında daha önce açılan klasörler + bugünkü sohbetlerin klasörleri, bulanık aramayla süzülür.
  ↑↓ seç, ↩ aç, Tab yolu kutuya yazar, ⌘1…⌘9 görünen ilk dokuzu açar, ✕ listeden siler. Yol yazılırsa (/, ~)
  o klasör de açılabilir.
-->
<script lang="ts">
  import Icon from './Icon.svelte'
  import { untrack } from 'svelte'
  import { engine, inTauri } from './engine.svelte'
  import { fuzzy } from './fuzzy'
  import { forgetFolder, newTerminal, recentFolders } from './terminals'
  import { ui } from './ui.svelte'

  interface Row {
    path: string
    src: 'recent' | 'chat' | 'typed'
    /** Gösterilen yol (ev klasörü ~). */
    shown: string
    nameFrom: number
    hits: number[]
    score: number
  }

  let query = $state('')
  let input = $state<HTMLInputElement>()
  let listEl = $state<HTMLDivElement>()
  let sel = $state(0)
  let chosen = $state<string | null>(null)
  let error = $state<string | null>(null)
  let recent = $state<string[]>([])

  const mod = navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl+'
  const tilde = (p: string) => p.replace(/^\/Users\/[^/]+|^\/home\/[^/]+|^[A-Za-z]:\\Users\\[^\\]+/, '~')
  const trim = (p: string) => p.replace(/[/\\]+$/, '') || p

  $effect(() => {
    if (ui.picker) {
      // Yerel değişkenle: efekt `recent`i hem yazıp hem okursa kendini tetikler (sonsuz döngü).
      const list = recentFolders()
      recent = list
      query = ''
      sel = 0
      chosen = null
      error = null
      queueMicrotask(() => input?.focus())
    }
  })

  // Bugünkü sohbetlerin klasörleri (son klasörlerde olmayanlar), en yeni önce.
  const chatDirs = $derived.by(() => {
    if (!ui.picker) return []
    const seen = new Set(recent.map(trim))
    const out: string[] = []
    for (const s of engine.sessions) {
      const c = s.cwd && trim(s.cwd)
      if (!c || seen.has(c)) continue
      seen.add(c)
      out.push(c)
    }
    return out
  })

  const looksLikePath = (q: string) => /^(~|\/|[A-Za-z]:\\|\.)/.test(q.trim())

  const rows = $derived.by((): Row[] => {
    const q = query.trim()
    const all: { path: string; src: Row['src'] }[] = [
      ...recent.map((path) => ({ path, src: 'recent' as const })),
      ...chatDirs.map((path) => ({ path, src: 'chat' as const })),
    ]
    const out: Row[] = []
    for (const [i, { path, src }] of all.entries()) {
      const shown = tilde(trim(path))
      const cut = Math.max(shown.lastIndexOf('/'), shown.lastIndexOf('\\'))
      const nameFrom = cut + 1
      const m = fuzzy(q, shown, nameFrom)
      if (!m) continue
      // Boş sorguda sıra korunur; aramada puan, eşitlikte yenilik.
      out.push({ path, src, shown, nameFrom, hits: m.hits, score: q ? m.score + (src === 'recent' ? 0.5 : 0) - i * 0.001 : -i })
    }
    out.sort((a, b) => b.score - a.score)
    if (q && looksLikePath(q) && !out.some((r) => r.shown === tilde(trim(q)) || r.path === q)) {
      out.unshift({ path: q, src: 'typed', shown: q, nameFrom: 0, hits: [], score: Infinity })
    }
    return out
  })

  $effect(() => {
    void query
    sel = 0
  })

  $effect(() => {
    // Seçili satırı görünür tut.
    const i = sel
    // bind:this öğesi untrack ile okunur (CLAUDE.md: yoksa efekt döngüye girebilir).
    const el = untrack(() => listEl)?.querySelectorAll<HTMLElement>('.ritem')[i]
    el?.scrollIntoView({ block: 'nearest' })
  })

  /** Eşleşen harfleri vurgulamak için metni parçalara böler. */
  function parts(text: string, hits: number[], from: number, to: number) {
    const set = new Set(hits)
    const out: { t: string; hit: boolean }[] = []
    for (let i = from; i < to; i++) {
      const hit = set.has(i)
      const last = out.at(-1)
      if (last && last.hit === hit) last.t += text[i]
      else out.push({ t: text[i], hit })
    }
    return out
  }

  function forget(f: string) {
    forgetFolder(f)
    recent = recentFolders()
    input?.focus()
  }

  async function go(dir: string | null) {
    chosen = dir
    try {
      await newTerminal(dir?.trim() || null)
      ui.picker = false
    } catch (e) {
      error = String(e)
      chosen = null
    }
  }

  function submit() {
    const r = rows[sel]
    if (r) return go(r.path)
    return go(query.trim() || null)
  }

  async function browse() {
    if (!inTauri) return
    const { open } = await import('@tauri-apps/plugin-dialog')
    const base = rows[sel]?.path ?? query
    const dir = await open({ directory: true, multiple: false, defaultPath: base.startsWith('/') ? base : undefined })
    if (typeof dir === 'string') await go(dir)
  }

  function onkey(e: KeyboardEvent) {
    if (e.key === 'Escape') {
      e.preventDefault()
      if (query) query = ''
      else ui.picker = false
    } else if (e.key === 'ArrowDown' || (e.ctrlKey && e.key === 'n')) {
      e.preventDefault()
      if (rows.length) sel = (sel + 1) % rows.length
    } else if (e.key === 'ArrowUp' || (e.ctrlKey && e.key === 'p')) {
      e.preventDefault()
      if (rows.length) sel = (sel - 1 + rows.length) % rows.length
    } else if (e.key === 'PageDown') {
      e.preventDefault()
      sel = Math.min(rows.length - 1, sel + 8)
    } else if (e.key === 'PageUp') {
      e.preventDefault()
      sel = Math.max(0, sel - 8)
    } else if (e.key === 'Tab' && rows[sel]) {
      // Yolu kutuya yaz: alt klasör yazmaya devam edilebilir.
      e.preventDefault()
      query = rows[sel].shown.replace(/[/\\]?$/, '/')
    } else {
      // ⌘1…⌘9 (Windows'ta Ctrl): görünen ilk dokuz satır
      const n = Number(e.key)
      if ((e.metaKey || e.ctrlKey) && n >= 1 && n <= Math.min(9, rows.length)) {
        e.preventDefault()
        void go(rows[n - 1].path)
      }
    }
  }
</script>

{#if ui.picker}
  <div class="veil" role="presentation" onclick={(e) => e.target === e.currentTarget && (ui.picker = false)}>
    <div class="box" role="dialog" aria-modal="true" aria-label="new terminal">
    <form
      class="contents"
      onsubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <div class="head">
        <span class="tag">new terminal</span>
        <span class="hint">open a folder in a new shell</span>
        {#if inTauri}<button type="button" class="browse" onclick={browse}>browse…</button>{/if}
      </div>
      <div class="field">
        <span class="prompt" aria-hidden="true">›</span>
        <input
          bind:this={input}
          bind:value={query}
          placeholder="search recent folders or type a path (~/code/app)"
          aria-label="search folders"
          aria-controls="picker-list"
          aria-activedescendant={rows[sel] ? `picker-row-${sel}` : undefined}
          role="combobox"
          aria-expanded="true"
          spellcheck="false"
          autocomplete="off"
          onkeydown={onkey}
        />
        {#if query}<button type="button" class="clear" aria-label="clear search" onclick={() => ((query = ''), input?.focus())}><Icon name="x" /></button>{/if}
      </div>
      {#if error}<span class="err">{error}</span>{/if}

      <div class="list" id="picker-list" role="listbox" aria-label="folders" bind:this={listEl}>
        {#each rows as r, i (r.src + r.path)}
          {#if i === 0 || rows[i - 1].src !== r.src}
            {#if !query.trim() || r.src === 'typed'}
              <span class="group" role="presentation">
                {r.src === 'recent' ? 'recent' : r.src === 'chat' ? "today's chats" : 'path'}
              </span>
            {/if}
          {/if}
          <div class="rrow" role="presentation">
            <button
              type="button"
              id="picker-row-{i}"
              role="option"
              aria-selected={i === sel}
              class="ritem"
              class:sel={i === sel}
              class:chosen={chosen === r.path}
              title={r.path}
              onmousemove={() => (sel = i)}
              onclick={() => go(r.path)}
            >
              <span class="ico" aria-hidden="true">{r.src === 'typed' ? '↳' : r.src === 'chat' ? '◆' : '▸'}</span>
              {#if r.src === 'typed'}
                <b>open {r.shown}</b>
              {:else}
                <b
                  >{#each parts(r.shown, r.hits, r.nameFrom, r.shown.length) as p, k (k)}{#if p.hit}<mark>{p.t}</mark
                      >{:else}{p.t}{/if}{/each}</b
                >
                <span class="rpath"
                  >{#each parts(r.shown, r.hits, 0, Math.max(0, r.nameFrom - 1)) as p, k (k)}{#if p.hit}<mark
                        >{p.t}</mark
                      >{:else}{p.t}{/if}{/each}</span
                >
              {/if}
              {#if r.src === 'chat'}<span class="src">chat</span>{/if}
              {#if i < 9}<kbd>{mod}{i + 1}</kbd>{/if}
            </button>
            {#if r.src === 'recent'}
              <button
                type="button"
                class="rx"
                tabindex="-1"
                title="remove from recent"
                aria-label="remove {r.shown} from recent"
                onclick={() => forget(r.path)}><Icon name="x" /></button
              >
            {:else}
              <span class="rx-gap"></span>
            {/if}
          </div>
        {:else}
          <div class="empty">
            {#if query.trim()}no folder matches “{query.trim()}” — type a path starting with ~ or /{:else}no recent
              folders yet — type a path or browse…{/if}
          </div>
        {/each}
      </div>

      <div class="foot">
        <span><kbd>↑↓</kbd> select</span>
        <span><kbd>↩</kbd> open</span>
        <span><kbd>tab</kbd> edit path</span>
        <span><kbd>esc</kbd> {query ? 'clear' : 'close'}</span>
        <span class="count">{rows.filter((r) => r.src !== 'typed').length} folders</span>
      </div>
    </form>
    </div>
  </div>
{/if}

<style>
  .veil {
    position: fixed;
    inset: 0;
    z-index: 110;
    display: flex;
    justify-content: center;
    align-items: flex-start;
    padding-top: 12vh;
    background: rgba(0, 0, 0, 0.55);
    backdrop-filter: blur(4px);
  }
  .box {
    width: min(640px, calc(100vw - 48px));
    max-height: 70vh;
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 12px;
    background: var(--panel);
    border: 1px solid var(--accent);
    box-shadow: 0 0 32px rgba(var(--accent-rgb), 0.3), 0 18px 48px rgba(0, 0, 0, 0.5);
  }
  .contents { display: contents; }
  .head { display: flex; align-items: center; gap: 10px; }
  .tag { padding: 0 6px; background: var(--accent); color: var(--ink); font-weight: 700; }
  .hint { flex: 1; color: var(--dim); font-size: 0.9em; }
  .browse { all: unset; padding: 1px 10px; border: 1px solid var(--line); color: var(--txt2); cursor: pointer; }
  .browse:hover, .browse:focus-visible { border-color: var(--accent); color: var(--hi); }
  .field {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 7px 10px;
    background: rgba(var(--bg-rgb), 0.6);
    border: 1px solid var(--line);
  }
  .field:focus-within { border-color: var(--accent); box-shadow: 0 0 0 1px rgba(var(--accent-rgb), 0.25); }
  .prompt { color: var(--accent); font-weight: 700; }
  input { all: unset; flex: 1; min-width: 0; color: var(--hi); font-size: 1.1em; }
  input::placeholder { color: var(--faint); }
  .clear { all: unset; color: var(--txt2); cursor: pointer; font-size: 10px; padding: 2px 4px; }
  .clear:hover { color: var(--hi); }
  .err { color: var(--red); font-size: 0.9em; }
  .list { flex: 1; min-height: 0; overflow-y: auto; display: grid; align-content: start; gap: 1px; }
  .group {
    color: var(--faint);
    font-size: 0.8em;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    padding: 6px 8px 2px;
  }
  .rrow { display: flex; align-items: center; min-width: 0; }
  .ritem {
    all: unset;
    flex: 1;
    display: flex;
    align-items: baseline;
    gap: 10px;
    min-width: 0;
    padding: 5px 8px;
    cursor: pointer;
    border-left: 2px solid transparent;
  }
  .ico { flex: none; width: 1ch; color: var(--dim); }
  .ritem b { color: var(--hi); font-weight: 600; flex: none; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .rpath { flex: 1; min-width: 0; color: var(--dim); font-size: 0.88em; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  mark { background: none; color: var(--accent); font-weight: 700; }
  .src { flex: none; font-size: 0.8em; color: var(--violet); border: 1px solid rgba(var(--violet-rgb), 0.4); padding: 0 4px; }
  .ritem kbd { flex: none; color: var(--faint); font-family: inherit; font-size: 0.85em; }
  .ritem.sel { background: rgba(var(--accent-rgb), 0.14); border-left-color: var(--accent); }
  .ritem.sel .ico, .ritem.sel kbd { color: var(--accent); }
  .ritem:focus-visible { outline: 1px solid var(--accent); }
  .ritem.chosen { background: rgba(var(--accent-rgb), 0.3); }
  .rx, .rx-gap { flex: none; width: 22px; height: 22px; margin-left: 2px; }
  .rx {
    all: unset;
    display: grid;
    place-items: center;
    width: 22px;
    height: 22px;
    border-radius: 3px;
    font-size: 10px;
    color: var(--faint);
    cursor: pointer;
    opacity: 0;
  }
  .rrow:hover .rx, .rx:focus-visible { opacity: 1; }
  .rx:hover { color: var(--red); background: rgba(var(--red-rgb), 0.15); }
  .empty { padding: 18px 8px; color: var(--dim); text-align: center; }
  .foot {
    display: flex;
    gap: 14px;
    padding-top: 6px;
    border-top: 1px solid var(--line-soft);
    color: var(--faint);
    font-size: 0.85em;
  }
  .foot kbd { font-family: inherit; color: var(--txt2); border: 1px solid var(--line); padding: 0 4px; margin-right: 3px; }
  .count { margin-left: auto; }
</style>
