<!--
  Ortamlar çekmecesi (dev / prod…): değişkenler, gizli olanlar Anahtar Zinciri'nde. Düzenleme bir kopya üzerinde;
  "save" ile Rust'a gider (gizli değerler dosyaya yazılmaz). Gizli değer yalnızca göz düğmesiyle istenince gelir.
-->
<script lang="ts">
  import Icon from '../Icon.svelte'
  import { confirm } from '../dialog.svelte'
  import { api } from './client.svelte'
  import { uid, type EnvVar, type Environment } from './types'

  let { onclose }: { onclose: () => void } = $props()

  let work = $state<Environment[]>(structuredClone($state.snapshot(api.envs)) as Environment[])
  let sel = $state<string | null>(api.envId ?? api.envs[0]?.id ?? null)
  let shown = $state<Record<string, boolean>>({})
  let saving = $state(false)
  let err = $state<string | null>(null)
  let dirty = $state(false)

  const cur = $derived(work.find((e) => e.id === sel) ?? null)

  function addEnv() {
    const e: Environment = { id: uid('env'), name: work.length ? 'new environment' : 'dev', vars: [] }
    work.push(e)
    sel = e.id
    dirty = true
  }

  function dupEnv(e: Environment) {
    const c: Environment = {
      id: uid('env'),
      name: `${e.name} copy`,
      // Gizli değerler kopyalanmaz (yalnızca adları)
      vars: e.vars.map((v) => ({ ...v, id: uid('var'), value: v.secret ? (v.value ?? null) : v.value, hasValue: false })),
    }
    work.push(c)
    sel = c.id
    dirty = true
  }

  function delEnv(e: Environment) {
    confirm.ask({
      title: `delete ${e.name}?`,
      body: 'Its variables, and the secret values saved in your keychain, are removed when you save.',
      action: 'delete',
      danger: true,
      run: () => {
        work = work.filter((x) => x.id !== e.id)
        sel = work[0]?.id ?? null
        dirty = true
      },
    })
  }

  function addVar() {
    cur?.vars.push({ id: uid('var'), key: '', value: '', secret: false, enabled: true })
    dirty = true
  }

  async function reveal(v: EnvVar) {
    if (!cur) return
    if (shown[v.id]) {
      shown[v.id] = false
      return
    }
    if (v.value === null) {
      const s = await api.revealSecret(cur.id, v.id)
      // Değer yazılmadıysa (null) değişmemiş sayılır; gösterilen değer yalnızca alanda durur
      v.value = s ?? ''
    }
    shown[v.id] = true
  }

  async function toggleSecret(v: EnvVar) {
    if (!cur) return
    if (v.secret && v.value === null && v.hasValue) v.value = (await api.revealSecret(cur.id, v.id)) ?? ''
    v.secret = !v.secret
    if (v.secret) shown[v.id] = false
    dirty = true
  }

  async function save() {
    saving = true
    err = await api.saveEnvs($state.snapshot(work) as Environment[])
    saving = false
    if (!err) {
      work = structuredClone($state.snapshot(api.envs)) as Environment[]
      shown = {}
      dirty = false
      if (sel && !work.some((e) => e.id === sel)) sel = work[0]?.id ?? null
    }
  }

  function close() {
    if (!dirty) return onclose()
    confirm.ask({ title: 'discard changes?', body: 'Your environment changes are not saved yet.', action: 'discard', danger: true, run: onclose })
  }
</script>

