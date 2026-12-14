// Panel düzeni (OZELLIKLER.md §2.4): paneller şeritlerinden tutularak taşınır, aradaki çizgilerden
// boyutlandırılır, gizlenir ("panels" menüsünden geri gelir) ve temizlenir. Düzen kaydedilir.
// orbit.map sabittir (ortada); diğer paneller üç alana yerleşir: sol, sağ, alt.

export type PanelId =
  | 'sessions'
  | 'research.feed'
  | 'note'
  | 'files.heat'
  | 'tool.mix'
  | 'session.log'
  | 'workers'
  | 'spend.ledger'
  | 'your.call'

export type Area = 'left' | 'right' | 'bottom'

export const ALL_PANELS: PanelId[] = [
  'sessions', 'research.feed', 'note', 'files.heat', 'tool.mix', 'session.log', 'workers', 'spend.ledger', 'your.call',
]

/** Temizlenebilir paneller (sohbet listesi ve not temizlenmez). */
export const CLEARABLE = new Set<PanelId>(ALL_PANELS.filter((p) => p !== 'sessions' && p !== 'note'))

interface Saved {
  version: 1
  areas: Record<Area, PanelId[]>
  hidden: PanelId[]
  weights: Partial<Record<PanelId, number>>
  /** sol ve sağ: pencere genişliğinin %'si; alt: yüksekliğin %'si */
  sizes: Record<Area, number>
  /** panel → temizlendiği an */
  cleared: Partial<Record<PanelId, number>>
  /** toplam sayan panellerin temizlendiği andaki değerleri (files.heat, tool.mix) */
  baselines: Partial<Record<PanelId, Record<string, number>>>
  /** Düzen göçleri: 2 = alt alan bir kez %20'ye indirildi; 3 = sağ sütun ağırlıkları (büyük not) bir kez. */
  rev?: number
}

const KEY = 'ui.layout'

function defaults(): Saved {
  return {
    version: 1,
    areas: {
      left: ['sessions'],
      right: ['research.feed', 'note', 'files.heat', 'tool.mix'],
      bottom: ['session.log', 'workers', 'spend.ledger', 'your.call'],
    },
    hidden: [],
    weights: {
      'research.feed': 0.9,
      note: 2.2,
      'files.heat': 0.8,
      'tool.mix': 0.95,
      'session.log': 1.6,
      workers: 1,
      'spend.ledger': 0.95,
      'your.call': 1,
    },
    sizes: { left: 22, right: 23, bottom: 20 },
    cleared: {},
    baselines: {},
    rev: 3,
  }
}

/** Kayıtlı düzen eksik ya da bozuksa (yeni panel eklendiyse) varsayılanla tamamlanır. */
function load(): Saved {
  const d = defaults()
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Saved | null
    if (!raw || raw.version !== 1) return d
    const seen = new Set<PanelId>()
    const areas = { left: [], right: [], bottom: [] } as Record<Area, PanelId[]>
    for (const a of ['left', 'right', 'bottom'] as Area[]) {
      for (const id of raw.areas?.[a] ?? []) {
        if (ALL_PANELS.includes(id) && !seen.has(id)) {
          areas[a].push(id)
          seen.add(id)
        }
      }
    }
    // Kayıtta olmayan (yeni) panel varsayılan sırasındaki öncülünün arkasına girer.
    for (const a of ['left', 'right', 'bottom'] as Area[]) {
      d.areas[a].forEach((id, i) => {
        if (seen.has(id)) return
        const prev = d.areas[a].slice(0, i).findLast((p) => areas[a].includes(p))
        areas[a].splice(prev ? areas[a].indexOf(prev) + 1 : 0, 0, id)
        seen.add(id)
      })
    }
    // rev 2: alt alan bir kez yeni varsayılana (%20) iner, harita büyür; sonra elle ayarlanan kalır.
    const sizes = { ...d.sizes, ...raw.sizes }
    if ((raw.rev ?? 0) < 2) sizes.bottom = d.sizes.bottom
    // rev 3: sağ sütun bir kez yeni ağırlıklara geçer (not büyük, files.heat / tool.mix küçük).
    const weights = { ...d.weights, ...raw.weights }
    if ((raw.rev ?? 0) < 3) for (const a of d.areas.right) weights[a] = d.weights[a]
    return { ...d, ...raw, areas, sizes, weights, rev: d.rev, hidden: (raw.hidden ?? []).filter((h) => ALL_PANELS.includes(h)) }
  } catch {
    return d
  }
}

export interface DropTarget {
  area: Area
  index: number
}

class Layout {
  s = $state<Saved>(load())
  /** Taşınan panel ve hedefi (hayalet kopya için). */
  drag = $state<{ id: PanelId; x: number; y: number; target: DropTarget | null } | null>(null)

  visible(area: Area): PanelId[] {
    return this.s.areas[area].filter((id) => !this.s.hidden.includes(id))
  }

  isHidden(id: PanelId) {
    return this.s.hidden.includes(id)
  }

  save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.s))
    } catch {
      /* depolama yoksa düzen yalnızca bu oturumda kalır */
    }
  }

  hide(id: PanelId) {
    if (!this.isHidden(id)) this.s.hidden.push(id)
    this.save()
  }

  show(id: PanelId) {
    this.s.hidden = this.s.hidden.filter((h) => h !== id)
    this.save()
  }

  toggle(id: PanelId) {
    if (this.isHidden(id)) this.show(id)
    else this.hide(id)
  }

  move(id: PanelId, to: DropTarget) {
    let index = to.index
    for (const a of ['left', 'right', 'bottom'] as Area[]) {
      const i = this.s.areas[a].indexOf(id)
      if (i >= 0) {
        this.s.areas[a].splice(i, 1)
        if (a === to.area && i < index) index--
      }
    }
    this.s.areas[to.area].splice(Math.max(0, Math.min(index, this.s.areas[to.area].length)), 0, id)
    this.save()
  }

  /** Alan boyutu; `persist` false iken sürükleme sırasında yalnızca bellekte değişir. */
  setSize(area: Area, pct: number, persist = false) {
    const [min, max] = area === 'bottom' ? [12, 60] : [12, 45]
    this.s.sizes[area] = Math.min(max, Math.max(min, pct))
    if (persist) this.save()
  }

  weight(id: PanelId) {
    return this.s.weights[id] ?? 1
  }

  /** İki komşu panel arasındaki çizgi: toplam ağırlık korunur. */
  setWeights(a: PanelId, wa: number, b: PanelId, wb: number, persist = false) {
    const MIN = 0.15
    if (wa < MIN || wb < MIN) return
    this.s.weights[a] = wa
    this.s.weights[b] = wb
    if (persist) this.save()
  }

  clear(id: PanelId, baseline?: Record<string, number>) {
    this.s.cleared[id] = Date.now()
    if (baseline) this.s.baselines[id] = baseline
    this.save()
  }

  unclear(id: PanelId) {
    delete this.s.cleared[id]
    delete this.s.baselines[id]
    this.save()
  }

  clearedAt(id: PanelId): number {
    return this.s.cleared[id] ?? 0
  }

  baseline(id: PanelId): Record<string, number> {
    return this.s.baselines[id] ?? {}
  }

  reset() {
    this.s = defaults()
    this.save()
  }
}

export const layout = new Layout()
