// Klasör seçici için VS Code tarzı bulanık eşleşme: sorgu harfleri sırayla geçmeli; ardışık harfler, kelime/yol
// başları ve klasör adındaki eşleşmeler daha çok puan alır.

export interface Match {
  score: number
  /** Eşleşen karakterlerin `text` içindeki konumları. */
  hits: number[]
}

const isSep = (c: string) => c === '/' || c === '\\' || c === '-' || c === '_' || c === '.' || c === ' '

/**
 * `query` `text` içinde alt dizi olarak varsa puan + konumlar, yoksa null. Boş sorgu her şeyle eşleşir (puan 0).
 * `nameFrom`: klasör adının başladığı konum; oradaki eşleşmeler öne çıkar.
 */
export function fuzzy(query: string, text: string, nameFrom = 0): Match | null {
  const q = query.toLowerCase().replace(/\s+/g, '')
  if (!q) return { score: 0, hits: [] }
  const t = text.toLowerCase()
  // Klasör adında tam alt dizi varsa onu tercih et (sondan başa açgözlü arama yerine addan başla).
  return best(q, t, nameFrom) ?? best(q, t, 0)
}

function best(q: string, t: string, from: number): Match | null {
  const hits: number[] = []
  let i = from
  for (const ch of q) {
    const j = t.indexOf(ch, i)
    if (j < 0) return null
    hits.push(j)
    i = j + 1
  }
  let score = 0
  for (let k = 0; k < hits.length; k++) {
    const h = hits[k]
    score += 1
    if (k > 0 && hits[k - 1] === h - 1) score += 5
    if (h === 0 || isSep(t[h - 1])) score += 3
    if (h >= from && from > 0) score += 2
  }
  // Kısa yol ve erken başlayan eşleşme önde.
  score -= (hits[hits.length - 1] - hits[0]) * 0.05 + t.length * 0.01
  return { score, hits }
}
