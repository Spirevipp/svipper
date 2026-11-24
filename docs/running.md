# Run Svipper

Svipper runs locally with Node.js 26, pnpm and Git. The supervisor listens on `http://127.0.0.1:7410` by default.

## Build and start

```sh
pnpm install --frozen-lockfile --ignore-scripts
pnpm build
pnpm start
```

Open **Settings → Providers**, choose a provider and connect with an API key or an available browser sign-in. Continue OAuth at the provider, then return to Svipper for status. When OpenCode asks for a code or offers a pasted redirect URL, submit it in Svipper. Select an available chat model and click **Use this model**. OpenCode owns the credentials. Svipper saves the model for new turns.

The screen supports OpenCode API-key and OAuth methods that can start without additional provider-specific forms. Environment credentials and `SVIPPER_MODEL=provider/model` also work. A saved model selection takes precedence over the launch setting.

`SVIPPER_PORT` overrides the port. `SVIPPER_STATE_DIR` defaults to `~/.local/state/svipper`. The checkout that starts Svipper defaults to the repository used for its own updates. `SVIPPER_REPOSITORY` overrides it. Keep state and the launch checkout separate from agent worktrees.

## Web interface

The web interface defaults to a charcoal dark theme with blue accents, muted text and visible keyboard focus. The theme covers navigation, chat, forms, provider setup and change review.

Click the Svipper logo, name or **Home** icon to open the Dashboard. The Home icon highlights when the Dashboard is selected. **New Work Item** appears before **Work Items** in the top bar. Your chat messages appear on the right and agent replies on the left.

The Dashboard shows **Needs Input**, **Running Agents** and **Recent Agents**. A turn with a pending OpenCode form or permission request appears under Needs Input with the request summary. Click an entry to open its Work Item. Answer or dismiss a form in the chat. For permissions, check the requested action and resources, then choose **Allow once** or **Deny**. Recent Agents shows the ten latest finished turns. Implementation turns use a blue Work task label, and planning turns use a lavender Discussion label. Older turns without a recorded mode use a neutral Agent label.

Svipper defaults to one executing turn. Set the number of simultaneous turns under **Settings → Execution** to run independent worktrees side by side. Changing the limit preserves current turns. When OpenCode finishes streaming and all outstanding tools are confirmed to be waiting for input, the Work Item shows **Waiting for input** and frees its slot. When all slots are occupied, Svipper queues a waiting turn's reply and delivers it when a slot opens. **Stop** cancels a waiting turn and clears its queued reply. Input requests and queued replies live in the agent host. Finish or stop waiting turns before restarting it.

While all slots are busy, open another Work Item and choose **Queue implementation**. The Dashboard lists queued Work Items in submission order. Choose **Remove from queue** in the Work Item to cancel it before dispatch. Svipper retains queued turns across restart and delivers ready input replies before dispatching queued turns.

Expand **Prerequisites** in a Work Item to add other Work Items it depends on. You can queue implementation while a prerequisite is pending. Svipper skips blocked work and starts it automatically when every prerequisite is complete and a slot is free. Use **Mark Work Item complete** after reviewing its outcome. Reopen it to do more work.

Expand **Tasks and candidates** in a managed Work Item to create a task with a separate worktree at the source baseline. Use **Branch from here** after the source turn ends to create a candidate from that baseline or from the current revision and selected files. Review the source diff before creating it. The new chat starts with your candidate instructions, the original request and recent source discussion.

Open **Graph** to see all Work Items and their branches on one scrollable canvas. Follow the dashed arrows from prerequisites to dependent work. Use **Jump to active node** to locate an open Work Item, task or candidate. Hover over or click a node for its summary, then choose **Open Work Item** to open its chat and controls.

Drag the canvas background or scroll to pan. Use the zoom controls, pinch on a trackpad, or hold **Ctrl** or **Command** while scrolling to zoom at the pointer. **Fit** frames the full graph. Click the percentage to reset to 100%.

Select a node in a graph with two candidates to access **Compare candidates** below the canvas. Compare both diffs against the Work Item baseline. For Svipper candidates, run **Check and build** and **Start preview** on each side to open the checked versions together. Record the selected candidate and your reason. Both candidates stay in the Graph.

Open the selected Svipper candidate and use **Check integrated candidate** in its review. Svipper merges the candidate with the current target in a separate checkout and runs the full checks there. **Accept and apply** advances the checked target and activates the release. A checked-out branch must be clean for its fast-forward. Svipper requires a new check if the target changed after the integration build.

**New Work Item** lets you choose discussion, planning and task splitting. **Discuss / plan** uses the selected stages. When the agent proposes tasks, review the draft and its prerequisites, then choose **Adopt task plan**. This creates draft tasks and their worktrees. You can request revisions in the planning chat or start straightforward work directly.

Open a provider, model or base-branch dropdown and type to filter the list. Use the arrow keys and Enter to select a match, or Escape to close the list. Connected providers have a mint **Connected** badge in the list and in the selected value. Type `connected` in the provider filter to find them.

The Work Item sidebar appears only in **Work Items**. Use **Filter by title** above the list to find a title by substring while keeping the current chat open. The local `GET /api/work-items` endpoint accepts the same case-insensitive filter through its optional `q` parameter.

## Develop Svipper in the browser

1. Open **New Work Item**. Use the prefilled Svipper repository or load the local branches of another Git repository. Pick a branch and enter a title and prompt. Svipper creates a dedicated worktree.
2. Use **Discuss / plan** to talk through the change with OpenCode's planning agent. Use **Start implementation** to switch to the implementation agent. **Stop** interrupts an active turn and keeps its partial work.
3. Open **Review changes** to inspect edits and new files. For a managed Svipper Work Item, click **Check and build**. Svipper builds the reviewed revision in a separate checkout, using the existing reviewed lockfile and packages in the local pnpm store. The review panel shows progress, the result and build output.
4. Click **Accept and apply** after the checks pass. Svipper checks that the worktree still matches the reviewed changes and activates the checked release. New Work Items default to **Accepted Svipper revision** after the first update. This is a local Git ref, `refs/svipper/accepted`. Your checked-out branch stays where it was.

An accepted release remains active after a normal restart. A checked change to the agent host or supervisor offers **Schedule restart** and an optional deadline. Svipper holds new turns while existing turns finish and resumes the queue after the replacement is ready. The **Restart pending** banner shows the reason and offers **Restart now** to interrupt remaining work. Checked builds use the reviewed dependency installation.

## Apply a checked build from the command line

The local command remains available for checked artifacts built outside the browser flow:

```sh
pnpm apply /absolute/path/to/worktree/dist
```

Run `pnpm apply` from a built Svipper checkout. Build the candidate in a checkout with its own `node_modules` directory. The installed instance accepts compatible artifacts built with the same lockfile, agent host and supervisor.
