# Developing Svipper together

Run Svipper from your own checkout and connect your own provider in **Settings → Connections**. The checked-in `svipper.json` selects this checkout for both **Ideas** and **New**. **Improve** also runs from this checkout. See the [setup guide](../INSTALL.md) for launch commands.

1. Pull the latest changes and click **Refresh** in **Ideas**. Use the assignee and status fields to coordinate who is taking an Idea.
2. Use **Create Task** on an Idea to start a local task with the proposal attached. Choose **Build in worktree** when you want a task to work on its own branch while Improve can edit the main checkout.
3. Commit and share changes to the numbered Markdown files through Git. Record the outcome and link the pull request when closing an Idea. If two branches use the same Idea number, renumber one and update its references before merging.

Each checkout's `.svipper/` holds its local tasks, chats, and provider credentials. The Markdown files in this folder are the shared board.