<aside class="env" aria-label="environments">
  <div class="ehead">
    <h2>environments</h2>
    <button class="x" aria-label="close environments" onclick={close}><Icon name="x" /></button>
  </div>

  <div class="chips" role="tablist" aria-label="environment">
    {#each work as e (e.id)}
      <button role="tab" aria-selected={sel === e.id} class:on={sel === e.id} onclick={() => (sel = e.id)}>
        {e.name || 'unnamed'}{#if api.envId === e.id}<i title="active">●</i>{/if}
      </button>
    {/each}
    <button class="add" onclick={addEnv}>+ new</button>
  </div>

  {#if cur}
    <div class="row">
      <label class="f grow">
        <span>name</span>
        <input bind:value={cur.name} oninput={() => (dirty = true)} spellcheck="false" autocomplete="off" />
      </label>
      <button class="link" onclick={() => cur && dupEnv(cur)}>duplicate</button>
      <button class="link danger" onclick={() => cur && delEnv(cur)}>delete</button>
    </div>

    <div class="vars" role="table" aria-label="variables">
      <div class="vrow head" role="row"><span></span><span>variable</span><span>value</span><span></span></div>
      {#each cur.vars as v, i (v.id)}
        <div class="vrow" class:off={!v.enabled} role="row">
          <input type="checkbox" bind:checked={v.enabled} onchange={() => (dirty = true)} aria-label="enabled" />
          <input class="k" bind:value={v.key} oninput={() => (dirty = true)} placeholder="name" spellcheck="false" autocapitalize="off" autocomplete="off" />
          {#if v.secret && !shown[v.id]}
            <input
              class="v"
              type="password"
              value={v.value ?? ''}
              oninput={(e) => { v.value = e.currentTarget.value; dirty = true }}
              placeholder={v.value === null && v.hasValue ? '•••••• saved in keychain' : 'secret value'}
              autocomplete="off"
            />
          {:else}
            <input class="v" bind:value={v.value} oninput={() => (dirty = true)} placeholder="value" spellcheck="false" autocapitalize="off" autocomplete="off" />
          {/if}
          <span class="acts">
            {#if v.secret}
              <button title={shown[v.id] ? 'hide' : 'show value'} aria-label={shown[v.id] ? 'hide value' : 'show value'} onclick={() => reveal(v)}>
                <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M1.5 8s2.4-4.5 6.5-4.5S14.5 8 14.5 8 12.1 12.5 8 12.5 1.5 8 1.5 8z" /><circle cx="8" cy="8" r="2" />{#if !shown[v.id]}<path d="M2.5 13.5l11-11" />{/if}</svg>
              </button>
            {/if}
            <button class:lock={v.secret} title={v.secret ? 'secret (keychain): click to make plain' : 'make secret (keychain)'} aria-label="toggle secret" aria-pressed={v.secret} onclick={() => toggleSecret(v)}>
              <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3.5" y="7" width="9" height="6.5" /><path d={v.secret ? 'M5.5 7V5a2.5 2.5 0 0 1 5 0v2' : 'M5.5 7V5a2.5 2.5 0 0 1 4.9-.7'} /></svg>
            </button>
            <button class="del" title="remove" aria-label="remove {v.key || 'variable'}" onclick={() => { cur?.vars.splice(i, 1); dirty = true }}><Icon name="x" size={12} /></button>
          </span>
        </div>
      {/each}
    </div>
    <button class="link addv" onclick={addVar}>+ add variable</button>
    <p class="note">Use variables as <code>{'{{name}}'}</code> in the URL, headers, body and auth. Secret values (lock) are kept in your
      system keychain, never in the app's files, and are shown as ••• in sent requests.</p>
  {:else}
    <p class="note">No environments yet. An environment is a set of variables, for example <code>base</code> for
      localhost in <b>dev</b> and your domain in <b>prod</b>.</p>
    <button class="primary" onclick={addEnv}>+ new environment</button>
  {/if}

  {#if err}<div class="err" role="alert">⚠ {err}</div>{/if}
  <div class="actions">
    <span class="grow"></span>
    <button class="ghost" onclick={close}>cancel</button>
    <button class="primary" disabled={saving || !dirty} onclick={save}>{saving ? 'saving…' : 'save'}</button>
  </div>
</aside>

<style>
  .env { min-height: 0; overflow: auto; border-left: 1px solid var(--line); background: rgba(var(--panel-rgb), 0.97); padding: 12px 14px 16px; display: flex; flex-direction: column; gap: 10px; animation: slide 0.16s ease-out; }
  @keyframes slide { from { transform: translateX(16px); opacity: 0; } }
  .ehead { display: flex; align-items: center; }
  .ehead h2 { margin: 0; flex: 1; color: var(--accent); font-size: 1em; }
  .x { all: unset; color: var(--txt2); cursor: pointer; padding: 0 4px; }
  .x:hover { color: var(--hi); }
  .chips { display: flex; flex-wrap: wrap; gap: 4px; }
  .chips button { all: unset; padding: 1px 8px; border: 1px solid var(--line-soft); color: var(--txt2); cursor: pointer; display: inline-flex; gap: 6px; align-items: center; }
  .chips button i { color: var(--green); font-style: normal; font-size: 0.8em; }
  .chips button:hover { color: var(--hi); border-color: var(--line); }
  .chips button.on { border-color: var(--accent); color: var(--hi); background: rgba(var(--accent-rgb), 0.1); }
  .chips .add { color: var(--accent); border-style: dashed; }
  .row { display: flex; align-items: flex-end; gap: 10px; }
  .grow { flex: 1; }
  .f { display: flex; flex-direction: column; gap: 3px; }
  .f span { color: var(--txt3); font-size: 0.85em; }
  .f input { all: unset; padding: 4px 7px; border: 1px solid var(--line); background: rgba(var(--bg-rgb), 0.6); color: var(--hi); font: inherit; }
  .f input:focus { border-color: var(--accent); }
  .vars { border: 1px solid var(--line-soft); }
  .vrow { display: grid; grid-template-columns: 26px minmax(90px, 2fr) 3fr auto; align-items: center; border-bottom: 1px solid var(--line-soft); }
  .vrow:last-child { border-bottom: 0; }
  .vrow.head { color: var(--dim); font-size: 0.85em; background: rgba(var(--panel-rgb), 0.6); }
  .vrow.head span { padding: 2px 7px; }
  .vrow input:not([type='checkbox']) { all: unset; min-width: 0; padding: 4px 7px; color: var(--hi); font: inherit; border-left: 1px solid var(--line-soft); }
  .vrow input:not([type='checkbox']):focus { background: rgba(var(--accent-rgb), 0.07); box-shadow: inset 0 0 0 1px rgba(var(--accent-rgb), 0.5); }
  .vrow input::placeholder { color: var(--faint); }
  .vrow.off input:not([type='checkbox']) { color: var(--dim); text-decoration: line-through; }
  input[type='checkbox'] { justify-self: center; accent-color: var(--accent); margin: 0; }
  .acts { display: flex; border-left: 1px solid var(--line-soft); }
  .acts button { all: unset; width: 24px; height: 24px; display: grid; place-items: center; color: var(--faint); cursor: pointer; }
  .acts button:hover, .acts button:focus-visible { color: var(--hi); }
  .acts button.lock { color: var(--amber); }
  .acts .del:hover { color: var(--red); }
  .acts svg { width: 13px; height: 13px; fill: none; stroke: currentColor; stroke-width: 1.5; stroke-linecap: round; stroke-linejoin: round; }
  .note { color: var(--dim); font-size: 0.85em; margin: 0; line-height: 1.45; }
  code { color: var(--txt2); }
  .err { color: var(--red); padding: 4px 8px; border: 1px solid rgba(var(--red-rgb), 0.4); background: rgba(var(--red-rgb), 0.08); }
  .actions { display: flex; gap: 6px; margin-top: auto; padding-top: 8px; }
  .primary, .ghost, .link { all: unset; cursor: pointer; white-space: nowrap; }
  .primary, .ghost { padding: 3px 12px; font-weight: 700; }
  .primary { background: var(--accent); color: var(--ink); align-self: flex-start; }
  .primary:hover { filter: brightness(1.15); }
  .primary[disabled] { opacity: 0.45; cursor: default; filter: none; }
  .ghost { border: 1px solid var(--line); color: var(--txt2); }
  .ghost:hover { border-color: var(--accent); color: var(--hi); }
  .link { color: var(--accent); padding-bottom: 5px; }
  .link:hover { text-decoration: underline; }
  .link.danger { color: var(--red); }
  .addv { align-self: flex-start; padding: 0; }
  @media (prefers-reduced-motion: reduce) { .env { animation: none; } }
</style>
