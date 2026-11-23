<script lang="ts">
  import { tick } from "svelte";

  type Option = { value: string; label: string; keywords?: string; connected?: boolean };

  let { label, value, placeholder, options, disabled = false, onselect }: {
    label: string;
    value: string;
    placeholder: string;
    options: readonly Option[];
    disabled?: boolean;
    onselect: (value: string) => void;
  } = $props();

  const id = $props.id();
  const popupId = `${id}-popup`;
  const listId = `${id}-list`;
  const optionId = (option: Option) => `${id}-option-${encodeURIComponent(option.value)}`;
  let container: HTMLDivElement;
  let trigger: HTMLButtonElement;
  let search = $state<HTMLInputElement>();
  let open = $state(false);
  let query = $state("");
  let active = $state(-1);
  const selected = $derived(options.find((option) => option.value === value));
  const matches = $derived.by(() => {
    const normalized = query.trim().toLowerCase();
    if (!normalized) return options;
    const terms = normalized.split(/\s+/);
    return options.filter((option) => {
      const text = `${option.label} ${option.keywords ?? ""} ${option.connected ? "connected" : ""}`.toLowerCase();
      return terms.every((term) => text.includes(term));
    });
  });
  const activeOption = $derived(matches[active]);

  $effect(() => {
    if (disabled) open = false;
  });

  async function openList() {
    query = "";
    active = -1;
    open = true;
    await tick();
    if (open) search?.focus();
  }

  function dismiss(event: FocusEvent | PointerEvent) {
    if (!open) return;
    const target = event instanceof FocusEvent ? event.relatedTarget : event.target;
    if (!(target instanceof Node && container.contains(target))) open = false;
  }

  function choose(option: Option) {
    open = false;
    trigger.focus();
    if (option.value !== value) onselect(option.value);
  }

  async function handleKey(event: KeyboardEvent) {
    if (event.isComposing) return;
    switch (event.key) {
      case "Escape":
        event.preventDefault();
        open = false;
        trigger.focus();
        break;
      case "Enter":
        event.preventDefault();
        if (activeOption) choose(activeOption);
        break;
      case "ArrowDown":
      case "ArrowUp": {
        event.preventDefault();
        if (!matches.length) return;
        const next = event.key === "ArrowDown" ? active + 1 : (active < 0 ? matches.length : active) - 1;
        active = (next + matches.length) % matches.length;
        await tick();
        if (activeOption) document.getElementById(optionId(activeOption))?.scrollIntoView({ block: "nearest" });
        break;
      }
    }
  }
</script>

<svelte:window onpointerdown={dismiss} />

<div class="picker" bind:this={container} onfocusout={dismiss}>
  <label id={`${id}-label`} for={id}>{label}</label>
  <button id={id} class="trigger" type="button" {disabled} bind:this={trigger}
    aria-labelledby={`${id}-label ${id}-value`} aria-expanded={open} aria-controls={open ? popupId : undefined}
    tabindex={open ? -1 : 0} onclick={() => { if (open) open = false; else void openList(); }}>
    <span id={`${id}-value`} class="value" class:placeholder={!value}>
      {selected?.label ?? placeholder}
      {#if selected?.connected}<span class="connected">Connected</span>{/if}
    </span>
    <span class="chevron" aria-hidden="true"></span>
  </button>
  {#if open}
    <div class="dropdown" id={popupId}>
      <input type="text" role="combobox" aria-label={`Filter ${label.toLowerCase()} options`}
        aria-autocomplete="list" aria-expanded="true" aria-controls={listId}
        aria-activedescendant={activeOption ? optionId(activeOption) : undefined}
        placeholder={`Filter ${label.toLowerCase()} options…`} autocomplete="off" spellcheck="false"
        bind:this={search} value={query} onkeydown={handleKey}
        oninput={(event) => {
          query = event.currentTarget.value;
          active = 0;
          document.getElementById(listId)?.scrollTo(0, 0);
        }} />
      <ul id={listId} role="listbox" aria-label={`${label} options`}>
        {#each matches as option, index (option.value)}
          <!-- svelte-ignore a11y_click_events_have_key_events (The combobox keeps keyboard focus and handles option selection.) -->
          <li id={optionId(option)} role="option" aria-selected={option.value === value}
            class:active={index === active} onmousedown={(event) => event.preventDefault()} onclick={() => choose(option)}>
            <span>{option.label}</span>
            {#if option.connected}<span class="connected">Connected</span>{/if}
          </li>
        {/each}
      </ul>
      {#if !matches.length}<div class="no-results" role="status">No matching options.</div>{/if}
    </div>
  {/if}
</div>

<style>
  .picker {
    position: relative;
    min-width: 0;
  }

  .picker label {
    margin-bottom: 6px;
  }

  .trigger {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    width: 100%;
    min-height: 37px;
    padding: 6px 10px;
    border-color: var(--field-line);
    background: var(--inset);
    color: var(--text);
    font-size: 14px;
    text-align: start;
  }

  .value {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 8px;
    min-width: 0;
    overflow-wrap: anywhere;
  }

  .placeholder {
    color: var(--subtle);
  }

  .chevron {
    flex: none;
    width: 7px;
    height: 7px;
    margin: -3px 3px 0 0;
    border-right: 1px solid currentColor;
    border-bottom: 1px solid currentColor;
    transform: rotate(45deg);
  }

  button[aria-expanded="true"] .chevron {
    transform: translateY(3px) rotate(225deg);
  }

  .dropdown {
    position: absolute;
    z-index: 2;
    inset: calc(100% + 4px) 0 auto;
    padding: 8px;
    border: 1px solid var(--outline);
    border-radius: var(--radius);
    background: var(--surface);
    box-shadow: 0 10px 22px rgb(0 0 0 / 38%);
  }

  ul {
    max-height: min(17rem, 42dvh);
    margin: 6px 0 0;
    padding: 0;
    overflow: auto;
    list-style: none;
    overscroll-behavior: contain;
  }

  li {
    display: flex;
    align-items: center;
    justify-content: space-between;
    flex-wrap: wrap;
    gap: 6px 10px;
    min-height: 36px;
    padding: 5px 8px;
    border: 1px solid transparent;
    border-radius: 6px;
    font-size: 14px;
    overflow-wrap: anywhere;
    cursor: pointer;
  }

  li[aria-selected="true"] {
    color: var(--focus);
  }

  li:is(.active, :hover) {
    border-color: var(--outline);
    background: var(--blue-surface);
  }

  .connected {
    display: inline-flex;
    align-items: center;
    gap: 5px;
    padding: 1px 7px;
    border: 1px solid #59796f;
    border-radius: 999px;
    background: #21332f;
    color: var(--mint);
    font-size: 11px;
    font-weight: 650;
    white-space: nowrap;
  }

  .connected::before {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: currentColor;
    content: "";
  }

  .no-results {
    padding: 6px 8px;
    color: var(--muted);
    font-size: 13px;
  }
</style>
