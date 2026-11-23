import { mount, unmount } from "svelte";
import App from "./App.svelte";
import type { Attempt } from "../shared/providers.ts";
import type { Output, Run } from "../shared/protocol.ts";

export interface TabState {
  selected: string | null;
  draft: string;
  outputs: Output[];
  run: Run | null;
  view: "work" | "new" | "dashboard" | "providers";
  provider: string;
  signIn: Attempt | null;
  showReview: boolean;
  newItem: { title: string; repository: string; branch: string; prompt: string };
}

export function mountApp(target: HTMLElement, tab: TabState) {
  const app = mount(App, { target, props: { tab } });
  return () => unmount(app);
}
