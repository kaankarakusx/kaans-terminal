<!--
  note: kullanıcının kendi notu (yalnızca bu cihazda, localStorage). Tıkla = düzenle, dışarı tıkla / Esc = kaydet.
  Görünümde basit biçim: "# başlık", "## alt başlık", "- madde", "- [ ] / - [x] yapılacak" (tıklayınca işaretlenir).
-->
<script lang="ts">
  import { tick, untrack } from 'svelte'
  import Panel from '../Panel.svelte'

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
  function toggle(i: number) {
    const lines = note.text.split('\n')
    lines[i] = lines[i].replace(/^(\s*- \[)([ xX])\]/, (_, a: string, c: string) => `${a}${c === ' ' ? 'x' : ' '}]`)
    save(lines.join('\n'))
  }

  type Line =
    | { k: 'h1' | 'h2' | 'p' | 'li'; t: string }
    | { k: 'todo'; t: string; done: boolean }
    | { k: 'gap' }

  const lines = $derived(
    note.text.split('\n').map((raw): Line => {
      const l = raw.trimEnd()
      let m: RegExpMatchArray | null
      if (!l.trim()) return { k: 'gap' }
      if ((m = l.match(/^#\s+(.*)$/))) return { k: 'h1', t: m[1] }
      if ((m = l.match(/^##+\s+(.*)$/))) return { k: 'h2', t: m[1] }
      if ((m = l.match(/^\s*- \[([ xX])\]\s?(.*)$/))) return { k: 'todo', t: m[2], done: m[1] !== ' ' }
      if ((m = l.match(/^\s*[-*]\s+(.*)$/))) return { k: 'li', t: m[1] }
      return { k: 'p', t: l }
    }),
  )

  const meta = $derived(
    note.edited
      ? `edited ${new Date(note.edited).toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} · only you`
      : 'only you',
  )
</script>

<Panel tag="note" id="note" {meta}>
  {#if editing}
    <textarea
      bind:this={area}
      bind:value={draft}
      onblur={done}
      onkeydown={keydown}
      spellcheck="false"
      aria-label="note"
      placeholder={'# title\n- item\n- [ ] todo'}
    ></textarea>
  {:else}
    <!-- svelte-ignore a11y_no_static_element_interactions -->
    <div
      class="view"
      role="button"
      tabindex="0"
      title="click to edit · esc or ⌘↩ to save"
      onclick={(e) => !(e.target as HTMLElement).closest('.todo') && edit()}
      onkeydown={(e) => e.key === 'Enter' && edit()}
    >
      {#each lines as l, i (i)}
        {#if l.k === 'gap'}
          <div class="gap"></div>
        {:else if l.k === 'todo'}
          <button class="todo" class:done={l.done} aria-pressed={l.done} onclick={() => toggle(i)}>
            <span class="box">{l.done ? '■' : '□'}</span><span>{l.t}</span>
          </button>
        {:else}
          <div class={l.k}>{l.t}</div>
        {/if}
      {:else}
        <div class="empty">click to write a note</div>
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
  .h1 {
    color: var(--hi);
    font-size: 1.6em;
    font-weight: 700;
    letter-spacing: 0.02em;
    margin: 2px 0 6px;
    overflow-wrap: anywhere;
  }
  .h2 {
    color: var(--accent);
    font-weight: 700;
    margin: 4px 0 2px;
  }
  .p, .li { color: var(--txt2); white-space: pre-wrap; overflow-wrap: anywhere; }
  .li { padding-left: 14px; position: relative; }
  .li::before { content: '›'; position: absolute; left: 2px; color: var(--accent); }
  .gap { height: 0.7em; }
  .todo {
    display: flex;
    gap: 6px;
    width: 100%;
    padding: 0;
    border: 0;
    background: none;
    color: var(--txt2);
    font: inherit;
    text-align: left;
    cursor: pointer;
  }
  .todo .box { color: var(--accent); flex: none; }
  .todo.done { color: var(--dim); text-decoration: line-through; }
  .todo.done .box { color: var(--dim); }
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
