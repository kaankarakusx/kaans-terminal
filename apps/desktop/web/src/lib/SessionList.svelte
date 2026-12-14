<!--
  Sol: sohbet listesi (OZELLIKLER.md §2.2). Her klasör bir grup; şeridine tıklanınca katlanır. Grupta o klasörde şu an
  açık olanlar kutu kutu: canlı sohbetler (bitmişler gizli) ve uygulamanın açık terminalleri (komut çalışıyor ya da
  hazır). Karta tıklamak sohbeti / terminali açar.
-->
<script lang="ts">
  import Icon from './Icon.svelte'
  import Chevron from './Chevron.svelte'
  import Panel from './Panel.svelte'
  import SessionCard from './SessionCard.svelte'
  import TermCard from './TermCard.svelte'
  import { engine } from './engine.svelte'
  import { favorites } from './favorites.svelte'
  import { openChat, openFavorite } from './terminals'
  import { STATUS_LABEL } from './types'
  import type { SessionView, TerminalView } from './types'
  import { windowFor } from '../term/model.svelte'

  const ORDER = { waiting: 0, idle: 1, busy: 2, ended: 3 } as const

  const groups = $derived.by(() => {
    const map = new Map<string, { name: string; sessions: SessionView[]; terminals: TerminalView[][] }>()
    // Aynı penceredeki (bölme/sekme) terminaller tek kart. Pencere düzeni localStorage'da; snapshot her saniye
    // geldiği için bu türetme de her saniye yeniden okunur.
    const byWin = new Map<string, TerminalView[]>()
    const group = (cwd: string, name: string) => {
      let g = map.get(cwd)
      if (!g) map.set(cwd, (g = { name, sessions: [], terminals: [] }))
      return g
    }
    // Yalnızca şu an açık olanlar: bitmiş sohbetler listede yok
    for (const s of engine.snapshot?.sessions ?? []) if (s.status !== 'ended') group(s.cwd || s.project, s.project).sessions.push(s)
    // İçinde Claude çalışan terminal sohbet kartıyla görünür; içinde uygulama (npm run dev…) çalışan terminal yalnızca
    // orbit.map'te araba olarak (tıklayınca açılır); diğer her açık terminal kendi kutusuyla
    const withApp = new Set((engine.snapshot?.apps ?? []).map((a) => a.terminal).filter(Boolean))
    for (const t of engine.snapshot?.terminals ?? []) {
      if (t.chat || withApp.has(t.id)) continue
      const win = windowFor(t.id)
      const same = win ? byWin.get(win) : undefined
      if (same) same.push(t)
      else {
        const card = [t]
        if (win) byWin.set(win, card)
        group(t.cwd, t.project).terminals.push(card)
      }
    }
    const rank = (g: { sessions: SessionView[]; terminals: TerminalView[][] }) =>
      g.sessions.length ? ORDER[g.sessions[0].status] : g.terminals.some((c) => c.some((t) => t.busy)) ? 2 : 3
    return [...map.entries()]
      .map(([cwd, g]) => ({ cwd, ...g }))
      .sort((a, b) => rank(a) - rank(b))
  })

  // Favoriler: canlıysa durumu, değilse boş halka. Başlıklar canlı sohbetten tazelenir.
  $effect(() => {
    const list = engine.snapshot?.sessions
    if (list) favorites.sync(list)
  })
  const favRows = $derived(
    favorites.list.map((f) => {
      const s = (engine.snapshot?.sessions ?? []).find((x) => x.id === f.id)
      return { f, status: s?.status ?? 'ended', title: s?.title || f.title, project: s?.project || f.project }
    })
      // açık olanlar üstte, sonra eklenme sırası
      .sort((a, b) => Number(a.status === 'ended') - Number(b.status === 'ended')),
  )
  // Klasörlere göre (sohbet listesi gibi); açık olanı olan klasör üstte.
  const favGroups = $derived.by(() => {
    const map = new Map<string, { cwd: string; name: string; rows: typeof favRows }>()
    for (const r of favRows) {
      const cwd = r.f.cwd || r.project
      let g = map.get(cwd)
      if (!g) map.set(cwd, (g = { cwd, name: r.project || cwd, rows: [] }))
      g.rows.push(r)
    }
    return [...map.values()]
  })
  const FAV_SHOWN = 5
  let favOpen = $state(true)
  /** kapatılan favori klasörleri ve tamamı gösterilenler (cwd) */
  let favShut = $state<Record<string, boolean>>({})
  let favAll = $state<Record<string, boolean>>({})

  /** katlanan klasörler (cwd) ve tek satıra indirilen kartlar (oturum id) */
  let collapsed = $state<Record<string, boolean>>({})
  let folded = $state<Record<string, boolean>>({})
  const live = $derived(engine.snapshot?.kpis.sessionsLive ?? 0)
  const terms = $derived(groups.reduce((n, g) => n + g.terminals.length, 0))
  const openTerms = $derived(new Set((engine.snapshot?.terminals ?? []).filter((t) => t.attached).map((t) => t.id)))
