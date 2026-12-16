<!-- Koleksiyon / klasör ayarları: ad, yetki (içindeki istekler "inherit" ile alır), koleksiyon değişkenleri. -->
<script lang="ts">
  import { confirm } from '../dialog.svelte'
  import AuthEditor from './AuthEditor.svelte'
  import KvTable from './KvTable.svelte'
  import { api } from './client.svelte'
  import type { Collection, Folder, Node } from './types'

  let { node }: { node: Collection | Folder } = $props()

  const count = $derived.by(() => {
    const c = (n: Node): number => (n.kind === 'request' ? 1 : n.items.reduce((s, x) => s + c(x), 0))
    return c(node)
  })
  const parentAuth = $derived.by(() => {
    if (node.kind === 'collection') return null
    const parents = api.find(node.id)?.parents ?? []
    for (const p of [...parents].reverse()) if (p.auth.type !== 'inherit') return { auth: p.auth, from: p.name }
    return { auth: { ...node.auth, type: 'none' as const }, from: null }
  })

  function remove() {
    confirm.ask({
      title: `delete ${node.name}?`,
      body: `This ${node.kind} and the ${count} request${count === 1 ? '' : 's'} in it are deleted.`,
      action: 'delete',
      danger: true,
      run: () => api.remove(node.id),
    })
  }
</script>

<div class="ns">
  <div class="head">
    <span class="kind">{node.kind}</span>
    <input class="title" bind:value={node.name} aria-label="name" spellcheck="false" />
    <span class="n">{count} request{count === 1 ? '' : 's'}</span>
    <span class="grow"></span>
    <button class="link" onclick={() => api.addRequest(node.id)}>+ request</button>
    <button class="link" onclick={() => api.addFolder(node.id)}>+ folder</button>
    <button class="link danger" onclick={remove}>delete</button>
  </div>

  <section>
    <h3>auth</h3>
    <p class="note">Requests inside use this when their auth is set to “inherit”.</p>
    {#if node.kind === 'collection'}
      <AuthEditor bind:auth={node.auth} allowInherit={false} />
    {:else}
      <AuthEditor bind:auth={node.auth} inherited={parentAuth} />
    {/if}
  </section>

  {#if node.kind === 'collection'}
    <section>
      <h3>variables</h3>
      <p class="note">Collection variables are used as <code>{'{{name}}'}</code> in this collection. The selected environment overrides them.
        They are saved in plain text: put tokens and passwords in a secret environment variable instead.</p>
      <KvTable bind:rows={node.vars} keyHint="variable" />
    </section>
  {/if}
</div>

<style>
  .ns { height: 100%; overflow: auto; padding: 12px 16px 24px; display: flex; flex-direction: column; gap: 18px; }
  .head { display: flex; align-items: center; gap: 10px; }
  .kind { color: var(--ink); background: var(--accent); padding: 0 6px; font-size: 0.8em; font-weight: 700; text-transform: uppercase; }
  .title { all: unset; color: var(--hi); font-weight: 700; padding: 1px 4px; border: 1px solid transparent; min-width: 120px; }
  .title:hover { border-color: var(--line-soft); }
  .title:focus { border-color: var(--accent); }
  .n { color: var(--dim); }
  .grow { flex: 1; }
  section { display: flex; flex-direction: column; gap: 8px; max-width: 820px; }
  h3 { margin: 0; color: var(--dim); font-size: 0.85em; font-weight: 600; text-transform: uppercase; letter-spacing: 0.05em; padding-bottom: 3px; border-bottom: 1px solid var(--line-soft); }
  .note { margin: 0; color: var(--dim); font-size: 0.85em; line-height: 1.45; }
  code { color: var(--txt2); }
  .link { all: unset; color: var(--accent); cursor: pointer; white-space: nowrap; }
  .link:hover { text-decoration: underline; }
  .link.danger { color: var(--red); }
</style>
