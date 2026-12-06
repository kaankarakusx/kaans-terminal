// orbit.map HTML etiketleri: her karede aynı değeri yeniden yazmaz. Aynı stilin tekrar atanması bile
// WebKit'te stil geçersizleştirmesi ve yeniden hesap demek; duran kamerada etiketler hiç dokunulmadan kalır.
const last = new WeakMap<HTMLElement, { opacity: string; transform: string }>()

/** `x`/`y`: kap içinde piksel; `show` false ise yalnızca gizlenir (konum korunur). */
export function placeLabel(el: HTMLElement, show: boolean, x: number, y: number, opacity = '1') {
  let prev = last.get(el)
  if (!prev) {
    prev = { opacity: '', transform: '' }
    last.set(el, prev)
  }
  const o = show ? opacity : '0'
  if (o !== prev.opacity) {
    el.style.opacity = o
    prev.opacity = o
  }
  if (!show) return
  // Yarım piksele yuvarlanır: alt piksel titremesi her karede yeni değer üretmesin
  const t = `translate(${Math.round(x * 2) / 2}px, ${Math.round(y * 2) / 2}px) translateX(-50%)`
  if (t !== prev.transform) {
    el.style.transform = t
    prev.transform = t
  }
}
