<!--
  Koleksiyon ağacının bir satırı (kendini çağırır). Tık: istek → sekmede aç, kap → aç/kapa. Çift tık: yeniden
  adlandır. Sağ tık: menü ("move to…" ile başka kaba taşıma; Tauri pencere sürükle-bırakını yakaladığı için
  HTML5 sürükle-bırak kullanılmaz).
-->
<script lang="ts">
  import Self from './TreeNode.svelte'
  import { tick } from 'svelte'
  import { confirm } from '../dialog.svelte'
  import { menu } from '../menu.svelte'
  import { api } from './client.svelte'
  import { toCurl } from './curl'
  import { methodColor, methodShort, type Node } from './types'

  let { node, depth = 0, filter = '' }: { node: Node; depth?: number; filter?: string } = $props()

  let nameEl = $state<HTMLInputElement>()

  const isBox = $derived(node.kind !== 'request')
  const q = $derived(filter.trim().toLowerCase())

  function matches(n: Node): boolean {
    if (!q) return true
    if (n.kind === 'request') return n.name.toLowerCase().includes(q) || n.url.toLowerCase().includes(q) || n.method.toLowerCase() === q
    return n.name.toLowerCase().includes(q) || n.items.some(matches)
  }

  const visible = $derived(matches(node))
  const expanded = $derived(isBox && (q ? true : !!(node as { open?: boolean }).open))
  const active = $derived.by(() => {
    const t = api.current
    return !!t && t.id === node.id && (node.kind === 'request' ? !t.node : !!t.node)
  })
  const count = $derived.by(() => {
    const c = (n: Node): number => (n.kind === 'request' ? 1 : n.items.reduce((s, x) => s + c(x), 0))
    return isBox ? c(node) : 0
  })

  $effect(() => {
    if (api.renaming === node.id) void tick().then(() => { nameEl?.focus(); nameEl?.select() })
  })

  function click() {
    if (node.kind === 'request') api.open(node.id)
    else node.open = !node.open
  }

  function finishRename(e: Event) {
    const v = (e.currentTarget as HTMLInputElement).value.trim()
    if (v) node.name = v.slice(0, 120)
    api.renaming = null
  }

  function remove() {
    const what = node.kind === 'request' ? 'request' : node.kind
    confirm.ask({
      title: `delete ${node.name}?`,
      body: isBox ? `This ${what} and the ${count} request${count === 1 ? '' : 's'} in it are deleted.` : 'This request is deleted.',
      action: 'delete',
      danger: true,
      run: () => api.remove(node.id),
    })
  }

  function context(e: MouseEvent) {
    e.preventDefault()
    e.stopPropagation()
    const id = node.id
    const { clientX: x, clientY: y } = e
    const common = [
      { label: 'rename', action: () => (api.renaming = id) },
      { label: 'duplicate', action: () => api.duplicate(id) },
      ...(node.kind !== 'collection' ? [{ label: 'move to…', action: () => setTimeout(() => moveMenu(x, y)) }] : []),
    ]
    if (node.kind === 'request') {
      const n = node
      menu.show(e.clientX, e.clientY, [
        { label: 'open', action: () => api.open(id) },
        { label: 'copy as cURL', action: () => {
          const t = api.tabs.find((x) => x.id === id && !x.node) ?? { key: '', id }
          void navigator.clipboard.writeText(toCurl(n, api.effectiveAuth(t).auth)).catch(() => {})
        } },
        'sep',
        ...common,
        'sep',
        { label: 'delete', danger: true, action: remove },
      ])
    } else {
      menu.show(e.clientX, e.clientY, [
        { label: 'add request', action: () => api.addRequest(id) },
        { label: 'add folder', action: () => api.addFolder(id) },
        { label: node.kind === 'collection' ? 'variables & auth…' : 'auth…', action: () => api.open(id, true) },
        'sep',
        ...common,
        'sep',
        { label: 'delete', danger: true, action: remove },
      ])
    }
  }

  /** "move to…": hedef kapları ikinci bir menüde listeler (kendisi ve kendi altı hariç) */
  function moveMenu(x: number, y: number) {
    const self = node
    const own = new Set<string>()
    const mark = (n: Node) => { own.add(n.id); if (n.kind !== 'request') n.items.forEach(mark) }
    mark(self)
    const parent = api.find(self.id)?.parents.at(-1)?.id
    const items: { label: string; action: () => void; disabled?: boolean }[] = []
    const walk = (n: Node, path: string) => {
      if (n.kind === 'request' || own.has(n.id)) return
      const label = path ? `${path} / ${n.name}` : n.name
      items.push({ label, disabled: n.id === parent, action: () => api.move(self.id, n.id) })
      n.items.forEach((c) => walk(c, label))
    }
    api.collections.forEach((c) => walk(c, ''))
    menu.show(x, y, items)
  }
</script>

