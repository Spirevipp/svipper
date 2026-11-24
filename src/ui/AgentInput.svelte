<script lang="ts">
  import { SvelteMap } from "svelte/reactivity";
  import type { AgentInput, FormField, FormValue, InputReply } from "../shared/agent-input.ts";
  import AgentFormField from "./AgentFormField.svelte";
  import { describeError } from "./forms.ts";

  let { input, runId, locked, onreply }: {
    input: AgentInput;
    runId: string;
    locked: boolean;
    onreply: (reply: InputReply) => Promise<void>;
  } = $props();
  const values = new SvelteMap<string, FormValue | undefined>();
  let submitting = $state(false);
  let failure = $state("");
  const disabled = $derived(locked || submitting || input.state !== "open");

  const form = $derived.by(() => {
    const active: FormField[] = [];
    const answers = new Map<string, FormValue>();
    if (input.kind === "form") {
      for (const field of input.fields) {
        if (field.type !== "external" && field.when?.some(({ key, op, value }) => {
          const answer = answers.get(key);
          if (answer === undefined) return true;
          const matches = Array.isArray(answer) ? answer.some((entry) => entry === value) : answer === value;
          return op === "eq" ? !matches : matches;
        })) continue;
        active.push(field);
        const defaultValue = field.type === "external" ? undefined : field.default;
        const value = values.has(field.key) ? values.get(field.key) : defaultValue;
        if (value !== undefined) answers.set(field.key, value);
      }
    }
    return { active, answers };
  });

  async function send(reply: InputReply) {
    submitting = true;
    failure = "";
    try {
      await onreply(reply);
    } catch (error) {
      failure = describeError(error);
    } finally {
      submitting = false;
    }
  }

  const permission = (decision: "once" | "reject") =>
    send({ kind: "permission", decision, id: input.id, runId });
  const dismiss = () => send({ kind: "dismiss", id: input.id, runId });
  function answer(event: SubmitEvent) {
    event.preventDefault();
    if (!disabled) void send({ kind: "form", id: input.id, runId, answer: Object.fromEntries(form.answers) });
  }
</script>

<section class="panel input-card" aria-label={input.kind === "form" ? input.title : "Permission request"}>
  {#if input.kind === "form"}
    <h2>{input.title}</h2>
    <form onsubmit={answer}>
      <fieldset {disabled}>
        {#each form.active as field (field.key)}
          {#if field.type === "external" || !field.hidden}
            <AgentFormField {field} value={form.answers.get(field.key)} onchange={(value) => values.set(field.key, value)} />
          {/if}
        {/each}
        <div class="actions">
          <button type="submit" class="primary">Send answer</button>
          <button type="button" onclick={dismiss}>Dismiss</button>
        </div>
      </fieldset>
    </form>
  {:else}
    <h2>Permission requested</h2>
    <p><strong>{input.action}</strong></p>
    {#if input.message}<p>{input.message}</p>{/if}
    {#if input.resources.length}
      <ul>
        {#each input.resources as resource}<li><code>{resource}</code></li>{/each}
      </ul>
    {/if}
    <div class="actions">
      <button class="primary" {disabled} onclick={() => permission("once")}>Allow once</button>
      <button {disabled} onclick={() => permission("reject")}>Deny</button>
    </div>
  {/if}
  {#if input.state !== "open"}
    <p class="feedback" role="status">{input.state === "queued" ? "Reply queued for the next free slot." : "Sending reply…"}</p>
  {/if}
  {#if failure || input.error}<p class="error feedback" role="alert">{failure || input.error}</p>{/if}
</section>

<style>
  .input-card {
    margin-bottom: 14px;
    overflow-wrap: anywhere;
  }

  h2 { margin: 0 0 12px; font-size: 16px; }
  p, ul { margin: 0 0 10px; }
  ul { padding-inline-start: 20px; }
  fieldset { min-width: 0; margin: 0; padding: 0; border: 0; }
  .actions { display: flex; flex-wrap: wrap; gap: 8px; }
  .feedback { margin: 10px 0 0; }
</style>
