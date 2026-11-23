<script lang="ts">
  import { onMount, untrack } from "svelte";
  import {
    Attempt, AttemptState, Connection, ModelPreference, Models, ProviderCatalog, type ModelChoice,
  } from "../shared/providers.ts";
  import { requestJson, runRequest } from "../shared/protocol.ts";
  import type { TabState } from "./entry.ts";
  import { describeError, jsonBody } from "./forms.ts";

  let { tab }: { tab: TabState } = $props();
  let catalog = $state<ProviderCatalog>([]);
  let models = $state<Models>([]);
  let preferred = $state<ModelChoice | null>(null);
  let selected = $state(untrack(() => tab.provider));
  let attempt = $state<Attempt | null>(untrack(() => tab.signIn));
  let key = $state("");
  let code = $state("");
  let selection = $state("");
  let busy = $state(false);
  let checking = $state(false);
  let loading = $state(true);
  let notice = $state("");
  let failure = $state("");
  const provider = $derived(catalog.find((entry) => entry.id === selected));

  async function loadModels(id: string) {
    const result = await runRequest(requestJson(Models, "/api/providers/models?provider=" + encodeURIComponent(id)));
    if (selected !== id) return;
    models = result;
    const index = result.findIndex((model) => model.provider === preferred?.provider && model.model === preferred?.model);
    selection = index === -1 ? "" : String(index);
  }

  async function refresh() {
    const [entries, settings] = await Promise.all([
      runRequest(requestJson(ProviderCatalog, "/api/providers")),
      runRequest(requestJson(ModelPreference, "/api/providers/model")),
    ]);
    catalog = entries;
    preferred = settings.selected;
    if (!selected) selected = tab.provider = entries.find((entry) => entry.id === preferred?.provider)?.id
      ?? entries.find((entry) => entry.id === "openai")?.id
      ?? entries[0]?.id
      ?? "";
    if (selected && entries.some((entry) => entry.id === selected && entry.connected)) await loadModels(selected);
  }

  onMount(() => {
    void refresh().catch((error) => { failure = describeError(error); }).finally(() => { loading = false; });
    const timer = setInterval(() => { if (attempt && !checking) void updateAttempt("status"); }, 1100);
    return () => clearInterval(timer);
  });

  async function handle(action: () => Promise<void>) {
    busy = true;
    failure = "";
    notice = "";
    try {
      await action();
    } catch (error) {
      failure = describeError(error);
    } finally {
      busy = false;
    }
  }

  async function connectKey(event: SubmitEvent) {
    event.preventDefault();
    const secret = key.trim();
    key = "";
    await handle(async () => {
      await runRequest(requestJson(Connection, "/api/providers/key", jsonBody({ provider: selected, key: secret })));
      await refresh();
      notice = "API key saved. Choose a model.";
    });
  }

  async function connectOauth(method: string) {
    await handle(async () => {
      attempt = tab.signIn = await runRequest(requestJson(Attempt, "/api/providers/oauth", jsonBody({ provider: selected, method })));
      notice = "Continue on the provider’s sign-in page.";
    });
  }

  async function updateAttempt(action: "status" | "complete" | "cancel") {
    const pending = attempt;
    if (!pending || (checking && action === "status")) return;
    checking = true;
    try {
      const submitted = action === "complete" ? code.trim() : undefined;
      if (action === "complete") code = "";
      const result = await runRequest(requestJson(AttemptState, "/api/providers/oauth/" + action, jsonBody({
        provider: selected, attempt: pending.id, code: submitted || undefined,
      })));
      if (tab.signIn?.id !== pending.id || result.status === "pending") return;
      attempt = tab.signIn = null;
      if (result.status === "complete") {
        notice = "Provider connected. Choose a model.";
        await refresh();
      } else {
        notice = `Sign-in ${result.status}.`;
      }
    } catch (error) {
      if (tab.signIn?.id === pending.id) failure = describeError(error);
    } finally {
      checking = false;
    }
  }

  function selectProvider(id: string) {
    selected = tab.provider = id;
    models = [];
    key = "";
    selection = "";
    if (catalog.some((entry) => entry.id === id && entry.connected)) {
      void handle(() => loadModels(id));
    }
  }

  async function saveModel() {
    const model = models[Number(selection)];
    if (!model || !selection) return;
    await handle(async () => {
      preferred = (await runRequest(requestJson(ModelPreference, "/api/providers/model", jsonBody({
        provider: model.provider, model: model.model,
      })))).selected;
      notice = "Model saved for new turns.";
    });
  }
