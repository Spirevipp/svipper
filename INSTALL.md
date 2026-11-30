# Set up Svipper for a project

This guide is for a coding agent working with a user. Read the project's local instructions and inspect its folders and Git layout. Ask the user to choose how Svipper should fit into the project before editing files or adding Git entries.

## Ask the user to choose

1. **Project folders.** Ask which folders Svipper should work in and what names to show for them. A single Svipper copy can target one folder or several, including folders from separate checkouts.
2. **Placement.** Ask where to put Svipper. It can live in a subfolder of the project, next to the project as a sibling, in a shared workspace above several folders, or at any separate path. Reuse an existing Svipper copy if the user wants it.
3. **Source and Git ownership.** Present the relevant choices from the table. Ask which source checkout, fork, or revision to use when that changes the setup.

| Approach | How it fits |
| --- | --- |
| **Source copy or archive** | Place an ordinary copy of the Svipper source inside the project or elsewhere. To track an embedded copy as ordinary project files, copy the source without nested Git metadata or local runtime state. |
| **Git submodule** | Add Svipper in a project subfolder and pin the chosen source or fork as a submodule. Initialize its nested submodules when setting up the checkout. |
| **Git subtree** | Import Svipper's source history into a project subfolder. Changes to the imported files are tracked by the parent project. |
| **Independent checkout** | Clone Svipper or the user's fork next to the project, elsewhere in the workspace, or inside a folder ignored by the parent project. Manage its Git history separately. |
| **Existing installation** | Keep Svipper where it already lives and add or update the named project folders in its config. |

For a source copy or subtree, check any imported vendor Git links. A source ZIP omits nested submodule contents. The app installs its runtime dependencies from the Bun lockfile. If the team wants the vendor reference checkouts in its parent project, include them as ordinary source or register their full submodule paths in the parent Git configuration.

## Set up the chosen layout

Place the requested source in the approved folder. Preserve existing files and project conventions. [Svipper repository](https://github.com/Spirevipp/svipper) · [Source ZIP](https://github.com/Spirevipp/svipper/archive/refs/heads/main.zip)

Add named paths to `svipper.json` beside the Svipper source. For a copy directly inside the project folder, use `..`.

```json
{
  "projects": {
    "Product": ".."
  }
}
```

With a sibling or an out-of-tree checkout, point the entries at the chosen folders using relative or absolute paths. Use `.` to work on the Svipper copy itself. Resolve relative paths from the config directory. Use `svipper-override.json` for machine-specific paths and keep it, `.svipper/`, and any custom state directory out of Git. If this installation uses `SVIPPER_CONFIG_PATH` or `SVIPPER_PROJECTS`, check the effective paths with the user. [Configuration details](README.md#local-state-and-configuration)

Run these commands from the Svipper source directory with Bun installed. Follow the project's dependency installation instructions and keep dependency lifecycle scripts disabled. [Bun](https://bun.com)

```sh
bun install --frozen-lockfile --ignore-scripts
bun run dev
```

Open Svipper and verify the chosen folders in **Settings → Projects**. Guide the user through **Settings → Start setup** to connect their own OpenCode providers and choose model defaults. The guide can finish at **New** or open an editable **Improve** draft if they want the running Svipper copy to help with additional integration work. [Open local Svipper](http://127.0.0.1:5173/)

Tell the user where Svipper was placed, which project folders are configured, and how to launch it again.
