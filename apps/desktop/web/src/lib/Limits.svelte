<!--
  Üst bar limitleri (OZELLIKLER.md §2.1): araç başına 5 saatlik ve haftalık kullanım, çubukla ve sıfırlanma saatiyle.
  Veri yoksa gizli. Claude: statusLine entegrasyonu; Codex: son rollout (yaklaşık).
-->
<script lang="ts">
  import { onMount } from 'svelte'
  import { engine, inTauri } from './engine.svelte'
  import * as integrations from './integrations'
  import { now } from './now.svelte'
  import type { LimitWindow } from './types'
  import { ui } from './ui.svelte'

  const HOT = 80
  const limits = $derived((engine.snapshot?.limits ?? []).filter((l) => l.fiveHour || l.weekly))

  /** Süresi dolmuş pencere: kayıtlı yüzde eski pencereye ait, yeni pencere için bilinmiyor → 0 ve "reset" */
  const expired = (w: LimitWindow) => !!w.resetsAt && w.resetsAt * 1000 <= now.value
  const pct = (w: LimitWindow) => (expired(w) ? 0 : w.usedPct)

  /** Claude'un statusLine'ı silinmiş bir kopyayı çağırıyor: limitler hiç güncellenmez */
  let broken = $state(false)
  async function check() {
    if (!inTauri) return
    const st = await integrations.status().catch(() => [])
    broken = st.some((i) => i.id === 'claude-statusline' && i.enabled && i.otherCopyMissing)
  }
  onMount(() => {
    void check()
    const t = setInterval(() => !document.hidden && void check(), 120_000)
    return () => clearInterval(t)
  })
  // Ayarlar kapanınca (onarım sonrası) hemen yeniden bak
  $effect(() => {
    if (!ui.settings) void check()
  })

  function resets(w: LimitWindow): string {
    if (!w.resetsAt) return ''
    const ms = w.resetsAt * 1000 - now.value
    if (ms <= 0) return 'new window, updates on the next Claude reply'
    const m = Math.round(ms / 60000)
    if (m < 60) return `resets in ${m}m`
    const d = new Date(w.resetsAt * 1000)
    return m < 24 * 60
      ? `resets ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
      : `resets ${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' })}`
  }
</script>

{#each limits as l (l.tool)}
  <div class="limits" title="{l.tool} usage limits{l.tool === 'codex' ? ' (from the last Codex session, approximate)' : ''}">
    <span class="tool">{l.tool}</span>
    {#each [['5h', l.fiveHour], ['week', l.weekly]] as const as [name, w] (name)}
      {#if w}
        <div class="w" class:hot={pct(w) >= HOT} class:stale={expired(w) || (broken && l.tool === 'claude')} title="{name}: {Math.round(pct(w))}% · {resets(w)}">
          <span class="n">{name} <b>{Math.round(pct(w))}%</b></span>
          <span class="bar"><i style:width="{Math.min(100, pct(w))}%"></i></span>
        </div>
      {/if}
    {/each}
    {#if broken && l.tool === 'claude'}
      <button class="fix" title="Claude's statusLine calls a copy of this app that no longer exists, so these limits stopped updating. Click to fix." onclick={() => ui.openSettings('integrations')}>⚠ fix</button>
    {/if}
  </div>
{/each}

<style>
  .limits { display: flex; align-items: center; gap: 8px; flex: none; }
  .tool { color: var(--dim); font-size: 0.85em; }
  .w { display: grid; gap: 2px; min-width: 64px; }
  .n { color: var(--dim); font-size: 0.85em; white-space: nowrap; }
  .n b { color: var(--hi); }
  .bar { height: 3px; background: var(--line-soft); }
  .bar i { display: block; height: 100%; background: var(--accent); }
  .hot .n b { color: var(--red); }
  .hot .bar i { background: var(--red); box-shadow: 0 0 8px rgba(var(--red-rgb), 0.8); }
  .stale { opacity: 0.5; }
  .fix {
    all: unset;
    padding: 0 6px;
    border: 1px solid rgba(var(--amber-rgb), 0.6);
    color: var(--amber);
    font-size: 0.85em;
    cursor: pointer;
    white-space: nowrap;
  }
  .fix:hover, .fix:focus-visible { background: rgba(var(--amber-rgb), 0.12); }
</style>
