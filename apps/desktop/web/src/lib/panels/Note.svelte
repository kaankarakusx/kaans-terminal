<!--
  note: kullanıcının kendi notu (yalnızca bu cihazda, localStorage). Tıkla = düzenle, dışarı tıkla / Esc = kaydet.
  Görünüm Markdown olarak çizilir (noteMd.ts; HTML üretilmez): başlıklar, listeler, - [ ] yapılacak (tıklayınca
  işaretlenir), alıntı, kod bloğu, tablo, kalın/italik/kod, bağlantılar (tarayıcıda açılır).
-->
<script lang="ts">
  import { tick, untrack } from 'svelte'
  import { openUrl } from '@tauri-apps/plugin-opener'
  import Panel from '../Panel.svelte'
  import { inTauri } from '../engine.svelte'
  import { parseNote, toggleTodo, type Span } from '../noteMd'

  const KEY = 'ui.note'

  interface Saved {
    text: string
    edited: number
  }

  function load(): Saved {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
      if (raw && typeof raw.text === 'string') return { text: raw.text, edited: raw.edited ?? 0 }
    } catch {
      /* bozuk kayıt: boş not */
    }
    return { text: '', edited: 0 }
  }

  let note = $state(load())
  let editing = $state(false)
  let draft = $state('')
  let area = $state<HTMLTextAreaElement>()

  // Başka pencerede değişirse (ikinci ana pencere yok ama sekme/yeniden yükleme) güncel kal.
  $effect(() => {
    const on = (e: StorageEvent) => {
      if (e.key === KEY && !untrack(() => editing)) note = load()
    }
    window.addEventListener('storage', on)
    return () => window.removeEventListener('storage', on)
  })

  function save(text: string) {
    if (text === note.text) return
    note = { text, edited: Date.now() }
    localStorage.setItem(KEY, JSON.stringify(note))
  }

  async function edit() {
    draft = note.text
    editing = true
    await tick()
    untrack(() => area)?.focus()
  }

  function done() {
    save(draft.replace(/\s+$/, ''))
    editing = false
  }

  function keydown(e: KeyboardEvent) {
    if (e.key === 'Escape' || (e.key === 'Enter' && (e.metaKey || e.ctrlKey))) {
      e.preventDefault()
      done()
    }
  }

  /** "- [ ]" satırını işaretle / kaldır (düzenlemeye girmeden). */
  function toggle(line: number) {
    save(toggleTodo(note.text, line))
  }

  function open(e: MouseEvent, href: string) {
    e.preventDefault()
    if (inTauri) void openUrl(href)
    else window.open(href, '_blank', 'noopener')
  }

  const blocks = $derived(parseNote(note.text))

  const meta = $derived(
    note.edited
      ? `edited ${new Date(note.edited).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · only you`
      : 'only you',
  )
</script>

