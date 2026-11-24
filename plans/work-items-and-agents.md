# Work Items and agent execution

## Minimal checkpoint

Save a Work Item with its prompt and a dedicated Git worktree. Start or stop one active OpenCode turn. Keep the session available after reopening the Work Item and show the resulting Git changes for review.

Embed the OpenCode Effect SDK in a long-lived agent host. Verify session creation at the selected worktree, a real provider turn, interruption, and replay independently of the web backend. Store Svipper metadata and agent state outside source trees.

## Browser self-development

The first usable browser workflow connects a provider and model, creates a managed worktree, offers separate planning and implementation turns, and presents tracked and new files for review. Run checks and apply the reviewed build from the same Work Item. The accepted revision is the starting point for subsequent work.

## Dashboard agent activity

Group agent activity under **Needs Input**, **Running Agents** and **Recent Agents**. Needs Input takes priority when an agent has a pending form, approval or decision. Open the relevant chat or work from each entry. Give each agent type a distinct color and text label, consistent across the three groups. The initial types are Work task in blue and Discussion in lavender. Add Idea agents in mint when intake is implemented, and assign distinct accents to other types as they are introduced.

Extend the first Dashboard as intake and scheduling become available. Show outstanding input from every agent, including requests that outlive a turn. Let the user answer questions, review suggestion cards and make approval decisions in the owning chat. Support multiple running agents and keep the recent history ordered and bounded.

## Candidates and inspection

Add guided planning and task splitting inside Work Items. Create candidates from a shared revision or a checkpoint of partial work, with separate worktrees and a chat handoff. Show all open Work Items in Graph and open the selected node with its details. Compare previews and recorded results before selecting and integrating a candidate.

### Browser and computer-use testing

Give Svipper built-in tools to interact with and test the web interfaces it develops, including Svipper itself. Direct testing to the preview for the intended Work Item or Candidate and link the results to that work.

Evaluate embedded Playwright tooling for browser automation and open computer-use systems for visual interaction. The integration choice is open.

## Provider connections

Add a provider setup screen in v1. Initialize the project context and discover providers and their available methods through the embedded OpenCode SDK. Support entry of API keys and hand off supported subscription sign-ins to the provider. Show the authorization instructions, progress, cancellation and errors in Svipper. Let the user select an available model after connecting.

The agent host calls the SDK to connect, check or complete the attempt. OpenCode handles the provider protocol and stores credentials. Svipper keeps connection status and model selection separate from credentials. Both the API-key flow and browser-based ChatGPT sign-in have been verified with real turns.
