<!-- Açılır/kapanır ok: ince çizgi (açıkken aşağı, kapalıyken sağa döner). Renk `currentColor`. -->
<script lang="ts">
  let { open = true, size = 12 }: { open?: boolean; size?: number } = $props()
</script>

<svg
  class="chev"
  class:open
  width={size}
  height={size}
  viewBox="0 0 12 12"
  aria-hidden="true"
  fill="none"
  stroke="currentColor"
  stroke-width="1.6"
  stroke-linecap="round"
  stroke-linejoin="round"><path d="M2.5 4.25 6 7.75l3.5-3.5" /></svg
>

<style>
  .chev { flex: none; display: block; transform: rotate(-90deg); transition: transform 0.15s ease; }
  .chev.open { transform: none; }
  @media (prefers-reduced-motion: reduce) {
    .chev { transition: none; }
  }
</style>