{#if visible}
  <div
    class="row {node.kind}"
    class:active
    style:padding-left="{6 + depth * 12}px"
    role="treeitem"
    aria-selected={active}
    aria-expanded={isBox ? expanded : undefined}
    tabindex="0"
    onclick={click}
    ondblclick={() => (api.renaming = node.id)}
    oncontextmenu={context}
    onkeydown={(e) => {
      if (api.renaming === node.id) return
      if (e.key === 'Enter') { e.preventDefault(); click() }
      else if (e.key === 'F2') { e.preventDefault(); api.renaming = node.id }
      else if ((e.key === 'Backspace' || e.key === 'Delete') && (e.metaKey || e.ctrlKey)) { e.preventDefault(); remove() }
      else if (isBox && e.key === 'ArrowRight') node.kind !== 'request' && (node.open = true)
      else if (isBox && e.key === 'ArrowLeft') node.kind !== 'request' && (node.open = false)
    }}
  >
    {#if isBox}
      <svg class="chev" class:open={expanded} viewBox="0 0 16 16" aria-hidden="true"><path d="M6 4l4 4-4 4" /></svg>
      {#if node.kind === 'collection'}
        <svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2.5 4.5h11v8h-11z M4.5 2.5h7 M2.5 7h11" /></svg>
      {:else}
        <svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4.5V13h12V6H8L6.5 4.5z" /></svg>
      {/if}
    {:else if node.kind === 'request'}
      <span class="m" style:color={methodColor(node.method)}>{methodShort(node.method)}</span>
    {/if}
    {#if api.renaming === node.id}
      <input
        bind:this={nameEl}
        class="rename"
        value={node.name}
        onclick={(e) => e.stopPropagation()}
        onkeydown={(e) => {
          e.stopPropagation()
          if (e.key === 'Enter') finishRename(e)
          else if (e.key === 'Escape') api.renaming = null
        }}
        onblur={finishRename}
        spellcheck="false"
        aria-label="name"
      />
    {:else}
      <span class="name" title={node.kind === 'request' ? `${node.method} ${node.url}` : node.name}>{node.name}</span>
    {/if}
    {#if isBox}
      <span class="n">{count}</span>
      <button class="more" title="settings" aria-label="{node.name} settings" onclick={(e) => { e.stopPropagation(); api.open(node.id, true) }}>
        <svg viewBox="0 0 16 16" aria-hidden="true"><circle cx="4" cy="8" r=".9" /><circle cx="8" cy="8" r=".9" /><circle cx="12" cy="8" r=".9" /></svg>
      </button>
    {/if}
  </div>
  {#if expanded && node.kind !== 'request'}
    {#each node.items as child (child.id)}
      <Self node={child} depth={depth + 1} {filter} />
    {/each}
    {#if !node.items.length && !q}
      <div class="emptyrow" style:padding-left="{30 + depth * 12}px">
        empty · <button onclick={() => api.addRequest(node.id)}>add a request</button>
      </div>
    {/if}
  {/if}
{/if}

<style>
  .row {
    display: flex;
    align-items: center;
    gap: 6px;
    height: 24px;
    padding-right: 6px;
    cursor: pointer;
    color: var(--txt2);
    border-left: 2px solid transparent;
    white-space: nowrap;
    outline: none;
  }
  .row:hover { background: rgba(var(--accent-rgb), 0.05); color: var(--hi); }
  .row:focus-visible { box-shadow: inset 0 0 0 1px var(--accent); }
  .row.active { background: rgba(var(--accent-rgb), 0.12); color: var(--hi); border-left-color: var(--accent); }
  .row.collection { color: var(--txt); font-weight: 700; }
  .chev { width: 10px; height: 10px; flex: none; fill: none; stroke: var(--dim); stroke-width: 2; transition: transform 0.1s; }
  .chev.open { transform: rotate(90deg); }
  .ico { width: 13px; height: 13px; flex: none; fill: none; stroke: var(--dim); stroke-width: 1.4; stroke-linejoin: round; }
  .collection .ico { stroke: var(--accent); }
  .m { flex: none; width: 4.2ch; font-size: 0.78em; font-weight: 700; text-align: right; }
  .name { overflow: hidden; text-overflow: ellipsis; min-width: 0; flex: 1; }
  .rename { all: unset; flex: 1; min-width: 0; padding: 0 4px; border: 1px solid var(--accent); background: rgba(var(--bg-rgb), 0.8); color: var(--hi); font: inherit; }
  .n { color: var(--faint); font-size: 0.8em; font-weight: 400; }
  .more { all: unset; width: 18px; height: 18px; display: grid; place-items: center; opacity: 0; color: var(--dim); }
  .row:hover .more, .row:focus-visible .more, .row.active .more { opacity: 1; }
  .more:hover { color: var(--hi); }
  .more svg { width: 12px; height: 12px; fill: currentColor; }
  .emptyrow { color: var(--faint); font-size: 0.85em; height: 22px; display: flex; align-items: center; gap: 4px; }
  .emptyrow button { all: unset; color: var(--accent); cursor: pointer; }
  .emptyrow button:hover { text-decoration: underline; }
  @media (prefers-reduced-motion: reduce) { .chev { transition: none; } }
</style>