</script>

<h1>Providers</h1>
{#if preferred}<p>Model for new turns <strong>{preferred.provider}/{preferred.model}</strong></p>{/if}
{#if failure}<p class="error" role="alert">{failure}</p>{/if}
{#if notice}<p class="notice" role="status">{notice}</p>{/if}
{#if loading}
  <p role="status">Loading providers…</p>
{:else}
  <label>Provider
    <select value={selected} onchange={(event) => selectProvider(event.currentTarget.value)} disabled={!!attempt || busy}>
      <option value="">Select a provider</option>
      {#each catalog as entry (entry.id)}
        <option value={entry.id}>{entry.name}{entry.connected ? " · Connected" : ""}</option>
      {/each}
    </select>
  </label>
  <button onclick={() => handle(refresh)} disabled={busy || !!attempt}>Refresh providers</button>
  {#if provider && !attempt}
    {#if provider.methods.some((method) => method.kind === "key")}
      <form onsubmit={connectKey}>
        <label>API key<input type="password" bind:value={key} autocomplete="off" required /></label>
        <button type="submit" disabled={busy}>Connect API key</button>
      </form>
    {/if}
    {#each provider.methods.filter((method) => method.kind === "oauth") as method (method.id)}
      <button onclick={() => connectOauth(method.id)} disabled={busy}>{method.label}</button>
    {/each}
  {/if}
  {#if attempt}
    <section aria-label="Provider sign-in">
      <p>{attempt.instructions}</p>
      <a href={attempt.url} target="_blank" rel="noopener noreferrer">Open provider sign-in</a>
      {#if attempt.mode === "code" || attempt.paste}
        <form onsubmit={(event) => { event.preventDefault(); void updateAttempt("complete"); }}>
          <label>{attempt.mode === "code" ? "Authorization code" : "Redirect URL (if needed)"}
            <input type="password" bind:value={code} autocomplete="off" required />
          </label>
          <button type="submit" disabled={checking}>Complete sign-in</button>
        </form>
      {/if}
      <button onclick={() => updateAttempt("cancel")}>Cancel sign-in</button>
    </section>
  {/if}
  {#if provider?.connected}
    <section aria-label="Model selection">
      <label>Model
        <select bind:value={selection} disabled={busy}>
          <option value="">Select a model</option>
          {#each models as model, index}
            <option value={String(index)}>{model.name} · {model.model}</option>
          {/each}
        </select>
      </label>
      <button onclick={saveModel} disabled={!selection || busy}>Use this model</button>
    </section>
  {/if}
{/if}

<style>
  h1 { margin: 0 0 14px; font-size: clamp(24px, 3vw, 32px); line-height: 1.2; letter-spacing: -.03em; }
  label { display: grid; font-weight: 600; gap: 6px; max-width: 520px; margin: 12px 0; }
  button, input, select { background: #fff; border: 1px solid #aab4a9; border-radius: 6px; padding: 7px 10px; font: inherit; color: #29362e; }
  button { cursor: pointer; margin: 0 6px 6px 0; }
  button:disabled { opacity: .5; cursor: default; }
  section { margin-top: 18px; padding: 10px 14px; border: 1px solid #d8dacf; border-radius: 6px; }
  a { display: inline-block; color: #385a48; margin-bottom: 10px; }
  .error { background: #fce8e4; border-left: 3px solid #a54a3b; padding: 8px; }
  .notice { color: #355446; }
</style>
