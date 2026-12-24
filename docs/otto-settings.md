# Otto navigation and Settings

Otto 0.9.35 supplies the reference for where people start a task, what it
changes and how it relates to the rest of the product. The current app uses
Paseo's Settings list, detail headers, cards, rows and compact navigation.
The selected host determines which host settings are available.

## Where to work and where to configure it

| Task                      | Where the work happens                                                                                                                                   | Where the settings live                                                                                                                                                                                                        |
| ------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Pick a Team or a person   | The sidebar selects the active Team. The model picker selects a Profile for a chat.                                                                      | **Teams** edits membership, priority and the Team prompt. **Agent profiles** edits each person's roles, instructions, provider, model and voice. Projects can set a default Team.                                              |
| Set agent behavior        | Chat and the composer                                                                                                                                    | **Agents** holds the host prompt. **Tools** holds tool access and skills. **Metadata** selects the generation model. **Chat & panes** holds device preferences.                                                                |
| Choose a model service    | The model picker and the Brain console                                                                                                                   | **Providers** opens provider details. **OpenAI Compatible API** manages its connections there. **Brain** holds runtime and remote host settings, including the switch that starts Brain.                                       |
| Speak and listen          | Dictation, live voice and spoken replies                                                                                                                 | **Agents** shows speech recognition, synthesis, credentials, playback and cues. Open **Advanced > Provider setup and local models** for provider options and downloads. Hosts without Otto Speech keep **Voice**.              |
| Use an account or a tool  | Agent tools, repository actions and the Kanban board                                                                                                     | **Connectors** manages agent connections. **Workspaces > Git providers** manages shared Atlassian authorization and Bitbucket connections. **Project Settings** selects the Kanban target.                                     |
| Work with project records | Knowledge, Context, Architectural Views, Artifacts, Workflows and Schedules have their own working surfaces.                                             | **Workspaces > Project storage** groups Knowledge maintenance and the Artifacts, Workflows and Schedules storage forms. Project overrides stay scoped to the selected project. Choosing a default does not move existing work. |
| Edit and review files     | Explorer, file panes and change review                                                                                                                   | **Editor** holds editing and diff preferences. Host **Code** manages language servers. Host **Workspaces** holds Git fetch and automatic archiving.                                                                            |
| Run and inspect work      | Terminal and browser tabs, Preview and the workspace Visualizer                                                                                          | **Terminal** is device-scoped. **Terminals** is host-scoped. Desktop **Browser** manages local browser data. **Visualizer** configures the workspace graph.                                                                    |
| Review earlier work       | History filters chats by host, project and archive status. Command Center searches across chats. Find searches the current chat.                         | **Sidebar** controls the History shortcut. Archive actions apply to the selected records or scope.                                                                                                                             |
| Inspect activity          | Usage shows provider quotas, host activity and the log. Chat tools such as widgets, Suggested Tasks and observed subagents appear with the conversation. | Host **Usage** and device **Diagnostics** have separate responsibilities. Desktop recording preferences are in **General**.                                                                                                    |

## How a bundled screen becomes available

`packages/app/src/otto/settings/host-screens.ts` maps a bundled plugin ID and
screen ID to one host destination. Registration on a different host cannot
enable a row. When a capability is required, the selected host must advertise
it. The app distinguishes registration from runtime state so a stopped Brain
can still be enabled in Settings.

The same mapping drives Settings navigation, search, links from the feature
and old plugin screen URLs. A third-party screen with a matching name stays
with its own extension. **Extensions** contains the gallery and management
controls for optional additions. Opening an Otto form uses the registered
component and its existing host connection without the gallery or a second set of tabs.

Otto's built-in features stay available when optional extensions are off.
They have no installation, execution approval, or disable controls. A device
ignores old decisions about these features. Feature-specific controls such as
running Brain or recording meetings still work independently.

The app builds its own client code for the exact IDs in
`packages/server/src/server/otto/builtin-plugin-ids.ts` when Metro or Vitest
starts. Restart Metro after editing those entrypoints. The host advertises
availability and compatibility, but the registry replaces its code for these
IDs before evaluation. Other IDs, including those starting with `otto-`, use
the usual extension permissions. Existing settings routes and storage keys
are unchanged.

The Team editor uses the available pane width. Wide layouts keep the roster
beside the editor. Narrow layouts give the editor the full pane. Actions stay
in the footer while the member list scrolls. Saving sends the roster observed
when editing began so another writer's changes can be detected.

The old host **Storage** link refers to chat attachment management. The current
host has no image statistics or cleanup operation for that page. The link
explains this limitation. Project storage defaults and archive cleanup are
separate operations.
