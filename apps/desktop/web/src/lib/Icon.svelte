<!--
  Ortak SVG ikon seti (kendi çizimimiz, 16×16 ızgara, çizgi = currentColor). Yazı tipindeki küçük karakterlerin
  (× ✎ ⧉ ↻…) yerine: her boyutta net, rengi düğmeden gelir. Süs öğesidir (aria-hidden); anlam düğmenin
  aria-label'ında.
-->
<script lang="ts" module>
  const PATHS = {
    x: 'M4 4l8 8M12 4l-8 8',
    plus: 'M8 3v10M3 8h10',
    minus: 'M3 8h10',
    check: 'M3 8.5l3.2 3L13 4.5',
    edit: 'M10.5 2.5l3 3L6 13H3v-3z M9 4l3 3',
    copy: 'M5.5 5.5h7v7h-7z M3.5 10.5v-7h7',
    refresh: 'M13 8a5 5 0 1 1-1.5-3.55 M13 2.5v3h-3',
    reset: 'M3 8a5 5 0 1 0 1.5-3.55 M3 2.5v3h3',
    open: 'M9 3h4v4 M13 3L8 8 M7 3H3v10h10V9',
    search: 'M7 11.5a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z M10.3 10.3L14 14',
    maximize: 'M3 6V3h3 M10 3h3v3 M13 10v3h-3 M6 13H3v-3',
    power: 'M8 2v6 M4.6 4.4a5 5 0 1 0 6.8 0',
    settings:
      'M8 10.2a2.2 2.2 0 1 0 0-4.4 2.2 2.2 0 0 0 0 4.4z M8 1.8v1.7 M8 12.5v1.7 M1.8 8h1.7 M12.5 8h1.7 M3.6 3.6l1.2 1.2 M11.2 11.2l1.2 1.2 M3.6 12.4l1.2-1.2 M11.2 4.8l1.2-1.2',
    up: 'M8 13V3 M4 7l4-4 4 4',
    down: 'M8 3v10 M4 9l4 4 4-4',
    session: 'M2.5 3.5h11v9h-11z M2.5 6h11',
    enter: 'M13 3.5V8a2 2 0 0 1-2 2H3.5 M6 7.5L3.5 10 6 12.5',
    pin: 'M6 2.5h4 M7 2.5v4L4.5 9.5h7L9 6.5v-4 M8 9.5V14',
    star: 'M8 2l1.8 3.8 4.1.5-3 2.8.8 4.1L8 11.2l-3.7 2 .8-4.1-3-2.8 4.1-.5z',
  } as const
  export type IconName = keyof typeof PATHS
</script>

<script lang="ts">
  let {
    name,
    size = 14,
    stroke = 1.7,
    filled = false,
  }: { name: IconName; size?: number; stroke?: number; filled?: boolean } = $props()
</script>

<svg
  class="icon"
  width={size}
  height={size}
  viewBox="0 0 16 16"
  fill={filled ? 'currentColor' : 'none'}
  stroke="currentColor"
  stroke-width={stroke}
  stroke-linecap="round"
  stroke-linejoin="round"
  aria-hidden="true"
>
  <path d={PATHS[name]} />
</svg>

<style>
  .icon {
    display: block;
    flex: none;
    pointer-events: none;
  }
</style>
