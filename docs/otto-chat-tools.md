# Chat widgets and suggested tasks

## Widgets

Agents use `widget_contract` and `show_widget` for inline SVG or HTML visuals.
The normal Otto tool catalog supplies the same contract to MCP and native
tool-loop providers. Otto projects only its widget tool calls into bounded
versioned metadata on the existing timeline row. The built-in client renderer
uses that metadata through the Paseo timeline extension point. Ordinary rows,
timeline epochs, and provider adapters keep their existing owners.

The web renderer uses an opaque sandbox and a per-frame message port. Electron
uses a private, non-persistent guest with a fixed sandboxed preload, denied
permissions and blocked network and navigation. Native uses the constrained
WebView renderer. The bridge validates dimensions and payload sizes. A widget
interaction can stage text in the focused chat's draft. The composer keeps its
existing text and attachments and owns the Send action.

## Suggested tasks

`suggest_task` renders a task proposal. Its launch text stays on the owning
daemon until an explicit Start request needs it. `dismiss_task` withdraws a
suggestion from the originating chat. Suggestions are bounded, session-local
receipts addressed by host, workspace, chat, and suggestion ID.

New chat, Sub-agent, and Worktree use the existing create-agent command.
The shared model picker can override the source chat's model. In session
passes the confirmed launch text to the existing composer queue. It preserves
typed input and leaves dispatch to Paseo. A launch whose outcome is unknown
must be inspected before another task is started.

## Inline prompt suggestions

Claude can send a predicted next prompt after an ordinary chat turn. Otto forwards it only to compatible clients viewing that chat. The composer shows it while the draft is empty. Tap **Use suggestion** or press Tab to insert editable text. Predictions are transient; only a submitted prompt enters the transcript.

The **AI prompt suggestions** setting controls display. Claude defaults to enabled for ordinary chats. Host operators can disable generation with the Claude provider option `promptSuggestions: false` or `CLAUDE_CODE_ENABLE_PROMPT_SUGGESTION=false`. Workflows and isolated generation sessions do not request predictions.

<!-- OTTO(autonomous): restore the per-chat follow behavior through the current composer. -->

The **Autonomous mode** toggle sits at the right of the message text in supported chats. It sends an existing prediction through the normal composer once the turn is idle. It never changes the provider's permission mode. Typed text, attachments, queued messages, pending permissions, a disconnected host and read-only chats prevent automatic sends. A failed send remains an editable draft with a visible error; it is not retried automatically.

In **Settings, Chat**, **Follow prompt suggestions** sets the default for unconfigured chats; it starts off. **Suggestions in a row** offers 3, 5, 10, 25 and Unlimited; the default is 3. The original `followPromptSuggestions`, `followPromptSuggestionsLimit` and `agentFollowPromptSuggestions` device keys retain saved choices, including explicit off values. Changing the default leaves configured chats alone. A confirmed archive removes the chat's choice.

The status strip counts followed suggestions and offers **Turn off Autonomous mode**. A manual send or queued message, or switching the chat off, resets its consecutive count. Counts are local to the running client and reset on reload; chat toggles remain saved. A shared claim prevents two retained composers from sending the same prediction.

## Observed subagents

Paseo's provider-subagent descriptors and read-only transcript own the view,
nested tracks, and replay. Otto adds Stop for a live Claude task announced by
the parent's current query. The daemon requires the exact observed descriptor,
workspace, parent, and provider task identity. Replayed and finished tasks have
no stop target. The parent chat keeps its own lifecycle.
