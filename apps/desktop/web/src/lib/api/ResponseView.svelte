<!--
  Yanıt bölmesi: durum, süre, boyut; gövde (pretty/raw, Shiki ile renkli), başlıklar, gönderilen istek.
  Gövde olduğu gibi gösterilir (redact() istisnası, bkz. src-tauri/src/api.rs başı).
-->
<script lang="ts">
  import { tick, untrack } from 'svelte'
  import Icon from '../Icon.svelte'
  import { tokenize, type Tok } from '../code/highlight'
  import { now } from '../now.svelte'
  import type { Result } from './client.svelte'

  let { result, oncancel }: { result: Result | undefined; oncancel: () => void } = $props()

  let view = $state<'body' | 'headers' | 'request'>('body')
  let pretty = $state(true)
  let wrap = $state(false)
  let copied = $state(false)
  let lines = $state<Tok[][] | null>(null)

  const MAX_HL = 200_000
  /** renklendirilmemiş gövdede arama için satırlara bölme sınırı */
  const MAX_FIND = 4_000_000
  const MAX_HITS = 10_000

  let finding = $state(false)
  let query = $state('')
  let cur = $state(0)
  let findInput: HTMLInputElement | undefined = $state()
  let pre: HTMLPreElement | undefined = $state()
  let sec: HTMLElement | undefined = $state()

  const res = $derived(result?.res)
  const lang = $derived.by(() => {
    const ct = res?.contentType.toLowerCase() ?? ''
    if (ct.includes('json')) return 'json'
    if (ct.includes('html')) return 'html'
    if (ct.includes('xml')) return 'xml'
    if (ct.includes('javascript')) return 'javascript'
    if (ct.includes('css')) return 'css'
    const b = res?.body.trimStart() ?? ''
    return b.startsWith('{') || b.startsWith('[') ? 'json' : null
  })
  const text = $derived.by(() => {
    if (!res || res.binary) return ''
    if (pretty && lang === 'json' && res.body.length < 8_000_000) {
      try {
        return JSON.stringify(JSON.parse(res.body), null, 2)
      } catch {
        return res.body
      }
    }
    return res.body
  })

  $effect(() => {
    const t = text
    const l = lang
    lines = null
    if (!t || t.length > MAX_HL || !l) return
    let live = true
    void tokenize(t, l).then((r) => live && (lines = r))
    return () => {
      live = false
    }
  })

  // Gösterilen satırlar: renkliyse Shiki satırları, değilse arama açıkken düz satırlar.
  const rows = $derived<Tok[][] | null>(
    lines ?? (query && text.length <= MAX_FIND ? text.split('\n').map((l) => [{ content: l }]) : null),
  )

  /** satır → [başlangıç, bitiş, genel sıra] */
  const hits = $derived.by(() => {
    const byLine = new Map<number, [number, number, number][]>()
    let total = 0
    if (!query || !rows) return { byLine, total }
    const re = new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu')
    for (let i = 0; i < rows.length && total < MAX_HITS; i++) {
      const line = rows[i].map((t) => t.content).join('')
      let m: RegExpExecArray | null
      re.lastIndex = 0
      while ((m = re.exec(line)) && total < MAX_HITS) {
        let list = byLine.get(i)
        if (!list) byLine.set(i, (list = []))
        list.push([m.index, m.index + m[0].length, total++])
      }
    }
    return { byLine, total }
  })

  $effect(() => {
    void query
    void result
    cur = 0
  })

  // Geçerli eşleşmeyi görünür yap.
  $effect(() => {
    if (!hits.total) return
    void cur
    void tick().then(() =>
      untrack(() => pre)?.querySelector('.cur')?.scrollIntoView({ block: 'center', inline: 'nearest' }),
    )
  })

  /** Satırın token'larını eşleşme sınırlarından böler. */
  function split(line: Tok[], hs: [number, number, number][]) {
    const out: (Tok & { hit?: boolean; on?: boolean })[] = []
    let pos = 0
    let k = 0
    for (const t of line) {
      const end = pos + t.content.length
      let p = pos
      while (p < end) {
        while (k < hs.length && hs[k][1] <= p) k++
        if (k < hs.length && hs[k][0] <= p) {
          const e = Math.min(end, hs[k][1])
          out.push({ ...t, content: t.content.slice(p - pos, e - pos), hit: true, on: hs[k][2] === cur })
          p = e
        } else {
          const e = Math.min(end, k < hs.length ? hs[k][0] : end)
          out.push({ ...t, content: t.content.slice(p - pos, e - pos) })
          p = e
        }
      }
      pos = end
    }
    return out
  }

  function step(d: number) {
    if (hits.total) cur = (cur + d + hits.total) % hits.total
  }

  async function openFind() {
    view = 'body'
    finding = true
    await tick()
    findInput?.focus()
    findInput?.select()
  }

  function closeFind() {
    finding = false
    query = ''
  }

  function onFindKey(e: KeyboardEvent) {
    if (e.key === 'Enter') {
      e.preventDefault()
      step(e.shiftKey ? -1 : 1)
    } else if (e.key === 'Escape') {
      e.preventDefault()
      closeFind()
    }
  }

  function onWinKey(e: KeyboardEvent) {
    if (!res || res.binary || e.defaultPrevented || !(e.metaKey || e.ctrlKey) || e.altKey) return
    if (!sec || sec.offsetParent === null) return
    const k = e.key.toLowerCase()
    if (k === 'f' && !e.shiftKey) {
      e.preventDefault()
      void openFind()
    } else if (k === 'g' && finding) {
      e.preventDefault()
      step(e.shiftKey ? -1 : 1)
    }
  }

  function size(n: number): string {
    if (n < 1024) return `${n} B`
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`
    return `${(n / 1024 / 1024).toFixed(2)} MB`
  }

  const cls = $derived(!res ? '' : res.status >= 500 ? 's5' : res.status >= 400 ? 's4' : res.status >= 300 ? 's3' : 's2')

  async function copy() {
    await navigator.clipboard.writeText(text).catch(() => {})
    copied = true
    setTimeout(() => (copied = false), 1200)
  }
</script>

<svelte:window onkeydown={onWinKey} />

<section class="resp" aria-label="response" bind:this={sec}>
  {#if !result}
    <div class="empty">
      <p>Send the request to see the response here.</p>
      <p class="keys"><kbd>⌘↩</kbd> send · paste a <code>curl</code> command into the URL bar to import it</p>
    </div>
  {:else if result.loading}
    <div class="empty">
      <p class="sending"><span class="spin" aria-hidden="true"></span> sending… {((now.value - result.started) / 1000).toFixed(1)} s</p>
      <button class="ghost" onclick={oncancel}>cancel <kbd>esc</kbd></button>
    </div>
  {:else if result.error}
    <div class="failed" role="alert">
      <b>{result.error === 'cancelled' ? 'cancelled' : 'could not send the request'}</b>
      {#if result.error !== 'cancelled'}<span>{result.error}</span>{/if}
    </div>
  {:else if res}
    <div class="bar">
      <span class="status {cls}" title="HTTP status">{res.status} {res.statusText}</span>
      <span class="m" title="time">{res.ms} ms</span>
      <span class="m" title="body size">{size(res.size)}{res.truncated ? '+' : ''}</span>
      {#if res.url && res.url.replace(/\/$/, '') !== res.sent.url.replace(/\/$/, '') && !res.sent.url.includes('•••')}
        <span class="m redir" title="redirected to {res.url}">→ {res.url}</span>
      {/if}
      <span class="grow"></span>
      <div class="seg" role="tablist" aria-label="response view">
        <button role="tab" aria-selected={view === 'body'} class:on={view === 'body'} onclick={() => (view = 'body')}>body</button>
        <button role="tab" aria-selected={view === 'headers'} class:on={view === 'headers'} onclick={() => (view = 'headers')}>headers <span>{res.headers.length}</span></button>
        <button role="tab" aria-selected={view === 'request'} class:on={view === 'request'} onclick={() => (view = 'request')}>request</button>
      </div>
    </div>
    {#if res.sent.unresolved.length}
      <div class="warn" role="status">⚠ no value for {res.sent.unresolved.map((v) => `{{${v}}}`).join(', ')}: sent as typed. Pick an environment or add the variable.</div>
    {/if}

    {#if view === 'body'}
      {#if res.binary}
        <div class="empty"><p>Binary response · {size(res.size)} · {res.contentType || 'unknown type'}</p></div>
      {:else}
        <div class="tools">
          {#if lang === 'json'}
            <button class:on={pretty} onclick={() => (pretty = true)}>pretty</button>
            <button class:on={!pretty} onclick={() => (pretty = false)}>raw</button>
          {/if}
          <button class:on={wrap} onclick={() => (wrap = !wrap)} aria-pressed={wrap}>wrap</button>
          <span class="lang">{lang ?? 'text'}</span>
          <span class="grow"></span>
          {#if finding}
            <span class="find">
              <Icon name="search" size={11} />
              <input
                bind:this={findInput}
                bind:value={query}
                onkeydown={onFindKey}
                placeholder="find in body"
                aria-label="find in body"
                spellcheck="false"
                autocomplete="off"
              />
              <span class="cnt" class:none={query && !hits.total}>
                {#if !query}&nbsp;{:else if !rows}too large{:else if hits.total}{cur + 1}/{hits.total}{hits.total >= MAX_HITS ? '+' : ''}{:else}no matches{/if}
              </span>
              <button onclick={() => step(-1)} disabled={!hits.total} title="previous (⇧↩)" aria-label="previous match"><Icon name="up" size={11} /></button>
              <button onclick={() => step(1)} disabled={!hits.total} title="next (↩)" aria-label="next match"><Icon name="down" size={11} /></button>
              <button onclick={closeFind} title="close (esc)" aria-label="close find"><Icon name="x" size={11} /></button>
            </span>
          {:else}
            <button onclick={openFind} title="find in body (⌘F)" aria-label="find in body"><Icon name="search" size={12} /><span>find</span></button>
          {/if}
          {#if res.truncated}<span class="trunc">showing the first 20 MB</span>{/if}
          <button onclick={copy} title="copy body" aria-label="copy body"><Icon name={copied ? 'check' : 'copy'} size={12} /><span>{copied ? 'copied' : 'copy'}</span></button>
        </div>
        <pre class="code" class:wrap bind:this={pre}>{#if rows}{#each rows as line, i (i)}{@const hs = hits.byLine.get(i)}<span class="ln">{#if hs}{#each split(line, hs) as t, j (j)}<span style:color={t.color} class:i={t.italic} class:b={t.bold} class:hit={t.hit} class:cur={t.on}>{t.content}</span>{/each}{:else}{#each line as t, j (j)}<span style:color={t.color} class:i={t.italic} class:b={t.bold}>{t.content}</span>{/each}{/if}</span>
{/each}{:else}{text || '(empty body)'}{/if}</pre>
      {/if}
    {:else if view === 'headers'}
      <div class="hdrs">
        {#each res.headers as [k, v], i (i)}
          <div class="h"><span class="k">{k}</span><span class="v">{v}</span></div>
        {/each}
      </div>
    {:else}
      <div class="hdrs">
        <div class="h"><span class="k">{res.sent.method}</span><span class="v">{res.sent.url}</span></div>
        {#each res.sent.headers as [k, v], i (i)}
          <div class="h"><span class="k">{k}</span><span class="v">{v}</span></div>
        {/each}
        <p class="note">Secret values are shown as •••. Headers ureq adds itself (Host, Content-Length, User-Agent if unset) are not listed.</p>
      </div>
    {/if}
  {/if}
</section>

<style>
  .resp {
    display: flex;
    flex-direction: column;
    min-height: 0;
    height: 100%;
    --shk-foreground: var(--txt);
    --shk-background: transparent;
    --shk-token-keyword: var(--ansi-13);
    --shk-token-string: var(--ansi-10);
    --shk-token-string-expression: var(--ansi-14);
    --shk-token-constant: var(--ansi-11);
    --shk-token-function: var(--ansi-12);
    --shk-token-parameter: var(--txt2);
    --shk-token-punctuation: var(--txt3);
    --shk-token-comment: var(--dim);
    --shk-token-link: var(--cyan);
    --shk-token-inserted: var(--green);
    --shk-token-deleted: var(--red);
    --shk-token-changed: var(--amber);
  }
  .empty { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 8px; color: var(--dim); text-align: center; padding: 16px; }
  .empty p { margin: 0; }
  .keys { font-size: 0.85em; color: var(--faint); }
  kbd { font: inherit; font-size: 0.8em; padding: 0 4px; border: 1px solid var(--line); color: var(--dim); }
  code { color: var(--txt2); }
  .sending { color: var(--accent); display: flex; align-items: center; gap: 8px; }
  .spin { width: 10px; height: 10px; border: 2px solid rgba(var(--accent-rgb), 0.3); border-top-color: var(--accent); border-radius: 50%; animation: spin 0.8s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
  .failed { margin: 12px; padding: 8px 10px; border: 1px solid rgba(var(--red-rgb), 0.45); background: rgba(var(--red-rgb), 0.08); color: var(--red); display: flex; flex-direction: column; gap: 4px; }
  .failed span { color: var(--txt2); }
  .bar { display: flex; align-items: center; gap: 12px; padding: 4px 10px; border-bottom: 1px solid var(--line-soft); white-space: nowrap; min-width: 0; }
  .status { font-weight: 700; padding: 0 6px; border: 1px solid currentColor; }
  .s2 { color: var(--green); }
  .s3 { color: var(--cyan); }
  .s4 { color: var(--warn); }
  .s5 { color: var(--red); }
  .m { color: var(--txt2); }
  .redir { color: var(--dim); overflow: hidden; text-overflow: ellipsis; min-width: 0; }
  .grow { flex: 1; }
  .seg { display: flex; gap: 2px; }
  .seg button, .tools button { all: unset; padding: 0 8px; color: var(--dim); cursor: pointer; border: 1px solid transparent; display: inline-flex; align-items: center; gap: 4px; }
  .seg button span { color: var(--faint); }
  .seg button:hover, .tools button:hover, .seg button:focus-visible, .tools button:focus-visible { color: var(--hi); }
  .seg button.on, .tools button.on { color: var(--hi); border-color: rgba(var(--accent-rgb), 0.5); background: rgba(var(--accent-rgb), 0.08); }
  .warn { padding: 3px 10px; color: var(--warn); background: rgba(var(--warn-rgb), 0.08); border-bottom: 1px solid rgba(var(--warn-rgb), 0.3); }
  .tools { display: flex; align-items: center; gap: 4px; padding: 3px 10px; border-bottom: 1px solid var(--line-soft); font-size: 0.9em; }
  .lang { color: var(--faint); margin-left: 6px; }
  .trunc { color: var(--warn); }
  .code {
    flex: 1;
    min-height: 0;
    overflow: auto;
    margin: 0;
    padding: 8px 10px 16px;
    font: inherit;
    line-height: 1.5;
    color: var(--shk-foreground);
    white-space: pre;
    tab-size: 2;
    user-select: text;
    -webkit-user-select: text;
    counter-reset: ln;
  }
  .code.wrap { white-space: pre-wrap; word-break: break-all; }
  .ln::before { counter-increment: ln; content: counter(ln); display: inline-block; width: 4ch; margin-right: 1.5ch; text-align: right; color: var(--faint); user-select: none; -webkit-user-select: none; }
  .hit { background: rgba(var(--warn-rgb), 0.25); outline: 1px solid rgba(var(--warn-rgb), 0.5); }
  .hit.cur { background: rgba(var(--accent-rgb), 0.55); outline-color: var(--accent); color: var(--hi) !important; }
  .find { display: inline-flex; align-items: center; gap: 4px; color: var(--dim); }
  .find input { all: unset; width: 180px; padding: 0 6px; border: 1px solid var(--line); color: var(--txt); background: rgba(var(--accent-rgb), 0.04); }
  .find input:focus { border-color: rgba(var(--accent-rgb), 0.6); }
  .find .cnt { min-width: 7ch; color: var(--txt2); }
  .find .cnt.none { color: var(--warn); }
  .tools button:disabled { opacity: 0.4; cursor: default; }
  .i { font-style: italic; }
  .b { font-weight: 700; }
  .hdrs { flex: 1; min-height: 0; overflow: auto; padding: 6px 10px 16px; user-select: text; -webkit-user-select: text; }
  .h { display: grid; grid-template-columns: minmax(140px, 28%) 1fr; gap: 12px; padding: 3px 0; border-bottom: 1px solid var(--line-soft); }
  .h .k { color: var(--accent); word-break: break-all; }
  .h .v { color: var(--txt); word-break: break-all; }
  .note { color: var(--dim); font-size: 0.85em; margin: 10px 0 0; }
  .ghost { all: unset; cursor: pointer; padding: 3px 12px; border: 1px solid var(--line); color: var(--txt2); display: inline-flex; gap: 6px; align-items: center; }
  .ghost:hover, .ghost:focus-visible { border-color: var(--accent); color: var(--hi); }
  @media (prefers-reduced-motion: reduce) { .spin { animation: none; } }
</style>
