import { mount, unmount } from "svelte";
import App from "./App.svelte";
import theme from "./theme.css?inline";
import type { Attempt } from "../shared/providers.ts";
import type { Output, Run } from "../shared/protocol.ts";
import type { PlanningStages } from "../shared/task-plan.ts";

export interface TabState {
  selected: string | null;
  draft: string;
  outputs: Output[];
  run: Run | null;
  view: "work" | "new" | "dashboard" | "providers" | "execution" | "graph" | "graph-detail";
  graphSelection?: string | null;
  provider: string;
  signIn: Attempt | null;
  showReview: boolean;
  newItem: { title: string; repository: string; branch: string; prompt: string; guidance?: PlanningStages };
}

export function mountApp(target: HTMLElement, tab: TabState) {
  const app = mount(App, { target, props: { tab } });
  const stylesheet = document.createElement("style");
  stylesheet.textContent = theme;
  document.head.append(stylesheet);
  return async () => {
    try {
      await unmount(app);
    } finally {
      stylesheet.remove();
      // The Vite configuration gives injected component styles a Svipper-specific prefix.
      for (const style of document.head.querySelectorAll('style[id^="svipper-"]')) style.remove();
    }
  };
}
