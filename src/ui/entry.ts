import { mount, unmount } from "svelte";
import App from "./App.svelte";
import type { Output, Run } from "../shared/protocol.ts";

export interface TabState {
  selected: string | null;
  draft: string;
  outputs: Output[];
  run: Run | null;
  view: "work" | "new" | "dashboard";
  newItem: { title: string; worktree: string; prompt: string };
}

export function mountApp(target: HTMLElement, tab: TabState) {
  const app = mount(App, { target, props: { tab } });
  return () => unmount(app);
}
