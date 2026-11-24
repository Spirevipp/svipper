<script lang="ts">
  import type { FormField, FormValue } from "../shared/agent-input.ts";

  let { field, value, onchange }: {
    field: FormField;
    value: FormValue | undefined;
    onchange: (value: FormValue | undefined) => void;
  } = $props();
  const fieldId = $props.id();
  let custom = $state("");
  const label = $derived(field.title ?? field.key);
  const selected = $derived(Array.isArray(value) ? value : []);
  const externalUrl = $derived.by(() => {
    if (field.type !== "external") return;
    try {
      const url = new URL(field.url);
      if (url.protocol === "https:" || url.protocol === "http:") return url.href;
    } catch { /* OpenCode supplied a URL the browser cannot open. */ }
  });
  const numberValue = $derived(typeof value === "number" ? value : undefined);

  function toggle(option: string, checked: boolean) {
    onchange(checked ? [...selected, option] : selected.filter((entry) => entry !== option));
  }

  function addCustom() {
    const option = custom.trim();
    if (!option || selected.includes(option)) return;
    toggle(option, true);
    custom = "";
  }
</script>

<div class="field">
  {#if field.type === "multiselect"}
    <fieldset>
      <legend>{label}</legend>
      {#if field.description}<p>{field.description}</p>{/if}
      {#each field.options as option (option.value)}
        <label class="choice">
          <input type="checkbox" checked={selected.includes(option.value)} onchange={(event) => toggle(option.value, event.currentTarget.checked)} />
          <span>{option.label}{#if option.description}<small>{option.description}</small>{/if}</span>
        </label>
      {/each}
      {#each selected.filter((entry) => field.type === "multiselect" && !field.options.some((option) => option.value === entry)) as option (option)}
        <label class="choice"><input type="checkbox" checked onchange={() => toggle(option, false)} />{option}</label>
      {/each}
      {#if field.custom}
        <label for={fieldId}>Add a custom choice</label>
        <div class="custom">
          <input type="text" id={fieldId} bind:value={custom} onkeydown={(event) => {
            if (event.key === "Enter") { event.preventDefault(); addCustom(); }
          }} />
          <button type="button" onclick={addCustom} disabled={!custom.trim()}>Add</button>
        </div>
      {/if}
    </fieldset>
  {:else if field.type === "external"}
    {#if field.description}<p>{field.description}</p>{/if}
    {#if externalUrl}
      <p><a href={externalUrl} target="_blank" rel="noopener noreferrer">{label}</a> <small>{externalUrl}</small></p>
    {:else}
      <p>{label} <small>{field.url}</small></p>
    {/if}
    <label class="choice">
      <input type="checkbox" required checked={value === true} onchange={(event) => onchange(event.currentTarget.checked || undefined)} />
      I completed this step
    </label>
  {:else}
    {@const description = field.description ? fieldId + "-description" : undefined}
    <label for={fieldId}>{label}</label>
    {#if field.description}<p id={description}>{field.description}</p>{/if}
    {#if field.type === "boolean"}
      <select id={fieldId} aria-describedby={description} required={field.required} value={value === undefined ? "" : String(value)}
        onchange={(event) => {
          const entry = event.currentTarget.value;
          onchange(entry === "" ? undefined : entry === "true");
        }}>
        <option value="">Choose an answer</option>
        <option value="true">Yes</option>
        <option value="false">No</option>
      </select>
    {:else if field.type === "number" || field.type === "integer"}
      <input type="number" id={fieldId} aria-describedby={description} required={field.required}
        min={field.minimum} max={field.maximum} step={field.type === "integer" ? 1 : "any"} value={numberValue}
        oninput={(event) => {
          const number = event.currentTarget.valueAsNumber;
          onchange(Number.isFinite(number) ? number : undefined);
        }} />
    {:else if field.type === "string" && field.options && !field.custom}
      {@const options = field.options}
      {@const index = options.findIndex((option) => option.value === value)}
      <select id={fieldId} aria-describedby={description} required={field.required} value={index < 0 ? "" : String(index)}
        onchange={(event) => onchange(event.currentTarget.value === "" ? undefined : options[Number(event.currentTarget.value)]?.value)}>
        <option value="">Choose an answer</option>
        {#each options as option, position (option.value)}
          <option value={String(position)}>{option.label}{option.description ? " — " + option.description : ""}</option>
        {/each}
      </select>
    {:else if field.type === "string"}
      <input type={field.format === "email" || field.format === "date" ? field.format : "text"}
        id={fieldId} aria-describedby={description} required={field.required} value={typeof value === "string" ? value : ""}
        minlength={field.minLength} maxlength={field.maxLength}
        placeholder={field.placeholder ?? (field.format === "date-time" ? "YYYY-MM-DDTHH:MM:SSZ" : undefined)}
        list={field.options ? fieldId + "-options" : undefined}
        oninput={(event) => onchange(event.currentTarget.value || undefined)} />
      {#if field.options}
        <datalist id={fieldId + "-options"}>
          {#each field.options as option (option.value)}
            <option value={option.value}>{option.label}{option.description ? " — " + option.description : ""}</option>
          {/each}
        </datalist>
      {/if}
    {/if}
  {/if}
</div>

<style>
  .field { margin-bottom: 12px; }
  .field p, small { color: var(--muted); font-size: 13px; }
  .field p { margin: 4px 0 6px; }
  legend { margin-bottom: 5px; font-weight: 600; }
  fieldset { padding: 0; margin: 0; border: 0; min-width: 0; }
  .choice { display: flex; align-items: baseline; margin: 5px 0; gap: 8px; }
  .choice input { width: auto; }
  small { display: block; }
  .custom { display: flex; gap: 8px; }
</style>
