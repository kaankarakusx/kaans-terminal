import { describe, expect, it } from 'vitest'
import { fuzzy } from './fuzzy'

describe('fuzzy', () => {
  it('boş sorgu her şeyle eşleşir', () => {
    expect(fuzzy('', '~/code/app')).toEqual({ score: 0, hits: [] })
  })
  it('alt dizi değilse null', () => {
    expect(fuzzy('xyz', '~/code/app')).toBeNull()
  })
  it('büyük-küçük harf ayırmaz, konumları verir', () => {
    expect(fuzzy('APP', '~/code/app', 7)?.hits).toEqual([7, 8, 9])
  })
  it('klasör adındaki ardışık eşleşme yoldakinden önde', () => {
    const name = fuzzy('kaans', '~/Desktop/kaans-terminal', 10)!
    const spread = fuzzy('kaans', '~/k/a/a/n/s/other', 12)!
    expect(name.score).toBeGreaterThan(spread.score)
  })
  it('ad dışında da eşleşir (yol)', () => {
    expect(fuzzy('desk', '~/Desktop/kaans-terminal', 10)?.hits).toEqual([2, 3, 4, 5])
  })
})
