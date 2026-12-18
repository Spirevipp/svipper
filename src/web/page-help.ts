import type { HelpTopic } from "./help"
import type { Model } from "./model"
import type { SetupStep } from "./routes"

const settings = {
  all: ["Settings", "Select a section to configure OpenCode, project folders or the interface. Choose Start setup for a guided walkthrough."],
  connections: ["Connections", "Add a provider, then sign in or enter an API key. Expand a provider to choose the active account, see usage or hide its models from the selectors."],
  models: ["Model defaults", "Set the overall model and reasoning level. Chat and Improve can each use a different default. Pipeline overrides control automatic tasks such as titles and summaries."],
  execution: ["Task execution", "Limit how many task chats can run together. Override lets an individual request run alongside other builds. You can also allow it to bypass the task limit."],
  keybinds: ["Keybinds", "Choose the default chat action and record shortcuts for both actions. Queue waits for the next turn. Steer sends guidance to a running chat."],
  appearance: ["Appearance", "Choose light and dark themes. Use the sun or moon in the header to switch modes. Open the arrow beside it and enable Auto to follow the system."],
  projects: ["Projects", "Choose Add project and enter a unique name and an existing folder. Relative paths start at the configuration folder. Use Edit to change a project’s path."],
  layout: ["Svipper layout", "Describe how you want to arrange Svipper in the selected project. You can draft an Improve request to review, or finish setup with the current layout."],
} satisfies Record<Model["settingsSection"] | typeof SetupStep.Type, [string, string]>

export function pageHelp(model: Model): HelpTopic {
  switch (model.page) {
    case "home": return {
      title: "Home",
      summary: "Choose a workspace to open it. Select the application name in the header to return here.",
      sections: [
        ["Available tools", "This page lists the workspaces enabled on this instance. Read-only workspaces let you browse saved work."],
        ["Shortcuts", "Bookmark a workspace or open its link in a new tab. Use the question mark in each workspace for help."],
      ],
    }
    case "ideas": return {
      title: "Ideas",
      summary: "Capture proposals and track their status in the selected project. Ideas are saved as project files.",
      sections: [
        model.ideas.preferences.view === "kanban"
          ? ["Kanban", "Drag a card within a column to reorder it locally. Moving it to another status updates the project file."]
          : ["List", "Search or open an idea to read its details. Switch to Kanban to arrange cards by status."],
        ["Start work", "Create Task copies the idea into a new task draft. Review the attachment and add instructions before queuing the chat."],
      ],
    }
    case "new": return {
      title: "New task",
      summary: "Choose the project, describe the work and select a model. Choose Queue chat to start the first chat for the task.",
      sections: [
        ["Choose how the agent works", "Discussion is read-only. Build edits the project folder. Build in worktree uses a separate branch that you review and integrate later."],
        ["Continue the conversation", "Open Tasks for replies and follow-ups. Start a new chat to change modes."],
      ],
    }
    case "tasks": return {
      title: "Tasks",
      summary: "Find work by status and open a task to see its chats. Each chat keeps its own session and model selection.",
      sections: [
        ["Send a message", "Queue saves a message for the next turn. Steer gives instructions to the active run. You can reorder or edit waiting messages."],
        ["Organize work", "Use New chat for a separate conversation in this task. Create a follow-up for related work you want to track separately in Graph."],
      ],
    }
    case "graph": return {
      title: "Graph",
      summary: "Explore tasks and their follow-ups as trees. Select a task card to inspect the work.",
      sections: [["Find your place", "Choose a Graph root to focus on one tree. All trees restores the full graph. Use Fit to view to bring the visible tasks back into frame."]],
    }
    case "improve": return {
      title: "Improve",
      summary: "Ask OpenCode to change Svipper itself. Review the changes in your Svipper checkout before committing them.",
      sections: [
        ["Queue a change", "Describe the behavior you want, choose a model and reasoning level, then queue the improvement. Drag queued requests or use the arrows to change their order."],
        ["Guide the agent", "Open an improvement to follow its chat. Queue a new turn or use Steer during a run. Mark complete when you have reviewed the result."],
      ],
    }
    case "settings": {
      const [title, summary] = settings[model.setup.step ?? model.settingsSection]
      return { title, summary, sections: [] }
    }
  }
}
