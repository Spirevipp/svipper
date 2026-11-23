export const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Svipper</title></head>
<body style="margin:0"><div id="app">Opening Svipper…</div><script type="module" src="/_svipper/browser.js"></script></body>
</html>`;

// The installed entry point survives replacement of the Svelte bundle.
export const browserEntry = `
const target = document.getElementById("app");
const state = { selected: null, draft: "", outputs: [], run: null, view: "work", provider: "", signIn: null, showReview: false, newItem: { title: "", repository: "", branch: "", prompt: "" } };
let active, dispose, checking = false;
async function check() {
  if (checking) return;
  checking = true;
  try {
    const reply = await fetch("/_svipper/release", { cache: "no-store" });
    if (!reply.ok) throw new Error("Svipper is still starting.");
    const { id } = await reply.json();
    if (active === id) return;
    const ui = await import("/_svipper/releases/" + id + "/app.js");
    await dispose?.();
    target.replaceChildren();
    dispose = ui.mountApp(target, state);
    active = id;
  } catch (error) {
    if (!active) target.textContent = error.message;
  } finally {
    checking = false;
  }
}
void check();
setInterval(check, 750);
`;