</script>

<Panel tag="sessions" id="sessions" meta="{live} live · {engine.snapshot?.sessions.length ?? 0} today{terms ? ` · ${terms} term` : ''}">
  <div class="list">
    {#each groups as g (g.cwd)}
      <div class="folder">
        <button class="strip" title={g.cwd} onclick={() => (collapsed[g.cwd] = !collapsed[g.cwd])}>
          <span class="caret"><Chevron open={!collapsed[g.cwd]} /></span>
          <span class="name">{g.name}</span>
          <span class="count">{g.sessions.length + g.terminals.length}</span>
        </button>
        {#if !collapsed[g.cwd]}
          <div class="cards">
            {#each g.sessions as s (s.id)}
              <SessionCard
                {s}
                folded={folded[s.id]}
                winopen={!!s.terminal && openTerms.has(s.terminal)}
                onfold={() => (folded[s.id] = !folded[s.id])}
                onopen={() => openChat(s)}
              />
            {/each}
            {#each g.terminals as c (c[0].id)}
              <TermCard t={c[0]} panes={c} />
            {/each}
          </div>
        {/if}
      </div>
    {:else}
      <div class="empty">nothing running right now</div>
    {/each}
    {#if favGroups.length}
      <div class="favs">
        <button class="fhead" aria-expanded={favOpen} onclick={() => (favOpen = !favOpen)}>
          <span class="caret"><Chevron open={favOpen} size={11} /></span>
          <span class="fstar">★</span> favorites <span class="count">{favorites.list.length}</span>
        </button>
        {#if favOpen}
          {#each favGroups as g (g.cwd)}
            <div class="fgroup">
              <button
                class="fstrip"
                title={g.cwd}
                aria-expanded={!favShut[g.cwd]}
                onclick={() => (favShut[g.cwd] = !favShut[g.cwd])}
              >
                <span class="caret"><Chevron open={!favShut[g.cwd]} /></span>
                <span class="fname">{g.name}</span>
                <span class="count">{g.rows.length}</span>
              </button>
              {#if !favShut[g.cwd]}
                {#each favAll[g.cwd] ? g.rows : g.rows.slice(0, FAV_SHOWN) as r (r.f.id)}
                  <div class="frow" class:live={r.status !== 'ended'}>
                    <button
                      class="fitem"
                      title="{r.title} · {r.f.cwd}{r.status === 'ended' ? ' · click to resume' : ''}"
                      onclick={() => openFavorite(r.f)}
                    >
                      <span class="hex {r.status}" aria-label={r.status === 'ended' ? 'saved' : STATUS_LABEL[r.status]}
                        >{r.status === 'ended' ? '⬡' : '⬢'}</span
                      >
                      <span class="ftitle">{r.title || r.project}</span>
                    </button>
                    <button
                      class="fx"
                      title="remove from favorites"
                      aria-label="remove {r.title} from favorites"
                      onclick={() => favorites.remove(r.f.id)}><Icon name="x" /></button
                    >
                  </div>
                {/each}
                {#if g.rows.length > FAV_SHOWN}
                  <button class="more" onclick={() => (favAll[g.cwd] = !favAll[g.cwd])}>
                    {favAll[g.cwd] ? 'show less' : `${g.rows.length - FAV_SHOWN} more`}
                  </button>
                {/if}
              {/if}
            </div>
          {/each}
        {/if}
      </div>
    {/if}
  </div>
</Panel>

<style>
  .list { display: grid; grid-template-columns: minmax(0, 1fr); gap: 8px; padding: 8px; }
  .folder { border: 1px solid var(--line-soft); }
  .strip {
    all: unset;
    box-sizing: border-box;
    width: 100%;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 8px;
    cursor: pointer;
    color: var(--txt2);
    background: rgba(var(--accent-rgb), 0.06);
  }
  .strip:hover { color: var(--hi); background: rgba(var(--accent-rgb), 0.12); }
  .strip:focus-visible { outline: 1px solid var(--accent); }
  .caret { color: var(--txt2); width: 14px; display: grid; place-items: center; }
  .strip:hover .caret, .fhead:hover .caret, .fstrip:hover .caret { color: var(--hi); }
  .name { flex: 1; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
  .count { color: var(--dim); }
  .cards { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; padding: 4px; }
  .empty { color: var(--dim); padding: 12px; }
  .favs { display: grid; grid-template-columns: minmax(0, 1fr); gap: 4px; margin-top: 4px; }
  .fhead {
    all: unset;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 2px 4px;
    color: var(--dim);
    font-size: 0.85em;
    font-weight: 700;
    letter-spacing: 0.1em;
    text-transform: uppercase;
    cursor: pointer;
  }
  .fhead:hover { color: var(--hi); }
  .fhead:focus-visible, .fstrip:focus-visible, .more:focus-visible { outline: 1px solid var(--accent); }
  .fstar { color: var(--amber); }
  .fhead .count { font-weight: 400; letter-spacing: 0; }
  .fgroup { display: grid; grid-template-columns: minmax(0, 1fr); gap: 1px; }
  .fstrip {
    all: unset;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 3px 4px;
    cursor: pointer;
  }
  .fname { color: var(--accent); font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .fstrip .count { color: var(--dim); }
  .fstrip:hover .fname { color: var(--hi); }
  .frow { display: flex; align-items: center; min-width: 0; border-left: 2px solid transparent; }
  .frow.live { border-left-color: var(--accent); background: rgba(var(--accent-rgb), 0.08); }
  .fitem {
    all: unset;
    flex: 1;
    min-width: 0;
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 3px 6px 3px 10px;
    cursor: pointer;
  }
  .fitem:hover, .fitem:focus-visible { background: rgba(var(--accent-rgb), 0.12); }
  .ftitle { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--txt); }
  .frow.live .ftitle { color: var(--hi); font-weight: 600; }
  .hex { flex: none; color: var(--dim); line-height: 1; }
  .hex.busy { color: var(--accent); text-shadow: 0 0 6px rgba(var(--accent-rgb), 0.7); }
  .hex.idle { color: var(--cyan); }
  .hex.waiting { color: var(--warn); }
  .more {
    all: unset;
    justify-self: start;
    padding: 2px 6px 2px 28px;
    color: var(--dim);
    font-size: 0.9em;
    cursor: pointer;
  }
  .more:hover { color: var(--hi); }
  .fx {
    all: unset;
    flex: none;
    width: 20px;
    text-align: center;
    font-size: 10px;
    color: var(--txt2);
    cursor: pointer;
    opacity: 0;
  }
  .frow:hover .fx, .fx:focus-visible { opacity: 1; }
  .fx:hover { color: var(--red); }
</style>
