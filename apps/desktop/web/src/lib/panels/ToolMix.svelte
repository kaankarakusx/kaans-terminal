<!--
  tool.mix: araç kategorilerinin dağılımı. Üstte tek yığılmış renk şeridi, altında sayılı 3 sütunlu açıklama,
  en altta son 30 dakikanın eğilimi (bütün sohbetlerin dakika başına araç çağrıları).
-->
<script lang="ts">
  import Panel from '../Panel.svelte'
  import { engine } from '../engine.svelte'
  import { layout } from '../layout.svelte'
  import { CATEGORIES } from '../types'

  const ID = 'tool.mix'
  const MINUTES = 30

  const counts = $derived.by(() => {
    const mix = engine.snapshot?.kpis.toolMix ?? {}
    const base = layout.baseline(ID)
    return CATEGORIES.map((c) => ({ cat: c, n: Math.max(0, (mix[c] ?? 0) - (base[c] ?? 0)) }))
  })
  const total = $derived(counts.reduce((a, b) => a + b.n, 0))
  const parts = $derived(counts.filter((c) => c.n > 0).toSorted((a, b) => b.n - a.n))

  // Bütün sohbetlerin dakikalık çağrıları toplanır (son eleman şimdiki dakika).
  const trend = $derived.by(() => {
    const out = Array<number>(MINUTES).fill(0)
    for (const s of engine.snapshot?.sessions ?? []) {
      const a = s.activity.slice(-MINUTES)
      a.forEach((v, i) => (out[MINUTES - a.length + i] += v))
    }
    return out
  })
  const trendSum = $derived(trend.reduce((a, b) => a + b, 0))

  // SVG alan grafiği: 100×24 görünüm kutusu, yumuşak çizgi (orta noktalardan kuadratik eğri).
  const W = 100
  const H = 24
  const path = $derived.by(() => {
    const max = Math.max(1, ...trend)
    const pts = trend.map((v, i) => [(i / (MINUTES - 1)) * W, H - 1 - (v / max) * (H - 3)] as const)
    let d = `M ${pts[0][0]} ${pts[0][1]}`
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1]
      const [x1, y1] = pts[i]
      d += ` Q ${x0} ${y0} ${(x0 + x1) / 2} ${(y0 + y1) / 2}`
    }
    const [lx, ly] = pts[pts.length - 1]
    d += ` T ${lx} ${ly}`
    return { line: d, area: `${d} L ${W} ${H} L 0 ${H} Z` }
  })
</script>

<Panel
  tag="tool.mix"
  id={ID}
  meta="{total} calls today · {MINUTES} min trend"
  onclear={() => ({ ...(engine.snapshot?.kpis.toolMix ?? {}) }) as Record<string, number>}
>
  <div class="wrap">
    <div class="stack" role="img" aria-label="tool mix: {parts.map((p) => `${p.cat} ${p.n}`).join(', ') || 'none'}">
      {#each parts as p (p.cat)}
        <i
          style:flex-grow={p.n}
          style:background="var(--cat-{p.cat})"
          title="{p.cat}: {p.n} ({Math.round((100 * p.n) / Math.max(1, total))}%)"
        ></i>
      {:else}
        <i class="none"></i>
      {/each}
    </div>

    <div class="legend">
      {#each counts as c (c.cat)}
        <span class:zero={c.n === 0}>
          <i style:background="var(--cat-{c.cat})"></i>
          <span class="l">{c.cat}</span>
          <b>{c.n}</b>
        </span>
      {/each}
    </div>

    <svg
      class="trend"
      viewBox="0 0 {W} {H}"
      preserveAspectRatio="none"
      role="img"
      aria-label="tool calls per minute, last {MINUTES} minutes: {trendSum}"
    >
      <title>tool calls per minute, last {MINUTES} minutes: {trendSum}</title>
      <defs>
        <linearGradient id="tm-fill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stop-color="var(--accent)" stop-opacity="0.45" />
          <stop offset="1" stop-color="var(--accent)" stop-opacity="0" />
        </linearGradient>
      </defs>
      <path d={path.area} fill="url(#tm-fill)" />
      <path d={path.line} fill="none" stroke="var(--accent)" stroke-width="1.2" vector-effect="non-scaling-stroke" />
    </svg>
  </div>
</Panel>

<style>
  .wrap {
    display: flex;
    flex-direction: column;
    min-height: 100%;
    padding: 5px 10px 2px;
    gap: 6px;
  }
  .stack {
    flex: none;
    display: flex;
    gap: 2px;
    height: 8px;
  }
  .stack i { flex-basis: 0; min-width: 3px; opacity: 0.92; }
  .stack i.none { flex-grow: 1; background: var(--line-soft); }
  .legend {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 2px 10px;
    font-size: 0.9em;
  }
  .legend > span { display: flex; align-items: center; gap: 5px; min-width: 0; }
  .legend i { width: 7px; height: 7px; flex: none; }
  .legend .l { color: var(--txt3); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .legend b { color: var(--hi); font-weight: 700; }
  .legend .zero .l, .legend .zero b { color: var(--faint); }
  .legend .zero i { opacity: 0.4; }
  .trend {
    flex: 1;
    width: 100%;
    min-height: 10px;
    max-height: 60px;
    margin-top: auto;
  }
</style>
