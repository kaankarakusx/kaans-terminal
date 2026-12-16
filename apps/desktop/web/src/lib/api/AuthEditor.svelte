<!-- Yetki ayarı (istek, klasör, koleksiyon). "inherit" üst kaptan alır; hangisinden geldiği yazılır. -->
<script lang="ts">
  import type { Auth, AuthType } from './types'

  let {
    auth = $bindable(),
    allowInherit = true,
    inherited = null,
  }: { auth: Auth; allowInherit?: boolean; inherited?: { auth: Auth; from: string | null } | null } = $props()

  const TYPES: { id: AuthType; label: string }[] = [
    { id: 'inherit', label: 'inherit from parent' },
    { id: 'none', label: 'no auth' },
    { id: 'bearer', label: 'bearer token' },
    { id: 'basic', label: 'basic auth' },
    { id: 'apikey', label: 'api key' },
  ]
  const types = $derived(allowInherit ? TYPES : TYPES.filter((t) => t.id !== 'inherit'))
  const label = (t: AuthType) => TYPES.find((x) => x.id === t)?.label ?? t
  let showPw = $state(false)
</script>

<div class="auth">
  <label class="f">
    <span>type</span>
    <select bind:value={auth.type}>
      {#each types as t (t.id)}<option value={t.id}>{t.label}</option>{/each}
    </select>
  </label>

  {#if auth.type === 'inherit'}
    <p class="note">
      {#if inherited?.from}
        Uses <b>{label(inherited.auth.type)}</b> from <b>{inherited.from}</b>.
      {:else if inherited}
        Nothing to inherit: no auth is sent.
      {:else}
        Uses the auth of the folder or collection above.
      {/if}
    </p>
  {:else if auth.type === 'bearer'}
    <label class="f">
      <span>token</span>
      <input bind:value={auth.token} placeholder={'{{token}}'} spellcheck="false" autocapitalize="off" autocomplete="off" />
    </label>
    <p class="note">Sent as <code>Authorization: Bearer &lt;token&gt;</code>. Put the token in a secret environment variable to keep it out of the app's files.</p>
  {:else if auth.type === 'basic'}
    <label class="f">
      <span>username</span>
      <input bind:value={auth.username} spellcheck="false" autocapitalize="off" autocomplete="off" />
    </label>
    <label class="f">
      <span>password</span>
      <span class="pw">
        <input type={showPw ? 'text' : 'password'} bind:value={auth.password} autocomplete="off" />
        <button type="button" onclick={() => (showPw = !showPw)}>{showPw ? 'hide' : 'show'}</button>
      </span>
    </label>
    <p class="note">Tip: use <code>{'{{password}}'}</code> with a secret environment variable.</p>
  {:else if auth.type === 'apikey'}
    <div class="two">
      <label class="f">
        <span>key</span>
        <input bind:value={auth.key} placeholder="X-API-Key" spellcheck="false" autocapitalize="off" autocomplete="off" />
      </label>
      <label class="f">
        <span>value</span>
        <input bind:value={auth.value} placeholder={'{{apiKey}}'} spellcheck="false" autocapitalize="off" autocomplete="off" />
      </label>
    </div>
    <label class="f">
      <span>add to</span>
      <select bind:value={auth.place}>
        <option value="header">header</option>
        <option value="query">query params</option>
      </select>
    </label>
  {:else}
    <p class="note">No Authorization header is added.</p>
  {/if}
</div>

<style>
  .auth { display: flex; flex-direction: column; gap: 10px; max-width: 560px; }
  .f { display: flex; flex-direction: column; gap: 3px; }
  .f > span:first-child { color: var(--txt3); font-size: 0.85em; }
  input, select { all: unset; padding: 4px 7px; border: 1px solid var(--line); background: rgba(var(--bg-rgb), 0.6); color: var(--hi); font: inherit; }
  select { cursor: pointer; appearance: auto; }
  input:focus, select:focus { border-color: var(--accent); }
  input::placeholder { color: var(--faint); }
  .pw { display: flex; }
  .pw input { flex: 1; }
  .pw button { all: unset; padding: 0 10px; border: 1px solid var(--line); border-left: 0; color: var(--txt2); cursor: pointer; }
  .pw button:hover { color: var(--hi); }
  .two { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
  .note { margin: 0; color: var(--dim); line-height: 1.45; }
  .note b { color: var(--txt); font-weight: 400; }
  code { color: var(--txt2); }
</style>