{#snippet spans(list: Span[])}
  {#each list as s, k (k)}{#if s.href}<a
        href={s.href}
        class:b={s.bold}
        class:i={s.italic}
        class:s={s.strike}
        class:c={s.code}
        onclick={(e) => open(e, s.href!)}>{s.text}</a
      >{:else if s.bold || s.italic || s.strike || s.code}<span
        class:b={s.bold}
        class:i={s.italic}
        class:s={s.strike}
        class:c={s.code}>{s.text}</span
      >{:else}{s.text}{/if}{/each}
{/snippet}

<Panel tag="note" id="note" {meta}>
  {#if editing}
    <textarea
      bind:this={area}
      bind:value={draft}
      onblur={done}
      onkeydown={keydown}
      spellcheck="false"
      aria-label="note"
      placeholder={'# title\n- item\n- [ ] todo\n**bold** *italic* `code` [link](https://…)'}
    ></textarea>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="view"
      role="button"
      tabindex="0"
      title="click to edit · esc or ⌘↩ to save"
      onclick={(e) => !(e.target as HTMLElement).closest('.todo, a') && !getSelection()?.toString() && edit()}
      onkeydown={(e) => e.key === 'Enter' && edit()}
    >
      {#each blocks as b, i (i)}
        {#if b.k === 'gap'}
          <div class="gap"></div>
        {:else if b.k === 'h'}
          <div class="h h{b.level}">{@render spans(b.spans)}</div>
        {:else if b.k === 'p'}
          <p>{#each b.lines as l, j (j)}{#if j}<br />{/if}{@render spans(l)}{/each}</p>
        {:else if b.k === 'li'}
          {#if b.todo !== null}
            <button
              class="li todo"
              class:done={b.todo}
              style:--depth={b.depth}
              aria-pressed={b.todo}
              onclick={() => toggle(b.line)}
            >
              <span class="mark">{b.todo ? '■' : '□'}</span><span>{@render spans(b.spans)}</span>
            </button>
          {:else}
            <div class="li" style:--depth={b.depth}>
              <span class="mark" class:num={b.marker}>{b.marker ?? (b.depth % 2 ? '·' : '›')}</span><span
                >{@render spans(b.spans)}</span
              >
            </div>
          {/if}
        {:else if b.k === 'quote'}
          <blockquote>{#each b.lines as l, j (j)}{#if j}<br />{/if}{@render spans(l)}{/each}</blockquote>
        {:else if b.k === 'code'}
          <div class="code">
            {#if b.lang}<span class="lang">{b.lang}</span>{/if}
            <pre>{b.text}</pre>
          </div>
        {:else if b.k === 'hr'}
          <hr />
        {:else if b.k === 'table'}
          <div class="table">
            <table>
              <thead>
                <tr>
                  {#each b.head as c, j (j)}<th style:text-align={b.align[j]}>{@render spans(c)}</th>{/each}
                </tr>
              </thead>
              <tbody>
                {#each b.rows as r, ri (ri)}
                  <tr>{#each r as c, j (j)}<td style:text-align={b.align[j]}>{@render spans(c)}</td>{/each}</tr>
                {/each}
              </tbody>
            </table>
          </div>
        {/if}
      {:else}
        <div class="empty">click to write a note · markdown works</div>
      {/each}
    </div>
  {/if}
</Panel>

<style>
  .view {
    min-height: 100%;
    padding: 8px 12px;
    cursor: text;
    outline: none;
  }
  .view:focus-visible { box-shadow: inset 0 0 0 1px rgba(var(--accent-rgb), 0.5); }
  .view :global(*) { overflow-wrap: anywhere; }
  .h { color: var(--hi); font-weight: 700; margin: 6px 0 4px; }
  .h:first-child { margin-top: 2px; }
  .h1 { font-size: 1.6em; letter-spacing: 0.02em; }
  .h2 { font-size: 1.25em; color: var(--accent); }
  .h3 { font-size: 1.1em; }
  .h4, .h5, .h6 { color: var(--txt); }
  p { margin: 0; color: var(--txt2); }
  .li {
    display: flex;
    gap: 6px;
    padding-left: calc(var(--depth, 0) * 14px + 2px);
    color: var(--txt2);
  }
  .mark { flex: none; color: var(--accent); min-width: 8px; }
  .mark.num { color: var(--dim); }
  .todo {
    width: 100%;
    border: 0;
    background: none;
    font: inherit;
    text-align: left;
    cursor: pointer;
    padding-top: 0;
    padding-bottom: 0;
    padding-right: 0;
  }
  .todo.done { color: var(--dim); text-decoration: line-through; }
  .todo.done .mark { color: var(--dim); }
  blockquote {
    margin: 2px 0;
    padding: 2px 0 2px 10px;
    border-left: 2px solid rgba(var(--accent-rgb), 0.5);
    color: var(--dim);
  }
  .code {
    position: relative;
    margin: 4px 0;
    background: rgba(var(--accent-rgb), 0.05);
    border: 1px solid var(--line);
  }
  .code pre { margin: 0; padding: 6px 8px; color: var(--txt); white-space: pre; overflow-x: auto; font: inherit; }
  .code .lang { position: absolute; top: 2px; right: 6px; color: var(--faint); font-size: 0.85em; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 8px 0; }
  .table { overflow-x: auto; margin: 4px 0; }
  table { border-collapse: collapse; color: var(--txt2); }
  th, td { border: 1px solid var(--line); padding: 2px 8px; text-align: left; }
  th { color: var(--hi); background: rgba(var(--accent-rgb), 0.06); }
  .b { font-weight: 700; color: var(--txt); }
  .i { font-style: italic; }
  .s { text-decoration: line-through; color: var(--dim); }
  .c { padding: 0 3px; background: rgba(var(--accent-rgb), 0.1); color: var(--accent); }
  a { color: var(--cyan); text-decoration: underline; text-decoration-color: rgba(var(--cyan-rgb), 0.4); }
  a:hover { text-decoration-color: var(--cyan); }
  .gap { height: 0.7em; }
  .empty { color: var(--dim); padding-top: 4px; }
  textarea {
    display: block;
    width: 100%;
    height: 100%;
    min-height: 100%;
    box-sizing: border-box;
    padding: 8px 12px;
    border: 0;
    outline: none;
    resize: none;
    background: rgba(var(--accent-rgb), 0.04);
    color: var(--txt);
    font: inherit;
    line-height: 1.5;
  }
  textarea::placeholder { color: var(--faint); }
</style>
