<!--
  İçe aktarma: Postman Collection v2.0/v2.1, Environment/Globals JSON dosyaları ya da cURL komutu. Dosyalar
  sayfada okunur (File.text()), hiçbir yere gönderilmez. Çevrilemeyen parçalar listelenir.
-->
<script lang="ts">
  import { onMount } from 'svelte'
  import Icon from '../Icon.svelte'
  import { api } from './client.svelte'
  import { importText, type Imported } from './postman'
  import type { Environment } from './types'

  let { onclose }: { onclose: () => void } = $props()

  let text = $state('')
  let err = $state<string | null>(null)
  let done = $state<{ summary: string; warnings: string[] } | null>(null)
  let busy = $state(false)
  let area = $state<HTMLTextAreaElement>()
  let fileEl = $state<HTMLInputElement>()

  onMount(() => area?.focus())

  function merge(into: Imported, add: Imported) {
    into.collections.push(...add.collections)
    into.environments.push(...add.environments)
    into.requests.push(...add.requests)
    into.warnings.push(...add.warnings)
  }

  async function run(sources: { name: string; text: string }[]) {
    err = null
    const all: Imported = { collections: [], environments: [], requests: [], warnings: [] }
    for (const s of sources) {
      try {
        merge(all, importText(s.text))
      } catch (e) {
        err = `${s.name}: ${e instanceof Error ? e.message : e}`
        return
      }
    }
    if (!all.collections.length && !all.environments.length && !all.requests.length) {
      err = 'nothing to import'
      return
    }
    busy = true
    api.collections.push(...all.collections)
    if (all.environments.length) {
      const e = await api.saveEnvs([...($state.snapshot(api.envs) as Environment[]), ...all.environments])
      if (e) {
        busy = false
        err = `environments: ${e}`
        return
      }
      if (!api.envId) api.envId = all.environments[0].id
    }
    for (const r of all.requests) api.openDraft(r)
    busy = false
    const parts = [
      all.collections.length && `${all.collections.length} collection${all.collections.length > 1 ? 's' : ''}`,
      all.environments.length && `${all.environments.length} environment${all.environments.length > 1 ? 's' : ''}`,
      all.requests.length && `${all.requests.length} request${all.requests.length > 1 ? 's' : ''}`,
    ].filter(Boolean)
    done = { summary: `Imported ${parts.join(', ')}.`, warnings: all.warnings }
    if (!all.warnings.length) setTimeout(onclose, 900)
  }

  async function files(list: FileList | null) {
    if (!list?.length) return
    const sources = await Promise.all([...list].map(async (f) => ({ name: f.name, text: await f.text() })))
    await run(sources)
  }
</script>

<div class="scrim" role="presentation" onclick={(e) => e.target === e.currentTarget && onclose()}>
  <div
    class="dlg"
    role="dialog"
    aria-modal="true"
    aria-label="import"
    tabindex="-1"
    onkeydown={(e) => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onclose() }
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && text.trim()) { e.preventDefault(); void run([{ name: 'pasted text', text }]) }
    }}
  >
    <div class="head">
      <h2>import</h2>
      <button class="x" aria-label="close" onclick={onclose}><Icon name="x" /></button>
    </div>

    {#if done}
      <p class="ok">✓ {done.summary}</p>
      {#if done.warnings.length}
        <p class="sub">Some parts could not be converted:</p>
        <ul class="warns">{#each done.warnings as w, i (i)}<li>{w}</li>{/each}</ul>
      {/if}
      <div class="actions"><span class="grow"></span><button class="primary" onclick={onclose}>done</button></div>
    {:else}
      <p class="sub">From Postman: <b>⋯ → Export</b> on a collection (v2.1) or environment, then choose the files here. Or paste a <code>curl</code> command.</p>
      <textarea bind:this={area} bind:value={text} placeholder={'paste Postman JSON or a curl command\n\ncurl https://api.example.com/users -H "Accept: application/json"'} spellcheck="false" autocapitalize="off"></textarea>
      {#if err}<div class="err" role="alert">⚠ {err}</div>{/if}
      <div class="actions">
        <input bind:this={fileEl} type="file" accept=".json,application/json" multiple hidden onchange={(e) => files(e.currentTarget.files)} />
        <button class="ghost" onclick={() => fileEl?.click()}>choose files…</button>
        <span class="grow"></span>
        <button class="ghost" onclick={onclose}>cancel</button>
        <button class="primary" disabled={busy || !text.trim()} onclick={() => run([{ name: 'pasted text', text }])}>import <kbd>⌘↩</kbd></button>
      </div>
    {/if}
  </div>
</div>

<style>
  .scrim { position: fixed; inset: 0; z-index: 60; background: rgba(var(--bg-rgb), 0.6); display: grid; place-items: center; }
  .dlg { width: min(640px, calc(100vw - 40px)); max-height: calc(100vh - 80px); overflow: auto; display: flex; flex-direction: column; gap: 10px; padding: 14px 16px; background: rgb(var(--panel-rgb)); border: 1px solid var(--line); box-shadow: 0 16px 48px rgba(0, 0, 0, 0.5); outline: none; }
  .head { display: flex; align-items: center; }
  h2 { margin: 0; flex: 1; color: var(--accent); font-size: 1em; }
  .x { all: unset; color: var(--txt2); cursor: pointer; padding: 0 4px; }
  .x:hover { color: var(--hi); }
  .sub { margin: 0; color: var(--txt2); line-height: 1.45; }
  .sub b { color: var(--hi); font-weight: 400; }
  code { color: var(--hi); }
  textarea { all: unset; box-sizing: border-box; width: 100%; min-height: 200px; padding: 8px 10px; border: 1px solid var(--line); background: rgba(var(--term-bg-rgb), 0.9); color: var(--hi); font: inherit; white-space: pre; overflow: auto; }
  textarea:focus { border-color: var(--accent); }
  textarea::placeholder { color: var(--faint); }
  .err { color: var(--red); padding: 4px 8px; border: 1px solid rgba(var(--red-rgb), 0.4); background: rgba(var(--red-rgb), 0.08); }
  .ok { margin: 0; color: var(--green); }
  .warns { margin: 0; padding-left: 18px; color: var(--warn); max-height: 240px; overflow: auto; line-height: 1.5; }
  .actions { display: flex; align-items: center; gap: 8px; }
  .grow { flex: 1; }
  .primary, .ghost { all: unset; cursor: pointer; white-space: nowrap; padding: 3px 12px; font-weight: 700; display: inline-flex; gap: 6px; align-items: center; }
  .primary { background: var(--accent); color: var(--ink); }
  .primary kbd { color: var(--ink); border-color: rgba(var(--bg-rgb), 0.35); }
  .primary:hover { filter: brightness(1.15); }
  .primary[disabled] { opacity: 0.45; cursor: default; filter: none; }
  .ghost { border: 1px solid var(--line); color: var(--txt2); }
  .ghost:hover { border-color: var(--accent); color: var(--hi); }
  kbd { font: inherit; font-size: 0.8em; padding: 0 4px; border: 1px solid var(--line); }
</style>
