<!--
  Anahtar/değer tablosu (params, headers, form, koleksiyon değişkenleri). Sondaki boş satıra yazınca yeni satır
  olur. Satır: açık/kapalı, anahtar, değer, sil. Her değişiklikte `onchange` (params → URL eşitlemesi için).
-->
<script lang="ts">
  import { tick } from 'svelte'
  import Icon from '../Icon.svelte'
  import { kv, type Kv } from './types'

  let {
    rows = $bindable(),
    keyHint = 'key',
    valueHint = 'value',
    suggest = [],
    onchange,
  }: { rows: Kv[]; keyHint?: string; valueHint?: string; suggest?: string[]; onchange?: () => void } = $props()

  let ghostKey = $state('')
  let ghostValue = $state('')
  const listId = `kvs-${Math.random().toString(36).slice(2, 8)}`

  async function commitGhost(focus: 'key' | 'value', el: HTMLInputElement) {
    if (!ghostKey && !ghostValue) return
    const start = el.selectionStart
    const box = el.closest('.kv')
    const row = kv(ghostKey, ghostValue)
    rows.push(row)
    ghostKey = ''
    ghostValue = ''
    onchange?.()
    // Yazmaya yeni satırda devam et
    await tick()
    const t = box?.querySelector<HTMLInputElement>(`[data-id="${row.id}"] input.${focus}`)
    if (t) {
      t.focus()
      if (start != null) t.setSelectionRange(start, start)
    }
  }

  function remove(i: number) {
    rows.splice(i, 1)
    onchange?.()
  }
</script>

<div class="kv" role="table">
  <div class="row head" role="row">
    <span role="columnheader" aria-label="enabled"></span>
    <span role="columnheader">{keyHint}</span>
    <span role="columnheader">{valueHint}</span>
    <span role="columnheader" aria-label="actions"></span>
  </div>
  {#each rows as r, i (r.id)}
    <div class="row" class:off={!r.enabled} role="row" data-id={r.id}>
      <input type="checkbox" bind:checked={r.enabled} onchange={() => onchange?.()} aria-label="enabled" />
      <input class="key" bind:value={r.key} oninput={() => onchange?.()} placeholder={keyHint} spellcheck="false" autocapitalize="off" autocomplete="off" list={suggest.length ? listId : undefined} />
      <input class="value" bind:value={r.value} oninput={() => onchange?.()} placeholder={valueHint} spellcheck="false" autocapitalize="off" autocomplete="off" />
      <button class="del" title="remove" aria-label="remove {r.key || 'row'}" onclick={() => remove(i)}><Icon name="x" size={12} /></button>
    </div>
  {/each}
  <div class="row ghost" role="row">
    <span></span>
    <input class="key" bind:value={ghostKey} oninput={(e) => commitGhost('key', e.currentTarget)} placeholder="add {keyHint}" spellcheck="false" autocapitalize="off" autocomplete="off" list={suggest.length ? listId : undefined} />
    <input class="value" bind:value={ghostValue} oninput={(e) => commitGhost('value', e.currentTarget)} placeholder={valueHint} spellcheck="false" autocapitalize="off" autocomplete="off" />
    <span></span>
  </div>
  {#if suggest.length}
    <datalist id={listId}>{#each suggest as s (s)}<option value={s}></option>{/each}</datalist>
  {/if}
</div>

<style>
  .kv { display: flex; flex-direction: column; border: 1px solid var(--line-soft); }
  .row { display: grid; grid-template-columns: 26px minmax(120px, 2fr) 3fr 26px; align-items: center; border-bottom: 1px solid var(--line-soft); }
  .row:last-of-type { border-bottom: 0; }
  .head { color: var(--dim); font-size: 0.85em; background: rgba(var(--panel-rgb), 0.6); }
  .head span { padding: 2px 7px; }
  .row input:not([type='checkbox']) {
    all: unset;
    min-width: 0;
    padding: 4px 7px;
    color: var(--hi);
    font: inherit;
    border-left: 1px solid var(--line-soft);
  }
  .row input:not([type='checkbox']):focus { background: rgba(var(--accent-rgb), 0.07); box-shadow: inset 0 0 0 1px rgba(var(--accent-rgb), 0.5); }
  .row input::placeholder { color: var(--faint); }
  input[type='checkbox'] { justify-self: center; accent-color: var(--accent); margin: 0; }
  .off input:not([type='checkbox']) { color: var(--dim); text-decoration: line-through; text-decoration-color: var(--faint); }
  .ghost input::placeholder { color: var(--faint); }
  .del { all: unset; display: grid; place-items: center; height: 100%; color: var(--faint); cursor: pointer; }
  .del:hover, .del:focus-visible { color: var(--red); }
</style>
