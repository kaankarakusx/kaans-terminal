// Favori sohbetler: terminal penceresindeki ★ ile eklenir, sohbet listesinin üstünde '★ favorites' bölümünde durur.
// Sohbet bittikten sonra da kalır; tıklayınca kendi klasöründe sürdürülür (`claude --resume`, `codex resume`).
// localStorage'da; diğer pencereler `storage` olayıyla anında güncellenir.
import type { SessionView } from './types'

export interface Favorite {
  /** Kart kimliği (Claude oturum kimliği ya da `codex:<rollout>`). */
  id: string
  tool: string
  title: string
  project: string
  cwd: string
  added: number
}

const KEY = 'ui.favorites'

function load(): Favorite[] {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]')
    return Array.isArray(v) ? (v as Favorite[]) : []
  } catch {
    return []
  }
}

/** Yalnızca sürdürülebilen sohbetler favorilenebilir. */
export const canFavorite = (s: Pick<SessionView, 'tool' | 'id'>) =>
  (s.tool === 'claude' && /^[A-Za-z0-9-]+$/.test(s.id)) || (s.tool === 'codex' && s.id.startsWith('codex:'))

class Favorites {
  list = $state<Favorite[]>(load())

  constructor() {
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === KEY) this.list = load()
      })
    }
  }

  has(id: string) {
    return this.list.some((f) => f.id === id)
  }

  toggle(s: SessionView) {
    if (this.has(s.id)) this.list = this.list.filter((f) => f.id !== s.id)
    else this.list = [{ id: s.id, tool: s.tool, title: s.title, project: s.project, cwd: s.cwd, added: Date.now() }, ...this.list]
    this.save()
  }

  remove(id: string) {
    this.list = this.list.filter((f) => f.id !== id)
    this.save()
  }

  /** Canlı sohbetin başlığı değiştiyse kaydı tazeler (sohbet bitince son başlık görünsün). */
  sync(sessions: SessionView[]) {
    let changed = false
    const next = this.list.map((f) => {
      const s = sessions.find((x) => x.id === f.id)
      if (!s || (s.title === f.title && s.cwd === f.cwd)) return f
      changed = true
      return { ...f, title: s.title || f.title, cwd: s.cwd || f.cwd, project: s.project || f.project }
    })
    if (changed) {
      this.list = next
      this.save()
    }
  }

  private save() {
    try {
      localStorage.setItem(KEY, JSON.stringify(this.list))
    } catch {
      /* yalnızca bu oturum */
    }
  }
}

export const favorites = new Favorites()
