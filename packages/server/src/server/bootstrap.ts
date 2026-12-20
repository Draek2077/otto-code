import { initialRoster } from "@getpaseo/protocol/otto/starter-roster"; // OTTO(agent-teams)
import { activityPluginId } from "@getpaseo/protocol/otto/activity"; // OTTO(activity)
import { ActivityStore } from "./otto/activity/store.js"; // OTTO(activity)
import { metadataRoster } from "./otto/agent-profiles/author.js"; // OTTO(agent-teams)
import {
  OTTO_APP_BASE_URL,
  OTTO_PASEO_BASE_VERSION,
  OTTO_URL_SCHEME,
} from "@getpaseo/protocol/otto/identity";
import { createRealpathAwarePathMatcher } from "../utils/path.js";
import { unarchiveWorkspaceAgents } from "./workspace-archive-service.js";
import { createRestartRecovery } from "./agent/restart-recovery/index.js";
import { sendPromptToAgent, unarchiveAgentState } from "./agent/agent-prompt.js";
import { createChangeRequestWatches } from "./agent/change-request-watches/index.js";
import { createIdleRuntimeCleanup } from "./agent/idle-runtime-cleanup/index.js";
import {
  agentSubscriptionsSchema,
  createAgentSubscriptions,
  createSqliteAgentSubscriptionStore,
  createSubscriptionObservation,
} from "./agent/agent-subscriptions/index.js";
import {
  agentMessageQueueSchema,
  createSqliteAgentMessageQueueStore,
  type AgentMessageDelivery,
  type AgentMessageQueueStore,
} from "./agent/agent-messages/index.js";
import type { AgentQueueBackend } from "./session/agent-queue-source.js";
import {
  connectWorkspaceGitToRuntimeStore,
  createWorkspaceRuntimeStore,
} from "./workspace-runtime-store/index.js";
import type { PluginRegistries } from "@getpaseo/protocol/plugin-registry";
import { describeHookWorkspace } from "./plugins/lifecycle/index.js";
import express from "express";
import { createServer as createHTTPServer, type IncomingMessage, type ServerResponse } from "http";
import { constants } from "fs";
import { mkdir, open, stat } from "fs/promises";
import {
  getCachedHostMachineKind,
  primeHostMachineKind,
  type HostMachineKind,
} from "./host-machine-kind.js";
import { createNativeHostBrowser } from "./otto/browser/host/native.js"; // OTTO(browser-host): lazy page/runtime ownership.
import { OTTO_BROWSER_HOST_ID } from "./otto/browser/host/service.js"; // OTTO(browser-host)
import { getHostName } from "./host-name.js";
import { applyWindowsNoDefaultCurrentDirectoryInExePath } from "./paseo-env.js";
import path from "node:path";
import { createMcpHandler } from "@modelcontextprotocol/server";
import { toNodeHandler } from "@modelcontextprotocol/node";
import type { Logger } from "pino";
import { z } from "zod";

import {
  createDaemonListeners,
  parseListenString,
  formatListenTarget,
  splitListen,
  type ListenTarget,
  type TailscaleNetwork,
} from "./listeners.js";
export { parseListenString, formatListenTarget, type ListenTarget } from "./listeners.js";
import {
  createLoopbackAgentEndpoint,
  createTerminalActivityJsonParser,
  isLoopbackRemoteAddress,
  type LoopbackAgentEndpoint,
} from "./loopback-agent-endpoint.js";

function resolveBoundListenTarget(
  listenTarget: ListenTarget,
  httpServer: ReturnType<typeof createHTTPServer>,
): ListenTarget {
  if (listenTarget.type !== "tcp") {
    return listenTarget;
  }

  const address = httpServer.address();
  if (!address || typeof address === "string") {
    throw new Error("HTTP server did not expose a TCP address after listening");
  }

  return {
    type: "tcp",
    host: listenTarget.host,
    port: address.port,
  };
}

export async function fanOutReconciledWorkspaceUpdates(input: {
  sessions: Iterable<{
    syncWorkspaceGitObserversForExternalWorkspaceIds(workspaceIds: Iterable<string>): Promise<void>;
    emitWorkspaceUpdatesForExternalWorkspaceIds(workspaceIds: Iterable<string>): Promise<void>;
  }>;
  workspaceIds: readonly string[];
  logger: Pick<Logger, "warn">;
}): Promise<void> {
  await Promise.all(
    Array.from(input.sessions, async (session) => {
      try {
        await session.syncWorkspaceGitObserversForExternalWorkspaceIds(input.workspaceIds);
      } catch (error) {
        input.logger.warn(
          { err: error },
          "Failed to sync workspace Git observers after reconciliation",
        );
      }
      try {
        await session.emitWorkspaceUpdatesForExternalWorkspaceIds(input.workspaceIds);
      } catch (error) {
        input.logger.warn({ err: error }, "Failed to emit workspace updates after reconciliation");
      }
    }),
  );
}

import { VoiceAssistantWebSocketServer, isDaemonOriginAllowed } from "./websocket-server.js";
import { WorkspaceSetupRuntime } from "./workspace-setup-runtime.js";
import { createWorkspaceLabelService } from "./workspace-labels/index.js";
import { createChangeRequestRouter } from "../services/change-request-router.js";
import { createForgeService } from "../services/forge-registry.js";
import { createForgeResolver } from "../services/forge-resolver.js";
import { createGitHubService } from "../services/github-service.js";
import { createPaseoWorktree as createRegisteredPaseoWorktree } from "./paseo-worktree-service.js";
import { createWorkspaceProvisioningService } from "./session/workspace-provisioning/workspace-provisioning-service.js";
import { createPaseoWorktreeWorkflow } from "./worktree-session.js";
import { DownloadTokenStore } from "./file-download/token-store.js";
import { formatAttachmentContentDisposition } from "./file-download/content-disposition.js";
import type { OpenAiSpeechProviderConfig } from "./speech/providers/openai/config.js";
import type { LocalSpeechProviderConfig } from "./speech/providers/local/config.js";
import type { RequestedSpeechProviders } from "./speech/speech-types.js";
import { ManagedSpeechRuntime } from "./otto/speech/managed-runtime.js"; // OTTO(speech): one shared runtime, replacement waits for active sessions.
import { invokeOttoBuiltin, type OttoBuiltinRoute } from "./otto/plugin-rpc.js"; // OTTO(feature-host)
import { TerminalHost } from "./otto/terminal/host.js"; // OTTO(terminal)
import { EditorHost } from "./otto/editor/service.js"; // OTTO(editor)
import { TerminalEditorHost } from "./otto/editor/terminal.js"; // OTTO(editor)
import { releaseArchivedEditorWorkspace } from "./otto/editor/workspace-lifecycle.js"; // OTTO(editor)
import { SpeechHost } from "./otto/speech/host.js"; // OTTO(speech)
import { type SpeechService } from "./speech/speech-runtime.js";
import { createSpeechSettingsOwner } from "./speech/speech-settings.js";
import { AgentManager } from "./agent/agent-manager.js";
import {
  createStoredAgentTimeline,
  timelineSchema,
  type AgentTimeline,
} from "./agent/timeline/index.js";
import { openDaemonDatabase, type DaemonDatabase } from "./database/index.js";
import { AgentStorage } from "./agent/agent-storage.js";
import { ChatSearchService } from "./otto/history/search/service.js"; // OTTO(chat-search)
import { createOfflineHistoryReader } from "./otto/history/search/offline-history.js"; // OTTO(chat-search)
import { stopObservedSubagent } from "./otto/observed-subagents/host.js"; // OTTO(observed-subagents)
import { dispatchSuggestion } from "./otto/suggested-tasks/host.js"; // OTTO(suggested-tasks)
import { listSearchChats } from "./otto/history/search/host.js"; // OTTO(chat-search)
import { attachAgentStoragePersistence } from "./persistence-hooks.js";
import { createAgentMcpServer, createPaseoMcpServer } from "./agent/mcp-server.js";
import { mcpServerSchema, PaseoMcpServer } from "./mcp-server/index.js";
import { OWNER_PERMISSIONS } from "./authorization/index.js";
import {
  createPaseoToolCatalog,
  createPaseoAgentToolManifest,
  type PaseoToolHostDependencies,
} from "./agent/tools/paseo-tools.js";
import type { PaseoToolRuntimeContext } from "./agent/tools/types.js";
import { createAgentProviderRuntime } from "./agent/provider-runtime.js";
import { PROVIDER_BACKGROUND_REFRESH_INTERVAL_MS } from "./agent/provider-refresh-schedule.js";
import { bootstrapWorkspaceRegistries } from "./workspace-registry-bootstrap.js";
import { WorkspaceReconciliationService } from "./workspace-reconciliation-service.js";
import {
  FileBackedProjectRegistry,
  FileBackedWorkspaceRegistry,
  type WorkspaceArchiveContext,
} from "./workspace-registry.js";
import { workspaceRegistryFiles } from "./workspace-registry-storage.js";
import { CheckoutDiffManager } from "./checkout-diff-manager.js";
import { ScheduleService } from "./schedule/service.js";
import { DaemonConfigStore, type MutableDaemonConfig } from "./daemon-config-store.js";
import {
  resolveDaemonToolsFromConfigOptions,
  resolveDaemonToolsFromMutableConfig,
  type ResolvedDaemonToolsConfig,
} from "./tools-config.js";
import { createOrchestrationSkills } from "./orchestration-skills/index.js";
import {
  resolveReloadableConfig,
  resolveListenAddress,
  type ResolvedDaemonSettings,
  type CliConfigOverrides,
} from "./config.js";
import { isPaseoToolPolicyEnabled, resolvePaseoToolPolicy } from "./agent/paseo-tool-policy.js";
import { BrowserToolsBroker } from "./browser-tools/broker.js";
import { DaemonConfigBrowserToolsPolicy } from "./browser-tools/policy.js";
import { WorkspaceGitServiceImpl } from "./workspace-git-service.js";
import { fileHistoryHost } from "./otto/workspace-git/file-history-host.js"; // OTTO(file-history)
import { releaseMovedViewAuthor } from "./otto/workspace-git/view-authoring.js"; // OTTO(workspace-lifecycle)
import { createOttoWorkspaceLifecycle } from "./otto/workspace-git/lifecycle.js"; // OTTO(workspace-lifecycle)
import { createProjectRecovery } from "./otto/project-recovery/recovery.js"; // OTTO(project-recovery)
import { observeProjectRoots } from "./otto/project-recovery/availability.js"; // OTTO(project-recovery)
import { WorkspaceGitHost, initialGitFetchPolicy } from "./otto/workspace-git/host.js"; // OTTO(git-fetch)
import { GitFetchSettingsStore } from "./otto/workspace-git/settings.js"; // OTTO(git-fetch)
import { resolveWorkspaceIdForPath } from "./resolve-workspace-id-for-path.js";
import {
  archivePersistedWorkspaceRecord,
  killTerminalsForWorkspace,
  type ActiveWorkspaceRef,
  type ArchiveDependencies,
} from "./workspace-archive-service.js";
import { WorkspaceArchiveOperations } from "./workspace-archive-operations.js";
import {
  createWorkspaceArchive,
  formatArchiveWarningsSummary,
  type WorkspaceArchive,
  type WorkspaceArchiveFactory,
} from "./workspace-archive/index.js";
import { setupAutoArchiveOnMerge } from "./auto-archive-on-merge/index.js";
import { wrapSessionMessage, type SessionOutboundMessage } from "./messages.js";
import type { TerminalManager } from "../terminal/terminal-manager.js";
import { startWorkerTerminalManager } from "../terminal/worker-terminal-manager.js";
import { withTerminalCreateHook } from "../terminal/terminal-create-hook.js";
import { applyTerminalAgentHookSetting } from "../terminal/agent-hooks/terminal-agent-hook-setting.js";
import { daemonKeyFingerprint, loadOrCreateDaemonKeyPair } from "./daemon-keypair.js";
import { createRelayRuntime, type RelayRuntime } from "./relay-runtime.js";
import { admitSecuredRelaySocket } from "./websocket/secure-relay-ingress.js";
import type { PushNotifications, PushNotificationSender } from "./push/index.js";
import { getOrCreateServerId } from "./server-id.js";
import { resolveDaemonVersion } from "./daemon-version.js";
import type { AgentClient, AgentProvider } from "./agent/agent-sdk-types.js";
import type {
  AgentProfile,
  AgentSkillSelection,
  FirstAgentContext,
  PluginSource,
  TerminalProfile,
} from "@getpaseo/protocol/messages";
import type {
  AgentProviderRuntimeSettingsMap,
  ProviderOverride,
} from "./agent/provider-launch-config.js";
import { type PersistedConfig } from "./persisted-config.js";
import { releaseWorkspaceServicePortPlan } from "./workspace-service-port-registry.js";
import { FileObserver } from "./file-explorer/observer.js";
import { ProjectConfigStore } from "../utils/paseo-config-file.js";
import { ScriptHealthMonitor } from "./script-health-monitor.js";
import { createScriptStatusEmitter } from "./script-status-projection.js";
import { WorkspaceScriptRuntimeStore } from "./workspace-script-runtime-store.js";
import { createWorkspaceScriptsService } from "./session/workspace-scripts/workspace-scripts-service.js";
import {
  assertWorkspaceAutomationAllowedForWorkspace,
  isCheckoutUntrusted,
} from "./workspace-automation-gate.js";
import { spawnWorkspaceScript } from "./worktree-bootstrap.js";
import {
  createManagedProcessRegistry,
  createSystemManagedProcessTable,
  type ManagedProcessRegistry,
} from "./managed-processes/managed-processes.js";
import { terminateWithTreeKill } from "../utils/tree-kill.js";
import { withTimeout } from "../utils/promise-timeout.js";
import { isHostnameAllowed, type HostnamesConfig } from "./hostnames.js";
import {
  createRequireBearerMiddleware,
  resolveAgentMcpCaller,
  type DaemonAuthConfig,
} from "./auth.js";
import { AgentMcpTokenRegistry } from "./agent/mcp-token-registry.js";
import { DaemonPasswordStore } from "./auth/daemon-password-store.js";
import {
  isOwnerSocket,
  isUnixOwnerEndpoint,
  removeStaleUnixSocket,
  startOwnerListener,
  type OwnerListener,
} from "./owner-ipc.js";
import { createWebUiMiddleware } from "./web-ui.js";
import { WorkspaceAutoName } from "./workspace-auto-name.js";
import { createGitMutationService } from "./session/git-mutation/git-mutation-service.js";
import { workspaceIdsOnCheckout } from "./workspace-directory.js";
import { configureGitProcessPolicy } from "../utils/run-git-command.js";
import { resolveGitProcessPolicy } from "../utils/git-process-scheduler.js";
import { acquireDaemonProcessLauncher } from "../utils/spawn.js";
import { resolveFirstAgentPromptTitle } from "./agent/create-agent-title.js";
import {
  createAgentCommand,
  type CreateAgentCommandDependencies,
} from "./agent/create-agent/create.js";
import { archiveAgentCommand, cancelAgentRunCommand } from "./agent/lifecycle-command.js";
import { CreateAgentLifecycleDispatch } from "./agent/create-agent-lifecycle-dispatch.js";
import {
  HubRelationshipController,
  type HubRelationshipClock,
  type HubRelationshipRetryPolicy,
} from "./hub/relationship-controller.js";
import {
  DirectHubRelationshipRemote,
  type HubRelationshipRemote,
} from "./hub/relationship-remote.js";
import { DaemonExecutions } from "./hub/daemon-executions.js";
import { PluginService } from "./plugins/index.js";
import { BrainDaemonService } from "./otto/brain/service.js"; // OTTO(brain-host): one controller for all app consumers.
import { KanbanDaemonService } from "./otto/kanban/service.js"; // OTTO(kanban): host-owned projects and forge transport.
import { createRetainedKanbanToolPolicy } from "./otto/kanban/tool-policy.js"; // OTTO(kanban): inert, read-only retained tool ceilings.
import { createHostIntegrations } from "../services/otto/integrations/host.js"; // OTTO(integration): shared daemon-owned credentials.
import { prepareConnectorTools } from "../services/otto/connectors/catalog.js"; // OTTO(connectors)
import { bitbucketProjectForCwd } from "../services/otto/bitbucket/project.js"; // OTTO(bitbucket)
import { KnowledgeDaemonService } from "./otto/project-knowledge/host.js"; // OTTO(knowledge)
import { contextAgents } from "./otto/context-management/agents.js"; // OTTO(context-management)
import { ContextManagementService } from "./otto/context-management/host.js"; // OTTO(context-management)
import { contextUsageHost } from "./otto/context-management/usage.js"; // OTTO(context-usage)
import { BrowserHistoryHost } from "./otto/browser/history-host.js"; // OTTO(browser-history): canonical workspace/project scope.
import { PreviewHost } from "./otto/preview/host.js"; // OTTO(preview)
import { PreviewManager } from "./otto/preview/manager.js"; // OTTO(preview)
import { createPreviewProcessPorts, previewProtectedPorts } from "./otto/preview/process-ports.js"; // OTTO(preview)
import { createRetainedToolPolicy } from "./otto/retained-tool-policy.js"; // OTTO(preview)
import { ArtifactDaemonService } from "./otto/artifacts/service.js"; // OTTO(artifacts): one daemon owner for UI and tools.
import { ArchitecturalViewsService } from "./otto/architectural-views/service.js"; // OTTO(architectural-views): one project-bound owner.
import { createViewAuthoring } from "./otto/architectural-views/authoring.js"; // OTTO(architectural-views): normal Paseo chat creation and first-turn dispatch.
import { documentBuiltinAvailable } from "./otto/architectural-views/capabilities.js"; // OTTO(architectural-views): document owner/asset readiness stays outside startup branching.
import { createWorkflowComposition } from "./otto/workflows/composition.js"; // OTTO(workflows): isolated owner over existing Paseo sessions.
import { createScheduleComposition } from "./otto/schedules/composition.js"; // OTTO(schedules): target/storage ports for Paseo's single scheduler.
import { ScheduleNativePolicy } from "./otto/schedules/native-policy.js"; // OTTO(schedules): reuse canonical provider/workspace policy.
import { createScheduleApi } from "./otto/schedules/api.js"; // OTTO(schedules): one owner for authenticated app/CLI/MCP actions.
import { createWorkflowArtifactPort } from "./otto/workflows/artifact-source.js"; // OTTO(workflows): live ownership, not editable labels.
import { BrowserAdmissions } from "./otto/browser/admission.js"; // OTTO(browser-admission)
import { lookup as lookupBrowserDestination } from "node:dns/promises"; // OTTO(browser-admission): only explicit navigation resolves DNS.
import { createContextTextGeneration } from "./otto/context-management/text-generation.js"; // OTTO(context-compaction): provider-owned, tool-free generation only.
import { createNativeContextGeneration } from "./otto/context-management/native-generation.js"; // OTTO(context-generation): native enforcement, no AgentManager chat registration.
import { resolveStructuredGenerationProviders } from "./agent/structured-generation-providers.js"; // OTTO(context-compaction): reuse canonical model selection without launching a normal agent.
import { nativeContextInspector } from "./otto/context-management/native-host.js"; // OTTO(context-management): read-only native conventions.
import { createKnowledgeGenerationSource } from "./otto/project-knowledge/generation.js"; // OTTO(knowledge): use the existing provider-neutral generation boundary.
import { roleResolver } from "./otto/agent-profiles/role-selection.js"; // OTTO(role-pickers)
import { ProfileMemoryStore } from "./otto/profile-memory/profile-memory-store.js"; // OTTO(profile-memory)
import { ProfileMemoryService } from "./otto/profile-memory/profile-memory-service.js"; // OTTO(profile-memory)
import { createArtifactGeneration } from "./otto/artifacts/generation.js"; // OTTO(artifacts): cancellable provider-owned utility sessions.
import { createArtifactDataGeneration } from "./otto/artifacts/data-generation.js"; // OTTO(schedules): JSON-only updates, never HTML regeneration.
import type { ArtifactCompletionPorts } from "./otto/artifacts/completion.js";
import { createPluginWorkspaceArchiveCheck } from "./plugins/workspace-archive-check.js";
import {
  closeWorkspaceServiceTunnels,
  parseServiceTunnelExposureId,
  TunnelManager,
} from "./tunnels/index.js";
import { BuiltinPluginLoader } from "./plugins/builtin/index.js";
import { ManagedPluginSources } from "./plugins/managed-source.js";
import { ProjectIconStore } from "../utils/project-custom-icon.js";

const MCP_DEBUG_BATCH_LIMIT = 10;
const MCP_DEBUG_SECRET = "[redacted]";
const DOWNLOAD_OPEN_FLAGS =
  process.platform === "win32" ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW;

const TerminalActivityReportSchema = z.object({
  terminalId: z.string().min(1),
  token: z.string().min(1),
  state: z.enum(["running", "idle", "needs-input"]),
});

const TERMINAL_ACTIVITY_STATE_MAP = {
  running: "working",
  idle: "idle",
  "needs-input": "attention",
} as const;

export function createTerminalActivityRouteHandler(
  terminalManager: TerminalManager,
): express.RequestHandler {
  return async (req, res) => {
    if (!isLoopbackRemoteAddress(req.socket.remoteAddress)) {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    const parsed = TerminalActivityReportSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: "Invalid terminal activity report" });
      return;
    }

    const validation = terminalManager.validateTerminalActivityToken(
      parsed.data.terminalId,
      parsed.data.token,
    );
    if (validation !== "valid") {
      res.status(403).json({ error: "Forbidden" });
      return;
    }

    try {
      const updated = await terminalManager.setTerminalActivity(
        parsed.data.terminalId,
        TERMINAL_ACTIVITY_STATE_MAP[parsed.data.state],
      );
      if (!updated) {
        res.status(403).json({ error: "Forbidden" });
        return;
      }
      res.status(204).end();
    } catch {
      res.status(500).json({ error: "Failed to update terminal activity" });
    }
  };
}

function describeMcpRequest(value: unknown): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { shape: value === null ? "null" : typeof value };
  }
  const request = value as Record<string, unknown>;
  return {
    shape: "request",
    ...(typeof request.jsonrpc === "string" ? { jsonrpc: request.jsonrpc } : {}),
    ...(typeof request.method === "string" ? { method: request.method } : {}),
    hasId: "id" in request,
    hasParams: "params" in request,
  };
}

function describeMcpDebugPayload(value: unknown): Record<string, unknown> {
  if (!Array.isArray(value)) return describeMcpRequest(value);
  const sampled = value.slice(0, MCP_DEBUG_BATCH_LIMIT).map(describeMcpRequest);
  return {
    shape: "batch",
    count: value.length,
    sampled,
    ...(sampled.length < value.length ? { skipped: value.length - sampled.length } : {}),
  };
}

export type PaseoOpenAIConfig = OpenAiSpeechProviderConfig;
export type PaseoLocalSpeechConfig = LocalSpeechProviderConfig;

export interface PaseoSpeechSttLanguages {
  dictation: string | undefined;
  voice: string;
}

export interface PaseoSpeechConfig {
  providers: RequestedSpeechProviders;
  // Where local models live, whether or not a feature currently uses the local provider.
  localModelsDir: string;
  sttLanguages?: PaseoSpeechSttLanguages;
  local?: PaseoLocalSpeechConfig;
}

export type DaemonLifecycleIntent =
  | {
      type: "shutdown";
      clientId: string;
      requestId: string;
      reason: string;
      keepTerminals: boolean;
    }
  | {
      type: "restart";
      clientId: string;
      requestId: string;
      reason: string;
      keepTerminals: boolean;
    }
  | {
      type: "fatal";
      reason: string;
      keepTerminals: false;
    };

export interface PaseoDaemonConfig {
  listen: string;
  paseoHome: string;
  daemonVersion?: string;
  desktopManaged?: boolean;
  worktreesRoot?: string;
  corsAllowedOrigins: string[];
  allowedHosts?: HostnamesConfig;
  hostnames?: HostnamesConfig;
  trustedProxies?: true | string[];
  tools?: ResolvedDaemonToolsConfig;
  mcpEnabled?: boolean;
  mcpInjectIntoAgents?: boolean;
  usageEnabled?: boolean;
  browserToolsEnabled?: boolean;
  git?: {
    maxProcessesPerSecond: number;
    maxProcessConcurrency: number;
  };
  autoArchiveAfterMerge?: boolean;
  enableTerminalAgentHooks?: boolean;
  appendSystemPrompt?: string;
  terminalProfiles?: TerminalProfile[];
  agentProfiles?: AgentProfile[];
  agentTeams?: MutableDaemonConfig["agentTeams"]; // OTTO(agent-teams)
  skillSelection?: AgentSkillSelection;
  pluginsEnabled?: boolean;
  plugins?: Record<string, PluginSource>;
  pluginRegistries?: PluginRegistries;
  pluginRegistryUrl?: string;
  mcpDebug: boolean;
  isDev?: boolean;
  agentClients: Partial<Record<AgentProvider, AgentClient>>;
  agentStoragePath: string;
  relayEnabled?: boolean;
  relayEnabledMutable?: boolean;
  relayRequireProtectedSecurity?: boolean;
  relayEndpoint?: string;
  relayPublicEndpoint?: string;
  relayUseTls?: boolean;
  relayPublicUseTls?: boolean;
  deprecatedConfigWarnings?: string[];
  webUi?: {
    enabled: boolean;
    distDir: string | null;
  };
  appBaseUrl?: string;
  auth?: DaemonAuthConfig;
  openai?: PaseoOpenAIConfig;
  speech?: PaseoSpeechConfig;
  voiceLlmProvider?: AgentProvider | null;
  voiceLlmProviderExplicit?: boolean;
  voiceLlmModel?: string | null;
  dictationFinalTimeoutMs?: number;
  downloadTokenTtlMs?: number;
  agentProviderSettings?: AgentProviderRuntimeSettingsMap;
  idleRuntimeCleanup?: boolean;
  resumeOnStartup?: boolean;
  resumePrompt?: string;
  providerCatalogRefreshTimeoutMs?: number;
  metadataGeneration?: {
    preferWriterProfiles?: boolean; // OTTO(agent-teams)
    providers?: Array<{
      provider: string;
      model?: string;
      thinkingOptionId?: string;
    }>;
    instructions?: string;
  };
  providerOverrides?: Record<string, ProviderOverride>;
  log?: PersistedConfig["log"];
  onLifecycleIntent?: (intent: DaemonLifecycleIntent) => void;
  pushNotificationSender?: PushNotificationSender;
  pushNotifications?: PushNotifications;
  managedProcesses?: ManagedProcessRegistry;
  configReload?: {
    env: NodeJS.ProcessEnv;
    cli?: CliConfigOverrides;
    overrideControlledPaths: string[];
    relayEnabledFallback: boolean;
    startupPersisted: PersistedConfig;
  };
}

export interface PaseoDaemon {
  config: PaseoDaemonConfig;
  agentManager: AgentManager;
  agentStorage: AgentStorage;
  terminalManager: TerminalManager;
  tunnelManager: TunnelManager;
  scriptRuntimeStore: WorkspaceScriptRuntimeStore;
  browserToolsBroker: BrowserToolsBroker;
  start(): Promise<void>;
  /** Stops the daemon. Terminals keep running for the next daemon only with keepTerminals. */
  stop(options?: { keepTerminals?: boolean }): Promise<void>;
  getListenTarget(): ListenTarget | null;
  getOwnerEndpoint(): string | undefined;
  getServerId(): string;
}

export interface PaseoDaemonDependencies {
  // OTTO(paseo-version): versioned compatibility hosts inject the plugin API separately.
  pluginApiVersion?: string;
  builtinPlugins?: BuiltinPluginLoader;
  lazyTerminalWorker?: boolean;
  speechService?: SpeechService;
  getTailscaleNetwork?: () => TailscaleNetwork;
  hubRelationshipRemote?: HubRelationshipRemote;
  hubRelationshipClock?: HubRelationshipClock;
  hubRelationshipRetryPolicy?: HubRelationshipRetryPolicy;
  createHubDaemonId?: () => string;
  startOwnerListener?: typeof startOwnerListener;
  serverFeatureOverrides?: {
    daemonStatusRpc?: boolean;
    relayConfig?: boolean;
  };
}

function resolveBuiltinPluginLoader(dependencies: PaseoDaemonDependencies): BuiltinPluginLoader {
  return dependencies.builtinPlugins ?? new BuiltinPluginLoader();
}

function createBootstrapManagedProcessRegistry(
  config: Pick<PaseoDaemonConfig, "paseoHome" | "managedProcesses">,
  logger: Logger,
): ManagedProcessRegistry {
  if (config.managedProcesses) {
    return config.managedProcesses;
  }

  return createManagedProcessRegistry({
    paseoHome: config.paseoHome,
    processTable: createSystemManagedProcessTable(),
    terminateProcess: terminateWithTreeKill,
    logger,
  });
}

async function reconcileManagedProcessLedger(
  managedProcesses: ManagedProcessRegistry,
  logger: Logger,
): Promise<void> {
  const reapResult = await managedProcesses.reapStale();
  if (reapResult.checked > 0 || reapResult.errors.length > 0) {
    logger.info(reapResult, "Managed helper process ledger reconciled");
  }
}

function mountWebUi(app: express.Application, config: PaseoDaemonConfig, logger: Logger): void {
  app.use(
    createWebUiMiddleware({
      enabled: config.webUi?.enabled ?? false,
      distDir: config.webUi?.distDir ?? null,
      label: getHostName(),
      logger,
    }),
  );
}

function resolveExpressTrustProxySetting(config: PaseoDaemonConfig): true | string[] {
  return config.trustedProxies ?? ["loopback"];
}

function createInitialRelayConfig(config: ResolvedDaemonSettings): MutableDaemonConfig["relay"] {
  return {
    enabled: config.relayEnabled ?? true,
    requireProtectedSecurity: config.relayRequireProtectedSecurity ?? true,
  };
}

function createInitialMetadataGenerationConfig(
  config: ResolvedDaemonSettings,
): MutableDaemonConfig["metadataGeneration"] {
  const instructions = config.metadataGeneration?.instructions?.trim();
  return {
    providers: config.metadataGeneration?.providers ?? [],
    preferWriterProfiles: config.metadataGeneration?.preferWriterProfiles, // OTTO(agent-teams)
    ...(instructions ? { instructions } : {}),
  };
}

function resolveReloadEnv(config: PaseoDaemonConfig): NodeJS.ProcessEnv {
  return config.configReload?.env ?? process.env;
}

function isListenOverridden(config: PaseoDaemonConfig): boolean {
  return config.configReload?.overrideControlledPaths.includes("daemon.listen") === true;
}

function createInitialMutableDaemonConfig(config: ResolvedDaemonSettings): MutableDaemonConfig {
  const providers = config.providerOverrides ?? {};
  const tools = resolveDaemonToolsFromConfigOptions({
    tools: config.tools,
    mcpEnabled: config.mcpEnabled,
    mcpInjectIntoAgents: config.mcpInjectIntoAgents,
    browserToolsEnabled: config.browserToolsEnabled,
  });

  const initialConfig: MutableDaemonConfig = {
    relay: createInitialRelayConfig(config),
    tools: {
      enabled: tools.enabled,
      groups: { ...tools.groups },
    },
    // COMPAT(legacyToolsConfig): added in v0.18.2, keep legacy fields synced for older clients.
    mcp: {
      enabled: config.mcpEnabled ?? true,
      injectIntoAgents: tools.enabled,
    },
    ...(config.hostnames !== undefined ? { hostnames: config.hostnames } : {}),
    cors: { allowedOrigins: config.corsAllowedOrigins },
    trustedProxies: config.trustedProxies ?? ["loopback"],
    git: config.git ?? resolveGitProcessPolicy({ env: process.env }),
    app: { baseUrl: config.appBaseUrl ?? OTTO_APP_BASE_URL /* OTTO(identity) */ },
    ...(config.providerCatalogRefreshTimeoutMs !== undefined
      ? { catalogRefreshTimeoutMs: config.providerCatalogRefreshTimeoutMs }
      : {}),
    usage: { enabled: config.usageEnabled !== false },
    // COMPAT(legacyToolsConfig): added in v0.18.2, keep legacy field synced for older clients.
    browserTools: { enabled: tools.groups.browser },
    providers,
    metadataGeneration: createInitialMetadataGenerationConfig(config),
    autoArchiveAfterMerge: config.autoArchiveAfterMerge ?? false,
    enableTerminalAgentHooks: config.enableTerminalAgentHooks ?? false,
    idleRuntimeCleanup: config.idleRuntimeCleanup !== false,
    resumeOnStartup: config.resumeOnStartup === true,
    resumePrompt: config.resumePrompt ?? "Resume working.",
    appendSystemPrompt: config.appendSystemPrompt ?? "",
    pluginsEnabled: config.pluginsEnabled ?? false,
    plugins: config.plugins ?? {},
    skills: { selection: config.skillSelection },
  };

  if (config.terminalProfiles !== undefined) {
    initialConfig.terminalProfiles = config.terminalProfiles;
  }

  Object.assign(initialConfig, initialRoster(config.agentProfiles, config.agentTeams)); // OTTO(agent-teams)

  return initialConfig;
}

export async function createPaseoDaemon(
  config: PaseoDaemonConfig,
  rootLogger: Logger,
  dependencies: PaseoDaemonDependencies = {},
): Promise<PaseoDaemon> {
  applyWindowsNoDefaultCurrentDirectoryInExePath(process.env);
  const logger = rootLogger.child({ module: "bootstrap" });
  // Start the tiny Linux process-launcher helper before loading SQLite, registries,
  // or workspaces while daemon RSS is small so the one-time helper fork() stays cheap.
  const releaseProcessLauncher = await acquireDaemonProcessLauncher({
    socketBaseDir: path.join(config.paseoHome, "run"),
    logger: rootLogger.child({ module: "process-launcher" }),
  });
  let database: DaemonDatabase | null = null;
  let timeline: AgentTimeline | null = null;
  try {
    // Start hardware detection at the beginning of bootstrap so it overlaps with disk/registry init
    // and does not hold up the listener when probes are slow.
    const hostMachineKindReady = primeHostMachineKind();
    configureGitProcessPolicy(config.git ?? resolveGitProcessPolicy({ env: process.env }));
    for (const warning of config.deprecatedConfigWarnings ?? []) {
      logger.warn(warning);
    }
    // OTTO(history): keep historical Otto timeline files on upgrade, even when this daemon does not use them.
    await mkdir(config.paseoHome, { recursive: true });
    database = openDaemonDatabase({
      path: path.join(config.paseoHome, "paseo.db"),
      modules: [timelineSchema, agentMessageQueueSchema, agentSubscriptionsSchema, mcpServerSchema],
      logger: rootLogger.child({ module: "database" }),
    });
    timeline = createStoredAgentTimeline(database);
    const agentMessageQueueStore = createSqliteAgentMessageQueueStore(database);
    return await assemblePaseoDaemon({
      config,
      logger,
      dependencies,
      hostMachineKindReady,
      database,
      timeline,
      agentMessageQueueStore,
      releaseProcessLauncher,
    });
  } catch (error) {
    try {
      if (timeline) {
        await timeline.close();
      }
      database?.close();
    } finally {
      await releaseProcessLauncher().catch(() => undefined);
    }
    throw error;
  }
}

/** What `createPaseoDaemon` opens before assembling the daemon around it. */
interface PaseoDaemonAssembly {
  config: PaseoDaemonConfig;
  logger: Logger;
  dependencies: PaseoDaemonDependencies;
  hostMachineKindReady: Promise<HostMachineKind | null>;
  database: DaemonDatabase;
  timeline: AgentTimeline;
  agentMessageQueueStore: AgentMessageQueueStore;
  releaseProcessLauncher: () => Promise<void>;
}

async function assemblePaseoDaemon({
  config,
  logger,
  dependencies,
  hostMachineKindReady,
  database,
  timeline,
  agentMessageQueueStore,
  releaseProcessLauncher,
}: PaseoDaemonAssembly): Promise<PaseoDaemon> {
  const bootstrapStart = performance.now();
  const elapsed = () => `${(performance.now() - bootstrapStart).toFixed(0)}ms`;
  const daemonVersion = config.daemonVersion ?? resolveDaemonVersion(import.meta.url);
  const initialMutableConfig = createInitialMutableDaemonConfig(config);
  const speechService =
    dependencies.speechService ??
    new ManagedSpeechRuntime({ openai: config.openai, speech: config.speech }, logger); // OTTO(speech)
  logger.info({ elapsed: elapsed() }, "Speech service created");
  const daemonConfigStore = new DaemonConfigStore(config.paseoHome, initialMutableConfig, logger, {
    relayEnabledMutable: config.relayEnabledMutable ?? true,
    startupPersisted: config.configReload?.startupPersisted,
    speech: createSpeechSettingsOwner({
      paseoHome: config.paseoHome,
      env: resolveReloadEnv(config),
      speechService,
    }),
    reloadSource: {
      resolve: (persisted) => {
        const reloaded = resolveReloadableConfig(persisted, {
          env: resolveReloadEnv(config),
          cli: config.configReload?.cli,
          relayEnabledFallback: config.configReload?.relayEnabledFallback,
        });
        return {
          mutable: createInitialMutableDaemonConfig(reloaded),
          listen: config.configReload
            ? resolveListenAddress(resolveReloadEnv(config), config.configReload.cli, persisted)
            : persisted.daemon?.listen,
          overrideControlledPaths: reloaded.overrideControlledPaths,
        };
      },
    },
  });
  const orchestrationSkills = createOrchestrationSkills(daemonConfigStore);
  void orchestrationSkills.autoUpdate().catch((error) => {
    logger.error({ err: error }, "Failed to maintain orchestration skills at startup");
  });
  const browserToolsPolicy = new DaemonConfigBrowserToolsPolicy(daemonConfigStore);
  const browserAdmissions = new BrowserAdmissions({
    previewTarget: async (input) => ottoPreview?.navigationTarget(input) ?? null,
    lookup: (hostname) => lookupBrowserDestination(hostname, { all: true }),
  }); // OTTO(browser-admission): inert until a browser command.
  const browserToolsBroker = new BrowserToolsBroker({
    ottoAdmission: (input, next) => browserAdmissions.execute(input, next),
    ottoNewTabHostId: () => (ottoHostBrowser ? OTTO_BROWSER_HOST_ID : undefined), // OTTO(browser-host): stable daemon host, independent of desktop connection order.
  }); // OTTO(browser-admission)
  // OTTO(paseo-version): plugins target the Paseo API, so the plugin host reports
  // the Paseo base release instead of Otto's version.
  const ottoActivity = new ActivityStore(config.paseoHome, logger); // OTTO(activity): load only on an event or explicit view.
  const ottoBrain = new BrainDaemonService(config.paseoHome); // OTTO(brain-host): inert until demand/action or saved startup intent.
  let ottoKanban: KanbanDaemonService | null = null; // OTTO(kanban): bound after registry/server identity creation, before plugins start.
  let ottoFileHistory: ReturnType<typeof fileHistoryHost> | null = null; // OTTO(file-history)
  let ottoWorkspaceLifecycle: ReturnType<typeof createOttoWorkspaceLifecycle> | null = null; // OTTO(workspace-lifecycle)
  let ottoProjectRecovery: ReturnType<typeof createProjectRecovery> | null = null; // OTTO(project-recovery)
  let ottoWorkspaceGit: WorkspaceGitHost | null = null; // OTTO(git-fetch): same canonical workspace/Git owners.
  let ottoIntegrations: ReturnType<typeof createHostIntegrations> | null = null; // OTTO(integration)
  let ottoContext: ContextManagementService | null = null; // OTTO(context-management): composed after AgentManager.
  let ottoContextUsage: ReturnType<typeof contextUsageHost> | null = null; // OTTO(context-usage)
  let ottoBrowserHistory: BrowserHistoryHost | null = null; // OTTO(browser-history): no startup reads or writes.
  let ottoPreview: PreviewHost | null = null; // OTTO(preview): inert until an explicit scoped request.
  let previewManager: PreviewManager | null = null; // OTTO(preview): owns only children it creates.
  let ottoHostBrowser: ReturnType<typeof createNativeHostBrowser> | null = null; // OTTO(browser-host): composition never launches Chromium.
  let ottoKnowledge: KnowledgeDaemonService | null = null; // OTTO(knowledge)
  let ottoArtifacts: ArtifactDaemonService | null = null; // OTTO(artifacts): inert until scoped demand.
  let ottoViews: ArchitecturalViewsService | null = null; // OTTO(architectural-views): no startup content reads, watchers or renderer processes.
  let ottoWorkflows: ReturnType<typeof createWorkflowComposition> | null = null; // OTTO(workflows)
  let ottoSchedules: ReturnType<typeof createScheduleApi> | null = null; // OTTO(schedules)
  const ottoTerminal = new TerminalHost(
    config.paseoHome,
    () => serverId,
    () => terminalManager,
  ); // OTTO(terminal): inert until an explicit settings/action request.
  let ottoSpeech: SpeechHost | null = null; // OTTO(speech): authenticated host settings and playback, composed before listening.
  const ottoEditor = new EditorHost(config.paseoHome, () => serverId, logger); // OTTO(editor): no reads or server launches during construction.
  const ottoTerminalEditor = new TerminalEditorHost(
    () => serverId,
    () => terminalManager,
    () => workspaceRegistry,
  ); // OTTO(editor): reuse Paseo PTYs and active workspace identity.
  // OTTO(feature-host): one registry of shared built-in owners; no dispatch growth in Paseo's session path.
  const ottoRoutes: Readonly<Record<string, OttoBuiltinRoute>> = {
    [activityPluginId]: (method, input) => ottoActivity.invoke(method, input), // OTTO(activity)
    "otto-observed-subagents": (method, input) => stopObservedSubagent(agentManager, method, input), // OTTO(observed-subagents)
    "otto-workflows": (method, input) => ottoWorkflows?.invoke(method, input), // OTTO(workflows)
    "otto-suggested-tasks": (method, input) =>
      dispatchSuggestion({ agentManager, agentStorage, createAgent, logger }, method, input), // OTTO(suggested-tasks)
    "otto-schedules": (method, input) => ottoSchedules?.invoke(method, input), // OTTO(schedules)
    "otto-editor": (method, input, clientId) =>
      ottoTerminalEditor.invoke(method, input) ?? ottoEditor.invoke(method, input, clientId), // OTTO(editor)
    "otto-terminal": (method, input) => ottoTerminal.invoke(method, input),
    "otto-workspace-git": (method, input) =>
      ottoFileHistory?.(method, input) ??
      ottoProjectRecovery?.invoke(method, input) ?? // OTTO(project-recovery)
      ottoWorkspaceLifecycle?.invoke(method, input) ??
      ottoWorkspaceGit?.invoke(method, input), // OTTO(workspace-lifecycle, git-fetch)
    "otto-speech": (method, input, clientId) => ottoSpeech?.invoke(method, input, clientId),
    "otto-artifacts": (method, input) => ottoArtifacts?.invoke(method, input),
    "otto-architectural-views": (method, input, clientId) =>
      ottoViews?.invoke(method, input, clientId), // OTTO(architectural-views)
    "otto-brain": (method, input, clientId) => ottoBrain.invoke(method, input, clientId),
    "otto-browser": (method, input, _clientId, source) =>
      ottoBrowserHistory?.invoke(method, input) ??
      ottoPreview?.invoke(method, input) ??
      ottoHostBrowser?.invoke(method, input, source),
    "otto-kanban": (method, input, clientId) => ottoKanban?.invoke(method, input, clientId),
    "otto-integrations": (method, input) => ottoIntegrations?.rpc.invoke(method, input),
    "otto-project-knowledge": (method, input, clientId) =>
      ottoContextUsage?.(method, input) ??
      ottoContext?.invoke(method, input) ??
      ottoKnowledge?.invoke(method, input, clientId), // OTTO(context-usage)
  };
  // OTTO(feature-host): these routes have no optional runtime dependency.
  const permanentOttoRoutes = new Set([
    activityPluginId, // OTTO(activity)
    "otto-editor",
    "otto-terminal",
    "otto-brain",
    "otto-observed-subagents",
    "otto-suggested-tasks",
  ]);
  const tunnelManager = new TunnelManager({ logger });
  const pluginRuntime: PluginService = new PluginService(
    logger,
    daemonConfigStore,
    dependencies.pluginApiVersion ?? OTTO_PASEO_BASE_VERSION,
    {
      // OTTO(paseo-version)
      tunnelManager,
      usageAgents: {
        hasAgent: (id) => agentManager.getAgent(id) !== null,
        usageSession: (id) => agentManager.usageSession(id),
        providerEnvironments: () => providerSnapshotManager.listProviderEnvironments(),
        resolveLaunch: (provider) => providerSnapshotManager.resolveUsageLaunch(provider),
        isProviderActive: (provider, options) =>
          providerSnapshotManager.isProviderActiveForUsage(provider, options),
      },
      managedSources: new ManagedPluginSources(config.paseoHome, {
        registries: config.pluginRegistries,
        defaultUrl: config.pluginRegistryUrl,
      }),
      builtinPlugins: resolveBuiltinPluginLoader(dependencies),
      settingsDirectory: path.join(config.paseoHome, "plugin-settings"),
      // OTTO(feature-host): existing authenticated plugin RPC, unchanged relay framing.
      ottoRpc: {
        has: (pluginId) =>
          (pluginId === "otto-workflows" && ottoWorkflows !== null) || // OTTO(workflows)
          (pluginId === "otto-schedules" && ottoSchedules !== null) || // OTTO(schedules)
          permanentOttoRoutes.has(pluginId) || // OTTO(feature-host)
          (pluginId === "otto-workspace-git" && ottoWorkspaceGit !== null) || // OTTO(git-fetch)
          (pluginId === "otto-speech" && ottoSpeech !== null) || // OTTO(speech)
          documentBuiltinAvailable(pluginId, ottoArtifacts, ottoViews) || // OTTO(architectural-views): no renderer assets, no capability.
          (pluginId === "otto-browser" && ottoBrowserHistory !== null) || // OTTO(browser-history)
          (pluginId === "otto-kanban" && ottoKanban !== null) ||
          (pluginId === "otto-integrations" && ottoIntegrations !== null) ||
          (pluginId === "otto-project-knowledge" && ottoKnowledge !== null), // OTTO(knowledge)
        invoke: (pluginId, method, input, clientId, source) =>
          invokeOttoBuiltin(ottoRoutes, pluginId, method, input, clientId, source), // OTTO(feature-host)
        releaseClient: (clientId) => {
          void ottoEditor
            .releaseClient(clientId)
            .catch((error) => logger.warn({ err: error }, "Editor client cleanup failed")); // OTTO(editor)
          ottoSpeech?.releaseClient(clientId); // OTTO(speech)
          ottoBrain.releaseClient(clientId);
          void ottoViews
            ?.releaseClient(clientId)
            .catch((error) => logger.warn({ err: error }, "View observation cleanup failed")); // OTTO(architectural-views)
          ottoKanban?.releaseClient(clientId); // OTTO(kanban): stop polling after paired-session teardown.
          void ottoKnowledge
            ?.releaseClient(clientId)
            .catch((error) => logger.warn({ err: error }, "Knowledge observation cleanup failed")); // OTTO(knowledge)
        },
      },
      onRequiredPluginFailure: ({ pluginId, reason }) => {
        const message = `Required plugin "${pluginId}" stopped unexpectedly (${reason}). Stopping daemon to fail closed. Fix the plugin, or clear the required flag with "otto plugin unrequire ${pluginId} --offline" or in config.json.`;
        logger.fatal({ pluginId, reason }, message);
        if (config.onLifecycleIntent) {
          config.onLifecycleIntent({
            type: "fatal",
            reason: message,
            keepTerminals: false,
          });
          return;
        }
        void stop({ keepTerminals: false }).catch((stopError) => {
          logger.error({ err: stopError }, "Failed to stop daemon after required plugin failure");
        });
      },
    },
  );

  const serverId = getOrCreateServerId(config.paseoHome, { logger });
  ottoIntegrations = createHostIntegrations(
    config.paseoHome,
    serverId,
    {
      exists: async (id) => (await projectRegistry.get(id)) !== null,
      forCwd: async (cwd) => {
        if (!workspaceRegistry) throw new Error("The owning workspace registry is unavailable.");
        return bitbucketProjectForCwd(
          cwd,
          await workspaceRegistry.listAll(),
          await projectRegistry.list(),
        );
      },
    },
    () => {
      const mcp = daemonConfigStore.get().mcp;
      const enabled = mcp.enabled !== false && mcp.injectIntoAgents !== false;
      return Object.entries(
        providerSnapshotManager.getAgentManagerProviderState().providerDefinitions,
      ).flatMap(([id, definition]) => {
        if (!definition) return [];
        const available =
          enabled &&
          definition.enabled &&
          resolvePaseoToolPolicy(id, daemonConfigStore.get().providers)?.enabled !== false;
        return [
          {
            id,
            label: providerSnapshotManager.getProviderLabel(id),
            available,
            reason: available ? null : "Enable this provider and its Otto tools to use Connectors.",
          },
        ];
      });
    },
  ); // OTTO(integration): closures remain inert until the registries exist; no keyring access or migration at startup. // OTTO(bitbucket,connectors)
  const daemonKeyPair = await loadOrCreateDaemonKeyPair(config.paseoHome, logger);
  const managedProcesses = createBootstrapManagedProcessRegistry(config, logger);
  // Reconcile the helper-process ledger in the background so it never blocks the
  // daemon from coming up; terminating a live leftover can take a few seconds.
  // Best-effort, so a failure is logged here rather than crashing startup.
  void reconcileManagedProcessLedger(managedProcesses, logger).catch((error) => {
    logger.warn({ err: error }, "Failed to reconcile managed helper process ledger");
  });
  let relayRuntime: RelayRuntime | null = null;

  const downloadTokenTtlMs = config.downloadTokenTtlMs ?? 60000;

  const downloadTokenStore = new DownloadTokenStore({
    ttlMs: downloadTokenTtlMs,
  });

  // Per-agent capability tokens authenticating local agent processes to the
  // Agent MCP endpoint (/_internal/mcp/agents). Random 256-bit tokens kept strictly in
  // memory and revoked on close, archive, delete, or daemon shutdown.
  const agentMcpTokens = new AgentMcpTokenRegistry();

  const listenTarget = parseListenString(splitListen(config.listen)[0]);

  const app = express();
  app.set("trust proxy", resolveExpressTrustProxySetting(config));
  daemonConfigStore.onFieldChange("trustedProxies", (value) => {
    app.set("trust proxy", value ?? ["loopback"]);
  });
  let boundListenTarget: ListenTarget | null = null;
  let loopbackAgentEndpoint: LoopbackAgentEndpoint | null = null;
  let workspaceRegistry: FileBackedWorkspaceRegistry | null = null;
  const terminalManager = withTerminalCreateHook(
    await startWorkerTerminalManager({
      paseoHome: config.paseoHome,
      paseoVersion: daemonVersion,
      logger,
      getTerminalActivityUrl: () => loopbackAgentEndpoint?.getTerminalActivityUrl() ?? null,
      getOttoPreferences: () => ottoTerminal.store.read().preferences, // OTTO(terminal): snapshot only when creating a new PTY.
      eagerLaunch: !dependencies.lazyTerminalWorker,
    }),
    pluginRuntime,
  );
  applyTerminalAgentHookSetting({ store: daemonConfigStore, logger });

  const scriptRuntimeStore = new WorkspaceScriptRuntimeStore();
  const workspaceFileObserver = new FileObserver();
  const projectConfigStore = new ProjectConfigStore({
    fileObserver: workspaceFileObserver,
    logger: logger.child({ module: "project-config" }),
  });
  const workspaceSetupRuntime = new WorkspaceSetupRuntime();
  const workspaceArchiveOperations = new WorkspaceArchiveOperations();
  let configuredHostnames = config.hostnames ?? config.allowedHosts;
  let appBaseUrl = config.appBaseUrl ?? OTTO_APP_BASE_URL /* OTTO(identity) */;
  daemonConfigStore.onFieldChange("hostnames", (value) => {
    configuredHostnames = value as HostnamesConfig | undefined;
  });
  daemonConfigStore.onFieldChange("app.baseUrl", (value) => {
    appBaseUrl = typeof value === "string" ? value : OTTO_APP_BASE_URL /* OTTO(identity) */;
  });
  let wsServer: VoiceAssistantWebSocketServer | null = null;
  let scriptHealthMonitor!: ScriptHealthMonitor;
  const emitScriptStatus = createScriptStatusEmitter({
    sessions: () =>
      wsServer?.listSessions().map((session) => ({
        emit: (message) => session.emitServerMessage(message),
      })) ?? [],
    runtimeStore: scriptRuntimeStore,
    projectConfigStore,
    tunnelManager,
    resolveWorkspaceDirectory: async (workspaceId) =>
      (await workspaceRegistry?.get(workspaceId))?.cwd ?? null,
    resolveHealth: (workspaceId, scriptName) =>
      scriptHealthMonitor.getHealthForScript(workspaceId, scriptName),
    logger,
  });
  scriptHealthMonitor = new ScriptHealthMonitor({
    runtimeStore: scriptRuntimeStore,
    onChange: emitScriptStatus,
  });
  const unsubscribeServiceTunnelStatus = tunnelManager.subscribe((event) => {
    if (event.type !== "exposure.changed") return;
    const parsed = parseServiceTunnelExposureId(event.exposure.id);
    if (parsed) {
      void emitScriptStatus(parsed.workspaceId);
    }
  });

  // Host allowlist / DNS rebinding protection (vite-like semantics).
  // Validate the accepted connection so extra TCP listeners also enforce the allowlist.
  app.use((req, res, next) => {
    if (req.socket.localPort !== undefined) {
      const hostHeader = typeof req.headers.host === "string" ? req.headers.host : undefined;
      if (!isHostnameAllowed(hostHeader, configuredHostnames)) {
        res.status(403).json({ error: "Invalid Host header" });
        return;
      }
    }
    next();
  });

  // MCP Server routes (/mcp with its /mcp/agents alias, OAuth discovery, /oauth/*): mounted after
  // the Host allowlist (DNS-rebinding check) and before global CORS, Web UI, and daemon bearer
  // auth, so browser requests carrying Origin to /mcp are refused with 403 and the MCP Server uses
  // its own auth independent of daemon credentials. Other paths fall through.
  let mcpServerRoutes: express.RequestHandler | null = null;
  app.use((req, res, next) => {
    if (!mcpServerRoutes) {
      next();
      return;
    }
    mcpServerRoutes(req, res, next);
  });

  // CORS - allow same-origin + configured origins
  const fixedAllowedOrigins = [
    // Packaged desktop renderers use the custom otto:// protocol scheme.
    `${OTTO_URL_SCHEME}://app`, // OTTO(identity)
    // For TCP, add localhost variants
    ...(listenTarget.type === "tcp"
      ? [
          `http://${listenTarget.host}:${listenTarget.port}`,
          `http://localhost:${listenTarget.port}`,
          `http://127.0.0.1:${listenTarget.port}`,
        ]
      : []),
  ];
  const allowedOrigins = new Set([...config.corsAllowedOrigins, ...fixedAllowedOrigins]);
  daemonConfigStore.onFieldChange("cors.allowedOrigins", (value) => {
    allowedOrigins.clear();
    for (const origin of [...((value as string[] | undefined) ?? []), ...fixedAllowedOrigins]) {
      allowedOrigins.add(origin);
    }
  });

  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (origin && isDaemonOriginAllowed(origin, req.headers.host ?? null, allowedOrigins)) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization");
      res.setHeader("Access-Control-Allow-Credentials", "true");
    }
    if (req.method === "OPTIONS") {
      res.status(204).end();
      return;
    }
    next();
  });

  const handleTerminalActivityRequest = createTerminalActivityRouteHandler(terminalManager);

  // Local, harmless, and token-gated; deliberately skips daemon auth.
  app.post(
    "/api/terminal-activity",
    createTerminalActivityJsonParser(),
    handleTerminalActivityRequest,
  );

  // Serve the bundled browser web UI when enabled. Mounted after host/CORS
  // handling, but before daemon bearer auth, so static app files load without
  // the daemon password while API/WebSocket calls remain protected.
  mountWebUi(app, config, logger);

  let ownerListener: OwnerListener | null = null;
  const passwordStore =
    config.auth?.passwordStore ??
    new DaemonPasswordStore({
      initialHash: config.auth?.password,
      managedByEnv: config.auth?.managedByEnv === true,
      persistHash: (hash) => daemonConfigStore.persistAuthPasswordHash(hash),
    });
  daemonConfigStore.attachPasswordOwner(passwordStore);
  const daemonAuth: DaemonAuthConfig = {
    getPasswordHash: () => passwordStore.getPasswordHash(),
    verifyPassword: (token) => passwordStore.verify(token),

    managedByEnv: passwordStore.getStatus().managedByEnv,
    passwordStore,
  };
  app.use(
    createRequireBearerMiddleware(daemonAuth, (context) => {
      logger.warn(context, "Rejected HTTP request with invalid daemon password");
    }),
  );

  app.use(express.json());

  // Health check endpoint
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  app.get("/api/status", (_req, res) => {
    const machineKind = getCachedHostMachineKind();
    const passwordStatus = passwordStore.getStatus();
    res.json({
      status: "server_info",
      serverId,
      hostname: getHostName(),
      version: daemonVersion,
      ...(machineKind ? { machineKind } : {}),
      listen: formatListenTarget(boundListenTarget ?? listenTarget),
      passwordConfigured: passwordStatus.configured,
      passwordManagedByEnv: passwordStatus.managedByEnv,
    });
  });

  const handleFileDownload = async (req: express.Request, res: express.Response): Promise<void> => {
    const token =
      typeof req.query.token === "string" && req.query.token.trim().length > 0
        ? req.query.token.trim()
        : null;

    if (!token) {
      res.status(400).json({ error: "Missing download token" });
      return;
    }

    const entry = downloadTokenStore.consumeToken(token);
    if (!entry) {
      res.status(403).json({ error: "Invalid or expired token" });
      return;
    }

    let fileHandle: Awaited<ReturnType<typeof open>> | null = null;
    try {
      fileHandle = await open(entry.absolutePath, DOWNLOAD_OPEN_FLAGS);
      const fileStats = await fileHandle.stat();
      if (res.destroyed) {
        return;
      }
      if (!fileStats.isFile()) {
        res.status(404).json({ error: "File not found" });
        return;
      }

      res.setHeader("Content-Type", entry.mimeType);
      res.setHeader("Content-Disposition", formatAttachmentContentDisposition(entry.fileName));
      res.setHeader("Content-Length", fileStats.size.toString());

      const stream = fileHandle.createReadStream();
      fileHandle = null;
      res.once("close", () => stream.destroy());
      stream.on("error", (err) => {
        logger.error({ err }, "Failed to stream download");
        if (!res.headersSent) {
          res.status(500).json({ error: "Failed to read file" });
        } else {
          res.end();
        }
      });
      stream.pipe(res);
    } catch (err) {
      logger.error({ err }, "Failed to download file");
      if (!res.headersSent) {
        res.status(404).json({ error: "File not found" });
      }
    } finally {
      await fileHandle?.close().catch(() => undefined);
    }
  };

  app.get("/api/files/download", (req, res) => {
    void handleFileDownload(req, res);
  });

  const httpServer = createHTTPServer(app);
  const listeners = createDaemonListeners({
    http: httpServer,
    listen: config.listen,
    overridden: isListenOverridden(config),
    getMain: () => boundListenTarget,
    getTailscaleNetwork: dependencies.getTailscaleNetwork,
  });
  daemonConfigStore.attachListeners(listeners);

  const agentStorage = new AgentStorage(config.agentStoragePath, logger);
  const projectRegistry = new FileBackedProjectRegistry(
    path.join(config.paseoHome, "projects", "projects.json"),
    logger,
  );
  const projectIconStore = new ProjectIconStore({
    paseoHome: config.paseoHome,
    worktreesRoot: config.worktreesRoot,
  });
  const workspaceRegistryFile = workspaceRegistryFiles(config.paseoHome);
  workspaceRegistry = new FileBackedWorkspaceRegistry(workspaceRegistryFile.filePath, logger, {
    legacyFilePath: workspaceRegistryFile.legacyFilePath,
  });
  const workspaceLabelService = createWorkspaceLabelService({
    paseoHome: config.paseoHome,
    workspaceRegistry,
  });
  const github = createGitHubService();
  ottoBrowserHistory = new BrowserHistoryHost({
    home: config.paseoHome,
    hostId: serverId,
    workspaces: workspaceRegistry,
  }); // OTTO(browser-history): inert until an authenticated workspace request.
  previewManager = new PreviewManager(
    createPreviewProcessPorts(previewProtectedPorts(listenTarget)),
  ); // OTTO(preview): construction never starts a child or probes a port.
  ottoPreview = new PreviewHost({
    hostId: serverId,
    manager: previewManager,
    workspaces: workspaceRegistry,
    broker: browserToolsBroker,
  }); // OTTO(preview)
  ottoHostBrowser = createNativeHostBrowser({
    home: config.paseoHome,
    hostId: serverId,
    broker: browserToolsBroker,
    workspaces: workspaceRegistry,
    reportError: (error) => logger.error({ err: error }, "Host Browser runtime failed"),
  }); // OTTO(browser-host): profile/process resources remain lazy until explicit page creation.
  ottoHostBrowser.register(); // OTTO(browser-host)
  const knowledgeGeneration = createKnowledgeGenerationSource(); // OTTO(knowledge): inert until AgentManager composition below.
  // OTTO(artifacts,schedules): both utility formats share provider selection without sharing sessions.
  const resolveRole = roleResolver(
    () => daemonConfigStore.get(),
    (provider, cwd) => providerSnapshotManager.getProvider({ provider, cwd, wait: true }),
  ); // OTTO(role-pickers)
  const artifactCompletion = (): ArtifactCompletionPorts => ({
    resolveRole,
    profileBrief: (id, cwd) => profileMemory.previewBrief(id, cwd), // OTTO(profile-memory): only explicitly Profile-bound generation reads lessons.
    providers: providerSnapshotManager,
    candidates: (cwd) =>
      resolveStructuredGenerationProviders({
        cwd,
        providerSnapshotManager,
        daemonConfig: metadataRoster(daemonConfigStore.get()),
      }),
  });
  ottoArtifacts = new ArtifactDaemonService({
    onCreated: () => ottoActivity.increment("artifactsCreated"),
    hostId: serverId,
    home: config.paseoHome,
    metadata: projectRegistry.ottoMetadata,
    workspaces: workspaceRegistry,
    projects: () => projectRegistry!.list(),
    reportGenerationError: (error) => logger.error({ err: error }, "Artifact generation failed"), // OTTO(artifacts): provider errors stay in host diagnostics, never RPC responses.
    generation: (request) => createArtifactGeneration(artifactCompletion())(request),
    schedules: { inspect: (id) => scheduleService.inspect(id) }, // OTTO(artifacts): provenance reads the owning scheduler, never prompt-derived labels alone.
    workflows: createWorkflowArtifactPort(
      () => ottoWorkflows?.service.host ?? null,
      () => ottoWorkflows?.service.library ?? null,
    ), // OTTO(workflows): lazy cross-feature adapter.
  }); // OTTO(artifacts): one cancellable owner, no startup work or Context isolation changes.
  ottoKnowledge = new KnowledgeDaemonService({
    hostId: serverId,
    home: config.paseoHome,
    metadata: projectRegistry.ottoMetadata,
    workspaces: workspaceRegistry,
    generation: knowledgeGeneration.forSelection, // OTTO(knowledge): no launch during startup/read.
  }); // OTTO(knowledge): scoped demand, no startup file writes.
  ottoViews = new ArchitecturalViewsService({
    hostId: serverId,
    home: config.paseoHome,
    knowledge: ottoKnowledge,
    metadata: projectRegistry.ottoMetadata,
    report: (error) => logger.warn({ err: error }, "Architectural View operation diagnostic"),
  }); // OTTO(architectural-views): same canonical Knowledge/project allocation.
  ottoKanban = new KanbanDaemonService({
    hostId: serverId,
    metadata: projectRegistry.ottoMetadata,
    github: github.projectBoards,
    writes: github.projectBoardWrites, // OTTO(kanban): provider effects share the normal CLI policy.
    atlassian: ottoIntegrations.atlassian, // OTTO(kanban): reuse shared host authorization.
    operationDirectory: path.join(config.paseoHome, "kanban", "operations"), // OTTO(kanban): durable write admission belongs to this isolated daemon home.
  }); // OTTO(kanban)
  const ottoGitFetchSettings = new GitFetchSettingsStore(config.paseoHome); // OTTO(git-fetch)
  const forgeResolver = createForgeResolver({
    createService: (forge) => {
      if (forge === "github") return github;
      if (forge === "bitbucket-cloud") return ottoIntegrations!.bitbucket; // OTTO(bitbucket)
      return createForgeService(forge);
    },
  });
  const workspaceGitService = new WorkspaceGitServiceImpl({
    logger,
    paseoHome: config.paseoHome,
    worktreesRoot: config.worktreesRoot,
    ottoFetchPolicy: initialGitFetchPolicy(ottoGitFetchSettings, () =>
      logger.warn(
        "Git fetch settings are unreadable; automatic fetch stays disabled until they can be read.",
      ),
    ), // OTTO(git-fetch): never activate an unreadable old opt-out.
    deps: {
      forgeResolver,
    },
  });
  ottoWorkspaceGit = new WorkspaceGitHost({
    store: ottoGitFetchSettings,
    hostId: serverId,
    workspace: (id) => workspaceRegistry.get(id),
    policy: (value) => workspaceGitService.ottoFetchControl.setPolicy(value),
    fetch: (cwd) => workspaceGitService.fetchWorkspace(cwd),
    setBase: async (cwd, input) => {
      // OTTO(diff-base): reuse the existing snapshot owner and push subscriptions.
      const { setComparisonBaseAndRefresh } =
        await import("./otto/workspace-git/comparison-base.js");
      return setComparisonBaseAndRefresh(cwd, input, workspaceGitService);
    },
  }); // OTTO(git-fetch): composition performs no Git command or settings write.
  const workspaceRuntimeStore = createWorkspaceRuntimeStore();
  connectWorkspaceGitToRuntimeStore(workspaceGitService, workspaceRuntimeStore);
  workspaceRegistry.subscribeToMutations(async (mutation) => {
    if (mutation.kind === "remove" && mutation.workspace) {
      const cwd = path.resolve(mutation.workspace.cwd);
      const workspaces = await workspaceRegistry.listActive();
      const hasActiveWorkspace = workspaces.some(
        (workspace) => !workspace.archivedAt && path.resolve(workspace.cwd) === cwd,
      );
      if (!hasActiveWorkspace) workspaceRuntimeStore.remove(cwd);
    }
    if (mutation.kind === "archive" && mutation.workspace) {
      pluginRuntime.emit("workspace.archive.after", {
        workspace: describeHookWorkspace(mutation.workspace),
      });
    }
  });
  const workspaceProvisioning = createWorkspaceProvisioningService({
    paseoHome: config.paseoHome,
    unarchiveWorkspaceAgents: (request) =>
      unarchiveWorkspaceAgents({
        ...request,
        agentStorage,
        unarchiveAgent: (id) => unarchiveAgentState(agentStorage, agentManager, id),
        sessionLogger: logger,
      }),
    lifecycle: pluginRuntime,
    serverId,
    projectRegistry,
    workspaceRegistry,
    workspaceGitService,
    isDirectory: async (target) => (await stat(target).catch(() => null))?.isDirectory() ?? false,
    logger,
  });
  const agentProviderRuntime = await createAgentProviderRuntime({
    paseoHome: config.paseoHome,
    logger,
    snapshotManager: {
      refreshTimeoutMs: config.providerCatalogRefreshTimeoutMs,
      runtimeSettings: config.agentProviderSettings,
      providerOverrides: config.providerOverrides,
      workspaceGitService,
      managedProcesses,
      isDev: config.isDev === true,
      extraClients: config.agentClients,
      backgroundRefresh: { intervalMs: PROVIDER_BACKGROUND_REFRESH_INTERVAL_MS },
    },
  });
  const providerSnapshotManager = agentProviderRuntime.snapshotManager;
  daemonConfigStore.onFieldChange("catalogRefreshTimeoutMs", (value) => {
    providerSnapshotManager.setRefreshTimeoutMs(typeof value === "number" ? value : undefined);
  });
  daemonConfigStore.onFieldChange("git.maxProcessesPerSecond", () => {
    const git = daemonConfigStore.get().git;
    if (git) configureGitProcessPolicy(git);
  });
  daemonConfigStore.onFieldChange("git.maxProcessConcurrency", () => {
    const git = daemonConfigStore.get().git;
    if (git) configureGitProcessPolicy(git);
  });
  const hasActiveVoiceTools = (agentId: string): boolean =>
    wsServer?.resolveVoiceCallerContext(agentId)?.enableVoiceTools === true;
  const initialAgentManagerState = providerSnapshotManager.getAgentManagerProviderState();
  // OTTO(chat-search): one index per host, started only by a real capture or query.
  const ottoChatSearch = new ChatSearchService({
    // OTTO(chat-search): resolve native histories only for closed, visible chats on explicit search.
    offlineHistory: (readNative) =>
      createOfflineHistoryReader(agentStorage, {
        readNative,
        providerOwner: (id) => pluginRuntime.ottoProviderOwner(id),
        isOpen: (id): boolean => Boolean(agentManager.getAgent(id)),
      }),
    home: config.paseoHome,
    logger,
    snapshot: (id): Promise<import("./otto/history/search/service.js").SearchTimeline | null> =>
      agentManager.getSearchTimeline(id),
    list: () =>
      listSearchChats({
        storage: agentStorage,
        workspaces: workspaceRegistry,
        projects: projectRegistry,
      }),
  });
  const profileMemory = new ProfileMemoryService({
    store: new ProfileMemoryStore(path.join(config.paseoHome, "profile-memory"), logger),
    logger,
    readAgentProfiles: () => daemonConfigStore.get().agentProfiles ?? [],
    resolveProjectRoot: (cwd) => workspaceGitService.resolveRepoRoot(cwd),
  });
  const agentManager = new AgentManager({
    pluginLifecycle: pluginRuntime,
    pluginSessions: pluginRuntime,
    clients: initialAgentManagerState.clients,
    providerDefinitions: initialAgentManagerState.providerDefinitions,
    registry: agentStorage,
    ottoChatSearch, // OTTO(chat-search)
    ottoActivity, // OTTO(activity)
    readProfileCatalog: (provider, cwd) =>
      providerSnapshotManager.getProvider({ provider, cwd, wait: true }), // OTTO(agent-teams)
    profileMemory, // OTTO(profile-memory)
    readProfileRoster: () => daemonConfigStore.get(), // OTTO(agent-teams)
    timeline,
    appendSystemPrompt: config.appendSystemPrompt,
    ottoKnowledgePrompt: ottoKnowledge.sessionPrompt.bind(ottoKnowledge), // OTTO(knowledge): registry-bound, inert until an interactive session opens.
    onWorkspaceStateMayHaveChanged: ({ cwd }) => {
      workspaceGitService.onWorkspaceStateMayHaveChanged(cwd);
    },
    mcpTokenRegistry: agentMcpTokens,
    hasActiveVoiceTools,
    resolvePaseoToolPolicy: (provider) =>
      resolvePaseoToolPolicy(provider, daemonConfigStore.get().providers),
    resolveWorkspaceProjectResourceApproval: async (workspaceId, cwd) => {
      const workspace = await workspaceRegistry.get(workspaceId);
      return (
        workspace !== null &&
        workspace.archivedAt === null &&
        workspace.untrustedSource === undefined &&
        createRealpathAwarePathMatcher(workspace.cwd)(cwd)
      );
    },
    logger,
  });
  ottoViews.setAuthoring(
    createViewAuthoring({
      host: ottoViews,
      agents: agentManager,
      storage: agentStorage,
      providers: providerSnapshotManager,
      workspaces: workspaceRegistry,
      logger,
      policy: createRetainedToolPolicy("knowledge", config.paseoHome, () =>
        daemonConfigStore.get(),
      ),
    }),
  ); // OTTO(architectural-views): caller-selected normal provider and permissions.
  ottoContextUsage = contextUsageHost({
    hostId: serverId,
    agents: agentManager,
    providerOwner: (id, method) => pluginRuntime.ottoProviderOwner(id, method),
    invoke: (id, method, input) => pluginRuntime.invokePluginRpc(id, method, input),
  }); // OTTO(context-usage): inspection cannot load or resume a chat.
  ottoContext = new ContextManagementService({
    hasDirtyFile: (file) => ottoEditor.hasDirtyFile(file), // OTTO(refine)
    profileBrief: (id, cwd) => profileMemory.previewBrief(id, cwd), // OTTO(profile-memory)
    hostId: serverId,
    home: config.paseoHome,
    workspaces: workspaceRegistry,
    agents: contextAgents(agentManager, agentStorage), // OTTO(context-management): sanitized live/persisted projection, never resumes sessions.
    nativeInspection: nativeContextInspector({
      providers: () => daemonConfigStore.get().providers ?? {},
      sessionEnvironment: (id) => agentManager.usageSession(id)?.env,
    }), // OTTO(context-management): no provider launch; only discovery path fields leave the adapter.
    providerOwner: (id) => pluginRuntime.ottoProviderOwner(id),
    invoke: (id, method, input) => pluginRuntime.invokePluginRpc(id, method, input),
    generation: (selection) =>
      createContextTextGeneration(
        {
          providerOwner: (id) => pluginRuntime.ottoProviderOwner(id),
          native: createNativeContextGeneration(() =>
            providerSnapshotManager.getAgentManagerProviderState(),
          ), // OTTO(context-generation)
          invoke: (id, method, input) => pluginRuntime.invokePluginRpc(id, method, input),
          candidates: (cwd) =>
            resolveStructuredGenerationProviders({
              cwd,
              providerSnapshotManager,
              daemonConfig: metadataRoster(daemonConfigStore.get()),
            }),
        },
        selection,
      ), // OTTO(context-compaction): API/Brain providers cannot expose tools or create a chat here.
  }); // OTTO(context-management): no reads, watches or writes during registration.
  knowledgeGeneration.initialize({
    logger,
    agentManager,
    providerSnapshotManager,
    readDaemonConfig: () => metadataRoster(daemonConfigStore.get()),
  }); // OTTO(knowledge): wire only after both sides of the host/agent dependency exist.
  const runningAgentCwdById = new Map<string, string>();
  const unsubscribeRunningAgentInvalidation = agentManager.subscribe((event) => {
    if (event.type === "agent_removed") {
      const previousCwd = runningAgentCwdById.get(event.agentId);
      runningAgentCwdById.delete(event.agentId);
      if (previousCwd) {
        workspaceGitService.markUnwatchedStateStale(previousCwd);
      }
      return;
    }
    if (event.type !== "agent_state" || event.agent.internal) {
      return;
    }
    const previousCwd = runningAgentCwdById.get(event.agent.id);
    if (event.agent.lifecycle === "running") {
      runningAgentCwdById.set(event.agent.id, event.agent.cwd);
      return;
    }
    if (previousCwd) {
      runningAgentCwdById.delete(event.agent.id);
      workspaceGitService.markUnwatchedStateStale(previousCwd);
    }
  });
  const syncPluginProviders = () => {
    agentManager.updateProviderRegistry(
      providerSnapshotManager.replacePluginProviders(pluginRuntime.getProviderRegistrations()),
    );
  };
  const unsubscribePluginProviders =
    pluginRuntime.subscribeProviderRegistrations(syncPluginProviders);
  const unsubscribeObservedUsage = agentManager.onUsageObserved((agentId, observation) =>
    pluginRuntime.observeUsage(agentId, observation),
  );

  const detachAgentStoragePersistence = attachAgentStoragePersistence(
    logger,
    agentManager,
    agentStorage,
  );
  await agentStorage.initialize();
  // OTTO(project-recovery): finish interrupted metadata writes before ordinary bootstrap or reconciliation.
  ottoProjectRecovery = createProjectRecovery({
    home: config.paseoHome,
    hostId: serverId,
    projects: projectRegistry,
    workspaces: workspaceRegistry,
    agents: agentStorage,
    prepare: (ids, run) => agentManager.withProjectRelocation(ids, run),
    publish: (workspaceIds) =>
      fanOutReconciledWorkspaceUpdates({
        sessions: wsServer?.listSessions() ?? [],
        workspaceIds,
        logger,
      }),
    onPublicationError: (err) => logger.warn({ err }, "Could not publish reconnected project"),
  });
  await ottoProjectRecovery.recover();
  const restartRecovery = createRestartRecovery({
    storage: agentStorage,
    settings: () => ({
      enabled: daemonConfigStore.get().resumeOnStartup === true,
      prompt: daemonConfigStore.get().resumePrompt ?? "Resume working.",
    }),
    eligible: async (record) =>
      !record.workspaceId || !(await workspaceRegistry?.get(record.workspaceId))?.archivedAt,
    dispatch: (agentId, prompt) => {
      if (!wsServer) throw new Error("Daemon is not accepting agent messages");
      return sendPromptToAgent({
        agentMessages: wsServer.agentMessages,
        agentId,
        prompt,
        agentManager,
        agentStorage,
        logger,
        unarchive: false,
        resumesTurn: true,
      });
    },
    report: (agentId, err) => logger.error({ agentId, err }, "Agent restart recovery failed"),
  });
  await restartRecovery.prepareStartup();
  logger.info({ elapsed: elapsed() }, "Agent storage initialized");
  await bootstrapWorkspaceRegistries({
    serverId,
    paseoHome: config.paseoHome,
    agentStorage,
    projectRegistry,
    workspaceRegistry,
    workspaceGitService,
    logger,
  });
  await workspaceLabelService.initialize();
  logger.info({ elapsed: elapsed() }, "Workspace registries bootstrapped");
  // OTTO(workflows): no ordinary chat subscriptions, provider launches or history scans.
  ottoWorkflows = createWorkflowComposition({
    onStarted: () => ottoActivity.increment("runsOrchestrated"),
    home: config.paseoHome,
    hostId: serverId,
    hostLabel: serverId,
    logger,
    metadata: projectRegistry.ottoMetadata,
    workspaces: { get: (id) => workspaceRegistry!.get(id) },
    agents: agentManager,
    storage: agentStorage,
    providers: providerSnapshotManager,
    readConfig: () => daemonConfigStore.get(),
  });
  await ottoWorkflows.initialize();
  const teardownArchivedWorkspaceRuntime = (workspaceId: string): void => {
    void releaseArchivedEditorWorkspace(ottoEditor, workspaceRegistry, workspaceId).catch((error) =>
      logger.warn({ err: error, workspaceId }, "Archived editor cleanup failed"),
    ); // OTTO(editor)
    void closeWorkspaceServiceTunnels(tunnelManager, workspaceId);
    scriptRuntimeStore.removeForWorkspace(workspaceId);
    releaseWorkspaceServicePortPlan(workspaceId);
  };
  const workspaceReconciliation = new WorkspaceReconciliationService({
    serverId,
    paseoHome: config.paseoHome,
    projectRegistry,
    workspaceRegistry,
    logger,
    workspaceGitService,
    onProjectUpdate: (update) => wsServer?.publishProjectUpdate(update),
    onWorkspaceArchived: teardownArchivedWorkspaceRuntime,
    onWorkspacesChanged: async (workspaceIds) => {
      await fanOutReconciledWorkspaceUpdates({
        sessions: wsServer?.listSessions() ?? [],
        workspaceIds,
        logger,
      });
    },
  });
  await workspaceReconciliation.start();
  // OTTO(project-recovery): retain Paseo's automatic same-path recovery.
  const stopProjectObservation = observeProjectRoots(projectRegistry, (project) =>
    wsServer?.publishProjectUpdate({ kind: "upsert", project }),
  ).start((err) => logger.warn({ err }, "Could not check project availability"));
  void workspaceReconciliation.reconcileNow().catch((error) => {
    logger.warn({ err: error }, "Initial workspace reconciliation failed");
  });
  const checkoutDiffManager = new CheckoutDiffManager({
    logger,
    paseoHome: config.paseoHome,
    workspaceGitService,
    workspaceRuntimeStore,
  });
  const archiveWorkspaceRecordExternal = async (
    workspaceId: string,
    context?: WorkspaceArchiveContext,
    archivedAt?: string,
  ) => {
    const existingWorkspace = await archivePersistedWorkspaceRecord({
      workspaceId,
      workspaceRegistry,
      context,
      archivedAt,
    });
    if (!existingWorkspace || existingWorkspace.archivedAt) return;
    teardownArchivedWorkspaceRuntime(workspaceId);
  };
  // external path→workspace adapter, not ownership: archive-by-path requests that
  // arrive with a worktree path and no workspaceId (old clients / CLI).
  const findWorkspaceIdForCwdExternal = async (cwd: string): Promise<string | null> => {
    // Explicit archive administration must prefer an archived exact match to an active ancestor.
    return resolveWorkspaceIdForPath(cwd, await workspaceRegistry.listAll());
  };
  const ensureWorkspaceForCreateExternal = async (
    cwd: string,
    firstAgentContext?: FirstAgentContext,
    context?: { background?: boolean; callerWorkspaceId?: string },
  ): Promise<string> => {
    const workspace = await workspaceProvisioning.createWorkspaceForDirectory(
      cwd,
      resolveFirstAgentPromptTitle(firstAgentContext),
      undefined,
      context,
    );
    if (firstAgentContext) {
      workspaceAutoName.scheduleForDirectory({
        workspaceId: workspace.workspaceId,
        cwd: workspace.cwd,
        firstAgentContext,
      });
    }
    return workspace.workspaceId;
  };
  const listActiveWorkspacesExternal = async (): Promise<ActiveWorkspaceRef[]> => {
    const workspaces = await workspaceRegistry.listActive();
    return workspaces
      .filter((workspace) => !workspace.archivedAt)
      .map((workspace) => ({
        workspaceId: workspace.workspaceId,
        cwd: workspace.cwd,
        kind: workspace.kind,
        worktreeRoot: workspace.worktreeRoot,
        isPaseoOwnedWorktree: workspace.isPaseoOwnedWorktree,
        isPaseoOwnedDirectory: workspace.isPaseoOwnedDirectory,
        mainRepoRoot: workspace.mainRepoRoot,
        worktreeManagerPluginId: workspace.worktreeManagerPluginId,
        untrustedSource: workspace.untrustedSource,
      }));
  };
  const markWorkspaceArchiving = (workspaceIds: Iterable<string>, archivingAt: string) =>
    workspaceArchiveOperations.markArchiving(workspaceIds, archivingAt);
  const clearWorkspaceArchiving = (workspaceIds: Iterable<string>) =>
    workspaceArchiveOperations.clearArchiving(workspaceIds);
  const emitWorkspaceUpdatesExternal = async (workspaceIds: Iterable<string>) => {
    await wsServer?.publishWorkspaceUpdates(workspaceIds);
  };
  // OTTO(workspace-lifecycle): reuse the canonical registries, checkout ownership and broadcasts.
  ottoFileHistory = fileHistoryHost({ serverId: () => serverId, workspaces: workspaceRegistry }); // OTTO(file-history)
  ottoWorkspaceLifecycle = createOttoWorkspaceLifecycle({
    serverId: () => serverId,
    paseoHome: config.paseoHome,
    worktreesRoot: config.worktreesRoot,
    workspaceRegistry,
    projectRegistry,
    workspaceGitService,
    workspaceProvisioning,
    agentManager,
    publish: emitWorkspaceUpdatesExternal,
    recovered: async (workspace) => {
      await Promise.all(
        (wsServer?.listSessions() ?? []).map((session) =>
          session.refreshRecoveredWorkspaceForExternalMutation(workspace),
        ),
      );
    },
    releaseAuthoring: (input) =>
      releaseMovedViewAuthor({
        ...input,
        hostId: serverId,
        views: ottoViews,
        workspaces: workspaceRegistry,
      }),
  });
  const ensureWorkspaceForCreateAndBroadcastExternal = async (
    cwd: string,
    firstAgentContext?: FirstAgentContext,
    context?: { background?: boolean; callerWorkspaceId?: string },
  ): Promise<string> => {
    const workspaceId = await ensureWorkspaceForCreateExternal(cwd, firstAgentContext, context);
    await emitWorkspaceUpdatesExternal([workspaceId]);
    return workspaceId;
  };
  const emitWorkspaceUpdateForCwdExternal = async (cwd: string) => {
    const workspaceIds = workspaceIdsOnCheckout(await workspaceRegistry.listActive(), cwd);
    await emitWorkspaceUpdatesExternal(workspaceIds);
  };
  const emitExternalSessionMessage = (message: SessionOutboundMessage) => {
    wsServer?.broadcast(wrapSessionMessage(message));
  };
  const workspaceAutoName = new WorkspaceAutoName({
    agentManager,
    workspaceRegistry,
    workspaceGitService,
    projectConfigStore,
    providerSnapshotManager,
    readDaemonConfig: () => metadataRoster(daemonConfigStore.get()),
    gitMutation: createGitMutationService({
      workspaceGitService,
      logger,
    }),
    emitWorkspaceUpdateForCwd: emitWorkspaceUpdateForCwdExternal,
    emitWorkspaceUpdateForWorkspaceId: async (workspaceId) => {
      await emitWorkspaceUpdatesExternal([workspaceId]);
    },
    logger,
  });

  // Every daemon and session archive caller builds its WorkspaceArchive here, so plugin
  // `workspace.archive.before` checks apply to the app, CLI, MCP, schedules and auto-archive alike.
  const pluginWorkspaceArchiveCheck = createPluginWorkspaceArchiveCheck({
    plugins: pluginRuntime,
    getWorkspace: (workspaceIdToCheck) => workspaceRegistry.get(workspaceIdToCheck),
  });
  const workspaceArchiveFactory: WorkspaceArchiveFactory = (archiveDeps) =>
    createWorkspaceArchive(archiveDeps, { extraChecks: [pluginWorkspaceArchiveCheck] });
  const buildDaemonWorkspaceArchiveDependencies = (
    overrides: Partial<ArchiveDependencies> = {},
  ): ArchiveDependencies => ({
    lifecycle: pluginRuntime,
    paseoHome: config.paseoHome,
    paseoWorktreesBaseRoot: config.worktreesRoot,
    worktreeManagers: pluginRuntime,
    workspaceArchiveOperations,
    github,
    workspaceGitService,
    projectConfigStore,
    agentManager,
    agentStorage,
    findWorkspaceIdForCwd: findWorkspaceIdForCwdExternal,
    listActiveWorkspaces: listActiveWorkspacesExternal,
    getWorkspace: (workspaceIdToGet) => workspaceRegistry.get(workspaceIdToGet),
    archiveWorkspaceRecord: (workspaceIdToArchive, archivedAt) =>
      archiveWorkspaceRecordExternal(workspaceIdToArchive, undefined, archivedAt),
    emitWorkspaceUpdatesForWorkspaceIds: emitWorkspaceUpdatesExternal,
    markWorkspaceArchiving,
    clearWorkspaceArchiving,
    killTerminalsForWorkspace: (workspaceIdToKill) =>
      killTerminalsForWorkspace(
        { terminalManager, sessionLogger: overrides.sessionLogger ?? logger },
        workspaceIdToKill,
      ),
    stopWorkspaceSetup: (workspaceIdToStop) => workspaceSetupRuntime.stop(workspaceIdToStop),
    assertWorkspaceAutomationAllowed: (guardedWorkspaceId) =>
      assertWorkspaceAutomationAllowedForWorkspace(workspaceRegistry, guardedWorkspaceId),
    isCheckoutUntrusted: (checkoutPath) => isCheckoutUntrusted(workspaceRegistry, checkoutPath),
    sessionLogger: logger,
    ...overrides,
  });
  const createDaemonWorkspaceArchive = (
    overrides?: Partial<ArchiveDependencies>,
  ): WorkspaceArchive =>
    workspaceArchiveFactory(buildDaemonWorkspaceArchiveDependencies(overrides));

  setupAutoArchiveOnMerge({
    lifecycle: pluginRuntime,
    paseoHome: config.paseoHome,
    paseoWorktreesBaseRoot: config.worktreesRoot,
    worktreeManagers: pluginRuntime,
    workspaceArchiveOperations,
    daemonConfigStore,
    workspaceGitService,
    projectConfigStore,
    github,
    agentManager,
    agentStorage,
    terminalManager,
    logger,
    findWorkspaceIdForCwd: findWorkspaceIdForCwdExternal,
    getWorkspace: (workspaceId) => workspaceRegistry.get(workspaceId),
    assertWorkspaceAutomationAllowed: (guardedWorkspaceId) =>
      assertWorkspaceAutomationAllowedForWorkspace(workspaceRegistry, guardedWorkspaceId),
    isCheckoutUntrusted: (checkoutPath) => isCheckoutUntrusted(workspaceRegistry, checkoutPath),
    listActiveWorkspaces: listActiveWorkspacesExternal,
    getAutoArchivedChangeRequestUrl: async (workspaceId) =>
      (await workspaceRegistry.get(workspaceId))?.autoArchivedChangeRequestUrl ?? null,
    archiveWorkspaceRecord: archiveWorkspaceRecordExternal,
    markWorkspaceArchiving,
    clearWorkspaceArchiving,
    emitWorkspaceUpdatesForWorkspaceIds: emitWorkspaceUpdatesExternal,
    createWorkspaceArchive: createDaemonWorkspaceArchive,
  });

  const createPaseoWorktreeForTools = async (
    input: Parameters<typeof createPaseoWorktreeWorkflow>[1],
  ) => {
    return createPaseoWorktreeWorkflow(
      {
        lifecycle: pluginRuntime,
        paseoHome: config.paseoHome,
        worktreesRoot: config.worktreesRoot,
        createPaseoWorktree: async (workflowInput) => {
          return createRegisteredPaseoWorktree(workflowInput, {
            lifecycle: pluginRuntime,
            worktreeManagers: pluginRuntime,
            github,
            workspaceGitService,
            workspaceProvisioning,
          });
        },
        warmWorkspaceGitData: async (workspace) => {
          await Promise.all(
            wsServer
              ?.listSessions()
              .map((session) => session.warmWorkspaceGitDataForWorkspace(workspace)) ?? [],
          );
        },
        autoNameWorkspaceBranchForFirstAgent: (autoNameInput) =>
          workspaceAutoName.scheduleForWorktree(autoNameInput),
        emitWorkspaceUpdateForWorkspaceId: async (workspaceId) => {
          await emitWorkspaceUpdatesExternal([workspaceId]);
        },
        cacheWorkspaceSetupSnapshot: () => {},
        startWorkspaceSetup: (workspaceId, operation) =>
          workspaceSetupRuntime.start(workspaceId, operation),
        assertWorkspaceAutomationAllowed: (guardedWorkspaceId) =>
          assertWorkspaceAutomationAllowedForWorkspace(workspaceRegistry, guardedWorkspaceId),
        emit: emitExternalSessionMessage,
        sessionLogger: logger,
        terminalManager,
        scriptRuntimeStore,
        projectConfigStore,
        getDaemonTcpPort: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.port : null),
        getDaemonTcpHost: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.host : null),
        onScriptsChanged: null,
      },
      input,
    );
  };

  const createAgentCommandDependencies: CreateAgentCommandDependencies = {
    agentManager,
    // OTTO(suggested-tasks): the durable subscription owner is ready by the time user launches are served.
    get agentSubscriptions() {
      return agentSubscriptions;
    },
    agentStorage,
    logger,
    paseoHome: config.paseoHome,
    worktreesRoot: config.worktreesRoot,
    terminalManager,
    providerSnapshotManager,
    createPaseoWorktree: createPaseoWorktreeForTools,
    ensureWorkspaceForCreate: ensureWorkspaceForCreateAndBroadcastExternal,
  };
  const createAgent = (input: Parameters<typeof createAgentCommand>[1]) =>
    createAgentCommand(createAgentCommandDependencies, input);
  const archiveWorkspaceByIdExternal = async (
    workspaceId: string,
    requestId: string,
    options?: { actorAgentId?: string },
  ) => {
    const result = await createDaemonWorkspaceArchive().archive({
      scope: { kind: "workspace", workspaceId },
      ...(options?.actorAgentId ? { actorAgentId: options.actorAgentId } : {}),
      requestId,
    });
    if (result.status === "blocked") {
      throw new Error(formatArchiveWarningsSummary(result.warnings));
    }
    return result;
  };
  const hubAgentLifecycle = new CreateAgentLifecycleDispatch({
    paseoHome: config.paseoHome,
    worktreesRoot: config.worktreesRoot,
    agentManager,
    workspaceArchive: createDaemonWorkspaceArchive(),
    createPaseoWorktreeWorkflow: createPaseoWorktreeForTools,
    archiveAgentForClose: (agentId) =>
      archiveAgentCommand({ agentManager, agentStorage, logger }, agentId),
    emit: emitExternalSessionMessage,
    emitAgentRemove: async () => undefined,
    logger,
  });
  const hubRelationships = new HubRelationshipController({
    paseoHome: config.paseoHome,
    hostname: getHostName(),
    serverId,
    daemonKeyFingerprint: daemonKeyFingerprint(daemonKeyPair.publicKeyB64),
    logger,
    remote: dependencies.hubRelationshipRemote ?? new DirectHubRelationshipRemote(),
    clock: dependencies.hubRelationshipClock,
    retryPolicy: dependencies.hubRelationshipRetryPolicy,
    createDaemonId: dependencies.createHubDaemonId,
    attachSocket: async (socket, options) => {
      if (!wsServer) throw new Error("WebSocket server is not running");
      await wsServer.attachExternalSocket(
        socket,
        { transport: "hub", hubDaemonId: options.daemonId },
        {
          principalId: options.principalId,
          permissions: options.permissions,
          authMethod: "hub",
          hubExecutionAgents: options.agents,
        },
        options.sessionProtocol === "legacy"
          ? {
              type: "hello",
              clientId: `hub:${options.daemonId}`,
              clientType: "hub",
              protocolVersion: 1,
            }
          : undefined,
      );
    },
    updateAttachedPermissions: (principalId, permissions) => {
      if (!wsServer) throw new Error("WebSocket server is not running");
      wsServer.updatePrincipalPermissions(principalId, permissions);
    },
    createExecutionAgents: (daemonId) =>
      new DaemonExecutions({
        daemonId,
        agentManager,
        agentStorage,
        createAgent,
        interruptAgent: (agentId) => cancelAgentRunCommand({ agentManager, logger }, agentId),
        archiveWorkspace: archiveWorkspaceByIdExternal,
        cleanupFailedCreate: (input) =>
          hubAgentLifecycle.cleanupCreatedWorktreeAfterFailedAgentCreate(input),
      }),
  });

  const createScheduleLocalWorkspaceExternal = async (input: {
    cwd: string;
    firstAgentContext: FirstAgentContext;
  }) => {
    const workspace = await workspaceProvisioning.createWorkspaceForDirectory(
      input.cwd,
      resolveFirstAgentPromptTitle(input.firstAgentContext),
      undefined,
      { inheritWorktreeProject: true },
    );
    workspaceAutoName.scheduleForDirectory({
      workspaceId: workspace.workspaceId,
      cwd: workspace.cwd,
      firstAgentContext: input.firstAgentContext,
    });
    await emitWorkspaceUpdatesExternal([workspace.workspaceId]);
    return workspace;
  };
  const createSchedulePaseoWorktreeExternal = async (input: {
    cwd: string;
    firstAgentContext: FirstAgentContext;
  }) => {
    const result = await createPaseoWorktreeForTools({
      cwd: input.cwd,
      firstAgentContext: input.firstAgentContext,
    });
    await emitWorkspaceUpdatesExternal([result.workspace.workspaceId]);
    return result;
  };
  const archiveScheduleWorkspaceExternal = async (workspaceId: string) => {
    const result = await createDaemonWorkspaceArchive().archive({
      scope: { kind: "workspace", workspaceId },
      requestId: "schedule-run-finish",
    });
    if (result.status === "blocked") {
      logger.warn(
        { workspaceId, warnings: result.warnings },
        "Scheduled run workspace stayed active because archive checks returned warnings",
      );
    }
  };
  const scheduleNativePolicy = new ScheduleNativePolicy({
    resolveRole, // OTTO(schedule-profiles)
    home: config.paseoHome,
    hostId: serverId,
    hostLabel: serverId,
    metadata: projectRegistry.ottoMetadata,
    storage: agentStorage,
    workspaces: workspaceRegistry,
    providers: providerSnapshotManager,
  }); // OTTO(schedules): canonical provider and project preflight; no separate catalog or auth.
  const scheduleTargets = createScheduleComposition({
    home: config.paseoHome,
    hostId: serverId,
    hostLabel: serverId,
    metadata: projectRegistry.ottoMetadata,
    projects: () => projectRegistry!.list(),
    workflows: ottoWorkflows.schedules,
    artifacts: ottoArtifacts,
    generateData: createArtifactDataGeneration(artifactCompletion()),
    native: {
      manager: agentManager,
      validate: (schedule) => scheduleNativePolicy.validateStored(schedule),
      onLateError: (scheduleId, runId, error) =>
        logger.warn(
          { err: error, scheduleId, runId },
          "Native Schedule late cleanup needs inspection",
        ),
    },
  }); // OTTO(schedules): owners are ready before the original clock starts.
  const scheduleService = new ScheduleService({
    onRunStarted: () => ottoActivity.increment("schedulesExecuted"), // OTTO(activity)
    resolveRole, // OTTO(schedule-profiles)
    paseoHome: config.paseoHome,
    logger,
    agentManager,
    agentStorage,
    createAgent,
    createDirectoryWorkspace: createScheduleLocalWorkspaceExternal,
    createPaseoWorktreeWorkspace: createSchedulePaseoWorktreeExternal,
    archiveWorkspace: archiveScheduleWorkspaceExternal,
    store: scheduleTargets.registry, // OTTO(schedules): includes retained legacy and independently resolved project stores.
    otto: scheduleTargets.runtime, // OTTO(schedules): same claim/admission/settlement owner.
  });
  ottoSchedules = createScheduleApi({
    targets: scheduleTargets,
    scheduler: scheduleService,
    policy: scheduleNativePolicy,
    onSettlementError: (scheduleId, error) =>
      logger.error(
        { err: error, scheduleId },
        "Schedule settlement could not be persisted; inspect retained history",
      ),
  }); // OTTO(schedules): register real owners only; the target editor capability is added with UI acceptance.
  // Only occurrences before recovery count as downtime. Later slots wait for plugin startup.
  await scheduleService.recover();

  const changeRequestWatches = createChangeRequestWatches({
    router: createChangeRequestRouter({ forgeResolver }),
    backgroundWork: agentManager,
    paseoHome: config.paseoHome,
    logger,
    isActive: async (agentId) => {
      const record = await agentStorage.get(agentId);
      return record ? !record.archivedAt : Boolean(agentManager.getAgent(agentId));
    },
    messages: () => {
      if (!wsServer) throw new Error("Daemon is not accepting agent messages");
      return wsServer.agentMessages;
    },
    receipts: () => {
      if (!wsServer) throw new Error("Daemon is not accepting agent messages");
      return wsServer.messageReceipts;
    },
  });

  agentManager.setArchivedQueueBoundary({
    pendingIds: (agentId) => wsServer?.agentMessages.pendingMessageIds(agentId) ?? [],
    pendingSources: (agentId) => wsServer?.agentMessages.pendingMessageSources(agentId) ?? [],
    clearArchived: async (agentId, options) => {
      if (!wsServer) return { cleared: false, unclearedIds: [] };
      try {
        await wsServer.agentMessages.clearRecipient(agentId, "archived", options);
        return { cleared: true };
      } catch (err) {
        logger.warn({ err, agentId }, "Could not clear archived agent's queue");
        return {
          cleared: false,
          unclearedIds: wsServer.agentMessages.unclearedMessageIds(agentId),
        };
      }
    },
  });

  const agentSubscriptions = createAgentSubscriptions({
    store: createSqliteAgentSubscriptionStore(database),
    serverId,
    paseoHome: config.paseoHome,
    logger,
    messages: () => {
      if (!wsServer) throw new Error("Daemon is not accepting agent messages");
      return wsServer.agentMessages;
    },
    callerIsActive: async (agentId) => {
      const record = await agentStorage.get(agentId);
      return record ? !record.archivedAt : Boolean(agentManager.getAgent(agentId));
    },
    ...createSubscriptionObservation({
      agentManager,
      agentStorage,
      waitForResume: restartRecovery.waitForResume,
      serverId,
      logger,
      holdPermissionNotices: () => pluginRuntime.hasHook("agent.permission.before"),
      messages: () => {
        if (!wsServer) throw new Error("Daemon is not accepting agent messages");
        return wsServer.agentMessages;
      },
      hosts: () => {
        if (!wsServer) throw new Error("Daemon is not accepting host operations");
        return wsServer.toolHosts(OWNER_PERMISSIONS);
      },
    }),
  });

  agentManager.setAwaitedAgents(agentSubscriptions);
  agentManager.setAgentDetachedCallback(async (agentId) => {
    await agentSubscriptions
      .onAgentDetached(agentId)
      .catch((err) =>
        logger.warn({ err, agentId }, "Could not remove parent-bound subscriptions on detach"),
      );
  });

  agentManager.setAgentArchivedCallback(async (agentId, context) => {
    wsServer?.agentQueue.evict({ agentId });
    wsServer?.evictAgentNotificationState(agentId);
    await agentSubscriptions
      .onAgentClosed({
        agentId,
        reason: "archived",
        actorAgentId: context?.actorAgentId,
        title: context?.title,
        wasActive: context?.wasActive ?? false,
        hasQueuedMessageFrom: context?.hasQueuedMessageFrom,
      })
      .catch((err) =>
        logger.warn({ err, agentId }, "Could not update agent subscriptions on archive"),
      );
    await changeRequestWatches
      .archive(agentId)
      .catch((err) =>
        logger.warn({ err, agentId }, "Could not remove archived agent's change request watches"),
      );
    try {
      await scheduleService.completeForAgent(agentId);
    } catch (error) {
      logger.warn({ err: error, agentId }, "Failed to complete schedules for archived agent");
    }
  });
  logger.info({ elapsed: elapsed() }, "Schedule service recovered");
  logger.info({ elapsed: elapsed() }, "Loading persisted agent registry");
  // Startup loads persisted agent history once before restoring the registry.
  const persistedRecords = await agentStorage.listAll();
  logger.info(
    { elapsed: elapsed() },
    `Agent registry loaded (${persistedRecords.length} record${persistedRecords.length === 1 ? "" : "s"}); agents will initialize on demand`,
  );
  logger.info(
    "Voice mode configured for agent-scoped resume flow (no dedicated voice assistant provider)",
  );
  logger.info({ elapsed: elapsed() }, "Preparing voice and MCP runtime");

  /** A deleted agent's queue and subscriptions go with it, awaited before delete teardown releases its guard. */
  function connectAgentMessageLifecycle(
    agentMessages: AgentMessageDelivery,
    agentQueue: AgentQueueBackend,
    onAgentRemoved?: (agentId: string) => void,
  ): void {
    agentManager.setAgentRemovedCallback(async (agentId, context) => {
      await agentMessages
        .clearRecipient(
          agentId,
          "deleted",
          context?.title !== undefined ? { recipientTitle: context.title } : undefined,
        )
        .catch((err) => logger.warn({ err, agentId }, "Could not clear deleted agent's queue"));
      await agentSubscriptions
        .onAgentClosed({
          agentId,
          reason: "deleted",
          title: context?.title,
          wasActive: context?.wasActive ?? false,
          hasQueuedMessageFrom: context?.hasQueuedMessageFrom,
        })
        .catch((err) =>
          logger.warn({ err, agentId }, "Could not update agent subscriptions on delete"),
        );
      agentQueue.evict({ agentId });
      onAgentRemoved?.(agentId);
    });
    agentMessages.onWithdrawn(
      ({ recipientId, recipientTitle, id, reason, source, actorAgentId, alreadyAnnounced }) => {
        if (reason === "withdrawn" || alreadyAnnounced) return;
        return agentSubscriptions.onQueuedMessageDropped({
          recipientId,
          ...(recipientTitle !== undefined ? { title: recipientTitle } : {}),
          messageId: id,
          reason,
          source,
          actorAgentId,
        });
      },
    );
  }

  const idleRuntimeCleanup = createIdleRuntimeCleanup({
    enabled: daemonConfigStore.get().idleRuntimeCleanup !== false,
    runtimes: () => agentManager.getRuntimeCleanupCandidates(),
    isProtected: (agentId) =>
      agentSubscriptions.hasPendingForCaller(agentId) ||
      (wsServer?.agentMessages.hasPending(agentId) ?? false),
    logger,
  });

  const unsubscribeIdleRuntimeCleanup = connectIdleRuntimeCleanupConfig(
    daemonConfigStore,
    idleRuntimeCleanup,
  );

  const createAgentToolHostDependencies = (
    runtime: PaseoToolRuntimeContext,
  ): PaseoToolHostDependencies => ({
    onBackgroundTaskStarted: () => ottoActivity.increment("backgroundTasksInvoked"), // OTTO(activity)
    ottoWorkflows: ottoWorkflows?.tools(runtime.callerAgentId), // OTTO(workflows): caller-bound authority, shared app/CLI/MCP owner.
    callerPurpose: runtime.callerPurpose, // OTTO(chat-wait)
    chatToolPolicy: createRetainedToolPolicy("agents", config.paseoHome, () =>
      daemonConfigStore.get(),
    ), // OTTO(chat-wait)
    ottoSchedules: ottoSchedules ?? undefined, // OTTO(schedules): same owner as UI and CLI, never a parallel scheduler.
    scheduleToolPolicy: createRetainedToolPolicy("schedules", config.paseoHome, () =>
      daemonConfigStore.get(),
    ), // OTTO(schedules)
    ottoPreview: ottoPreview ?? undefined, // OTTO(preview)
    previewToolPolicy: createRetainedToolPolicy("preview", config.paseoHome, () =>
      daemonConfigStore.get(),
    ), // OTTO(preview)
    ottoKnowledge: ottoKnowledge ?? undefined, // OTTO(knowledge)
    ottoArtifacts: ottoArtifacts ?? undefined, // OTTO(artifacts)
    ottoViews: ottoViews ?? undefined, // OTTO(architectural-views)
    viewToolPolicy: createRetainedToolPolicy("knowledge", config.paseoHome, () =>
      daemonConfigStore.get(),
    ), // OTTO(architectural-views): preserve host/provider ceilings.
    artifactToolPolicy: createRetainedToolPolicy("artifacts", config.paseoHome, () =>
      daemonConfigStore.get(),
    ), // OTTO(artifacts)
    ottoMoveChat: ottoWorkspaceLifecycle?.move, // OTTO(workspace-lifecycle)
    workspaceMovePolicy: createRetainedToolPolicy("workspaces", config.paseoHome, () =>
      daemonConfigStore.get(),
    ),
    ottoKanban: ottoKanban ?? undefined, // OTTO(kanban): one host boundary for app and agent tools.
    kanbanToolPolicy: createRetainedKanbanToolPolicy(config.paseoHome, () =>
      daemonConfigStore.get(),
    ), // OTTO(kanban): live primary + retained ceilings, no startup reads or writes.
    changeRequestWatches,
    agentSubscriptions: () => agentSubscriptions,
    agentMessages: () => {
      if (!wsServer) throw new Error("Daemon is not accepting agent messages");
      return wsServer.agentMessages;
    },
    serverId,
    hosts: () => {
      if (!wsServer) throw new Error("Daemon is not accepting host operations");
      return wsServer.toolHosts(OWNER_PERMISSIONS);
    },
    agentManager,
    agentStorage,
    terminalManager,
    getDaemonTcpPort: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.port : null),
    scheduleService,
    providerSnapshotManager,
    daemonConfigStore,
    resolveTargetUsageReports: async (targets) => {
      if (daemonConfigStore.get().usage?.enabled === false) return targets.map(() => []);
      const scopes = targets.map((target) =>
        providerSnapshotManager.resolveTargetUsageScope(target).catch((err) => {
          logger.warn({ err, provider: target.provider }, "Failed to resolve target usage scope");
          return null;
        }),
      );
      return pluginRuntime.resolveTargetUsageReports(scopes, { maxWaitMs: 1500 });
    },
    github,
    workspaceGitService,
    projectConfigStore,
    worktreeManagers: pluginRuntime,
    workspaceArchiveOperations,
    createWorkspaceArchive: createDaemonWorkspaceArchive,
    assertWorkspaceAutomationAllowed: (guardedWorkspaceId) =>
      assertWorkspaceAutomationAllowedForWorkspace(workspaceRegistry, guardedWorkspaceId),
    isCheckoutUntrusted: (checkoutPath) => isCheckoutUntrusted(workspaceRegistry, checkoutPath),
    findWorkspaceIdForCwd: findWorkspaceIdForCwdExternal,
    listActiveWorkspaces: listActiveWorkspacesExternal,
    archiveWorkspaceRecord: (workspaceId, archivedAt) =>
      archiveWorkspaceRecordExternal(workspaceId, undefined, archivedAt),
    lifecycle: pluginRuntime,
    emitWorkspaceUpdatesForWorkspaceIds: emitWorkspaceUpdatesExternal,
    workspaceRegistry,
    projectRegistry,
    workspaceRuntimeStore,
    getArchivingAt: (workspaceId) => workspaceArchiveOperations.getArchivingAt(workspaceId),
    createDirectoryWorkspace: async (cwd, title, projectId, context) => {
      const workspace = await workspaceProvisioning.createWorkspaceForDirectory(
        cwd,
        title,
        projectId,
        context,
      );
      await emitWorkspaceUpdatesExternal([workspace.workspaceId]);
      return workspace;
    },
    createManagedDirectoryWorkspace: async (input) => {
      const workspace = await workspaceProvisioning.createWorkspaceForManagedDirectory(input);
      await emitWorkspaceUpdatesExternal([workspace.workspaceId]);
      return workspace;
    },
    workspaceScripts: createWorkspaceScriptsService({
      scriptRuntimeStore,
      terminalManager,
      tunnelManager,
      projectConfigStore,
      workspaceRegistry,
      workspaceRuntimeStore,
      getDaemonTcpHost: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.host : null),
      resolveScriptHealth: (workspaceId, scriptName) =>
        scriptHealthMonitor.getHealthForScript(workspaceId, scriptName),
      logger,
      emit: (message) => wsServer?.broadcast(wrapSessionMessage(message)),
      publishStatusUpdate: (message) => wsServer?.publishScriptStatusUpdate(message),
      spawnWorkspaceScript,
      assertAutomationAllowed: (workspaceId) =>
        assertWorkspaceAutomationAllowedForWorkspace(workspaceRegistry, workspaceId),
      getGlobalServicePorts: () => daemonConfigStore.readServicePorts(),
    }),
    markWorkspaceArchiving,
    clearWorkspaceArchiving,
    ensureWorkspaceForCreate: createAgentCommandDependencies.ensureWorkspaceForCreate,
    createPaseoWorktree: createAgentCommandDependencies.createPaseoWorktree,
    toolsConfig: getCurrentToolsConfig(),
    browserToolsEnabled: browserToolsPolicy.isEnabled(),
    browserToolsBroker,
    paseoToolPolicy:
      runtime.paseoToolPolicy ??
      (runtime.callerAgentId ? agentManager.getPaseoToolPolicy(runtime.callerAgentId) : undefined),
    paseoHome: config.paseoHome,
    worktreesRoot: config.worktreesRoot,
    callerAgentId: runtime.callerAgentId,
    enableVoiceTools: runtime.enableVoiceTools,
    voiceOnly: runtime.voiceOnly,
    resolveSpeakHandler: (agentId) => wsServer?.resolveVoiceSpeakHandler(agentId) ?? null,
    resolveCallerContext: (agentId) => wsServer?.resolveVoiceCallerContext(agentId) ?? null,
    logger,
  });
  // OTTO(connectors): both native tool loops and CLI MCP use the same prepared
  // catalog. Unbound control-plane/voice/generation contexts receive no connectors.
  const prepareAgentToolDependencies = async (runtime: PaseoToolRuntimeContext) => {
    const toolHost = createAgentToolHostDependencies(runtime);
    const caller = runtime.callerAgentId ? agentManager.getAgent(runtime.callerAgentId) : null;
    const enabled =
      daemonConfigStore.get().mcp.enabled !== false &&
      daemonConfigStore.get().mcp.injectIntoAgents !== false &&
      toolHost.paseoToolPolicy?.enabled !== false;
    const ottoConnectorTools = await prepareConnectorTools({
      host: ottoIntegrations!.connectors,
      runtime,
      cwd: runtime.callerCwd ?? caller?.cwd,
      enabled,
    });
    return { ...toolHost, ottoConnectorTools };
  };
  const createAgentToolCatalog = async (runtime: PaseoToolRuntimeContext) =>
    createPaseoToolCatalog(await prepareAgentToolDependencies(runtime));
  const getCurrentToolsConfig = () => resolveDaemonToolsFromMutableConfig(daemonConfigStore.get());
  const mcpServer = new PaseoMcpServer({
    database,
    config: {
      read: () => daemonConfigStore.readMcpServer(),
      update: (change) => daemonConfigStore.updateMcpServer(change),
    },
    getDaemonAddress: () =>
      boundListenTarget?.type === "tcp"
        ? { host: boundListenTarget.host, port: boundListenTarget.port }
        : null,
    tunnels: tunnelManager,
    createMcpServer: (permissions) =>
      createPaseoMcpServer(
        createPaseoToolCatalog({
          ...createAgentToolHostDependencies({}),
          toolsConfig: undefined,
          allowedPermissions: new Set(permissions),
          hosts: () => {
            if (!wsServer) throw new Error("Daemon is not accepting host operations");
            return wsServer.toolHosts(permissions);
          },
        }),
        { name: "otto", version: daemonVersion },
      ),
    logger: logger.child({ module: "mcp-server" }),
  });
  mcpServerRoutes = mcpServer.routes;
  let mcpEnabled = config.mcpEnabled ?? true;
  const setAgentProviderToolsEnabled = (enabled: boolean) => {
    agentProviderRuntime.setPaseoToolCatalogFactory(
      enabled ? () => createPaseoAgentToolManifest(createAgentToolHostDependencies({})) : null,
    );
  };
  agentManager.setPaseoToolCatalogFactory(createAgentToolCatalog);
  const initialTools = getCurrentToolsConfig();
  const initialInject = mcpEnabled && initialTools.enabled;
  agentManager.setPaseoToolsEnabled(initialInject);
  setAgentProviderToolsEnabled(initialInject);

  {
    const agentMcpRoute = "/_internal/mcp/agents";

    // Stateless serving: createMcpHandler builds a fresh server per request and
    // serves both protocol eras — modern 2026-07-28 (per-request envelope) and
    // 2025-era clients through its stateless legacy fallback. No per-session
    // state is retained between requests, matching the previous
    // `sessionIdGenerator: undefined` transport.
    const createAgentMcpSession = async (
      callerAgentId?: string,
      options?: { voiceOnly?: boolean },
    ) => {
      if (callerAgentId && !options?.voiceOnly) {
        await agentManager.refreshPluginTools(callerAgentId);
      }
      const agentMcpServer = await createAgentMcpServer(
        await prepareAgentToolDependencies({
          callerAgentId,
          paseoToolPolicy: callerAgentId
            ? agentManager.getPaseoToolPolicy(callerAgentId)
            : undefined,
          voiceOnly: options?.voiceOnly,
        }),
      );

      const handler = createMcpHandler(() => agentMcpServer, {
        legacy: "stateless",
        onerror: (err: Error) => {
          logger.error({ err }, "Agent MCP transport error");
        },
      });
      return { handler };
    };

    const parseQueryCallerAgentId = (raw: unknown): string | undefined => {
      if (typeof raw === "string") return raw;
      if (Array.isArray(raw)) {
        const strings = raw.filter((value): value is string => typeof value === "string");
        if (strings.length === 0) return undefined;
        return new Set(strings).size === 1 ? strings[0] : strings.join(",");
      }
      return undefined;
    };

    const runAgentMcpRequest = async (
      req: express.Request,
      res: express.Response,
    ): Promise<void> => {
      // Authenticate before inspecting endpoint enablement or voice state so
      // unauthenticated requests cannot probe daemon state or drop credentials
      // to become owner callers.
      const caller = await resolveAgentMcpCaller({
        authorizationHeader: req.header("authorization"),
        queryCallerAgentId: parseQueryCallerAgentId(req.query.callerAgentId),
        resolveAgentToken: (token) => agentMcpTokens.resolve(token),
        localIpc: isOwnerSocket(req.socket),
        passwordHash: passwordStore.getPasswordHash(),
        verifyPassword: (token) => passwordStore.verify(token),
      });
      if (caller.kind === "unauthorized") {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }
      if (caller.kind === "forbidden") {
        res.status(403).json({ error: caller.reason });
        return;
      }
      if (caller.kind === "throttled") {
        res.status(429).json({ error: "Too many authentication attempts" });
        return;
      }
      if (caller.kind === "agent" && !agentManager.isAgentMcpCallerActive(caller.agentId)) {
        res.status(401).json({ error: "Unauthorized" });
        return;
      }

      const callerAgentId = caller.kind === "agent" ? caller.agentId : caller.callerAgentId;
      const voiceActive = Boolean(callerAgentId && hasActiveVoiceTools(callerAgentId));
      const isActiveLoopbackVoiceRequest =
        voiceActive && isLoopbackRemoteAddress(req.socket.remoteAddress);
      if (!mcpEnabled && !isActiveLoopbackVoiceRequest) {
        res.status(404).json({ error: "Agent MCP endpoint disabled" });
        return;
      }
      if (config.mcpDebug) {
        logger.debug(
          {
            method: req.method,
            url: req.originalUrl,
            sessionId: req.header("mcp-session-id"),
            authorization: req.header("authorization") ? MCP_DEBUG_SECRET : undefined,
            body: describeMcpDebugPayload(req.body),
          },
          "Agent MCP request",
        );
      }
      try {
        // Stateless: GET (standalone SSE) and DELETE (session termination) have no
        // meaning without sessions. The MCP client tolerates 405 on the GET stream
        // and never issues a DELETE because it is never handed a session id.
        if (req.method !== "POST") {
          res.status(405).json({
            jsonrpc: "2.0",
            error: {
              code: -32000,
              message: "Method not allowed",
            },
            id: null,
          });
          return;
        }
        const policy = callerAgentId ? agentManager.getPaseoToolPolicy(callerAgentId) : undefined;
        const generalPaseoToolsEnabled =
          mcpEnabled && agentManager.isPaseoToolsEnabled() && isPaseoToolPolicyEnabled(policy);
        const voiceOnly = voiceActive && !generalPaseoToolsEnabled;
        const { handler } = await createAgentMcpSession(callerAgentId, { voiceOnly });
        try {
          // express.json() already consumed the stream, so hand the parsed body over.
          await toNodeHandler(handler)(
            req as unknown as IncomingMessage,
            res as unknown as ServerResponse,
            req.body,
          );
        } finally {
          await handler.close();
        }
      } catch (err) {
        logger.error({ err }, "Failed to handle Agent MCP request");
        if (!res.headersSent) {
          res.status(500).json({
            jsonrpc: "2.0",
            error: {
              code: -32603,
              message: "Internal MCP server error",
            },
            id: null,
          });
        }
      }
    };

    const handleAgentMcpRequest: express.RequestHandler = (req, res) => {
      void runAgentMcpRequest(req, res);
    };

    app.post(agentMcpRoute, handleAgentMcpRequest);
    app.get(agentMcpRoute, handleAgentMcpRequest);
    app.delete(agentMcpRoute, handleAgentMcpRequest);
    logger.info({ route: agentMcpRoute, enabled: mcpEnabled }, "Agent MCP route mounted");

    loopbackAgentEndpoint = createLoopbackAgentEndpoint({
      handleAgentMcpRequest,
      handleTerminalActivityRequest,
    });
  }
  // OTTO(speech): one runtime, shared by the Otto controls and the session host.
  if (speechService instanceof ManagedSpeechRuntime)
    ottoSpeech = SpeechHost.forDaemon(config, serverId, speechService, logger);

  logger.info({ elapsed: elapsed() }, "Bootstrap complete, ready to start listening");

  // OTTO(daemon): normal shutdown quiesces schedules and workflows before the
  // final agent flush. Failed starts must release them here instead.
  const closeOttoServices = async (startupFailed: boolean) => {
    await ottoBrain.close(); // OTTO(brain-host)
    await ottoEditor.close(); // OTTO(editor): language servers and observation waits share the daemon lifetime.
    await ottoKnowledge?.close(); // OTTO(knowledge)
    if (startupFailed) await ottoSchedules?.close(); // OTTO(schedules)
    await ottoArtifacts?.close(); // OTTO(artifacts)
    await ottoViews?.close(); // OTTO(architectural-views)
    if (startupFailed) await ottoWorkflows?.close(); // OTTO(workflows)
    await ottoKanban?.close(); // OTTO(kanban)
    await ottoIntegrations?.close(); // OTTO(bitbucket,connectors)
    await ottoHostBrowser
      ?.close()
      .catch((error) => logger.error({ err: error }, "Host Browser cleanup failed")); // OTTO(browser-host)
    await previewManager
      ?.close()
      .catch((error) =>
        logger.error(
          { err: error },
          "Preview process cleanup failed; some owned children may remain",
        ),
      ); // OTTO(preview): report ownership uncertainty while continuing daemon cleanup.
  };

  const start = async () => {
    let mainStarted = false;
    try {
      let machineKindTimeout: ReturnType<typeof setTimeout> | null = null;
      await Promise.race([
        hostMachineKindReady,
        new Promise<void>((resolve) => {
          machineKindTimeout = setTimeout(resolve, 150);
          machineKindTimeout.unref();
        }),
      ]).finally(() => {
        if (machineKindTimeout) clearTimeout(machineKindTimeout);
      });
      const startOwner = dependencies.startOwnerListener ?? startOwnerListener;
      const ownerIsSoleListener =
        listenTarget.type === "socket" && isUnixOwnerEndpoint(config.paseoHome, listenTarget.path);
      try {
        ownerListener = await startOwner(config.paseoHome, httpServer);
      } catch (error) {
        if (ownerIsSoleListener) {
          throw error;
        }
        logger.warn(
          { err: error },
          "Failed to start local owner IPC listener; continuing without local owner IPC",
        );
        ownerListener = null;
      }
      if (!ownerListener && ownerIsSoleListener) {
        throw new Error(
          "Local owner IPC listener is unavailable and no network listener is configured",
        );
      }

      const sharedEndpoint =
        listenTarget.type === "socket" &&
        ownerListener !== null &&
        path.resolve(listenTarget.path) === path.resolve(ownerListener.endpoint);
      if (listenTarget.type === "socket" && !sharedEndpoint) {
        await removeStaleUnixSocket(listenTarget.path);
      }
      // Start main HTTP server
      await new Promise<void>((resolve, reject) => {
        const onError = (err: Error) => {
          httpServer.off("listening", onListening);
          reject(err);
        };
        const onListening = () => {
          httpServer.off("error", onError);
          mainStarted = true;
          const logAndResolve = async () => {
            boundListenTarget = resolveBoundListenTarget(listenTarget, httpServer);
            if (!loopbackAgentEndpoint) {
              throw new Error("Loopback agent endpoint was not initialized");
            }
            const startedAgentEndpoint = await loopbackAgentEndpoint.start(boundListenTarget);
            if (startedAgentEndpoint.dedicated) {
              logger.info(
                {
                  host: startedAgentEndpoint.target.host,
                  port: startedAgentEndpoint.target.port,
                  elapsed: elapsed(),
                },
                `Internal loopback agent endpoint listening on http://${startedAgentEndpoint.target.host}:${startedAgentEndpoint.target.port}`,
              );
            }
            const mcpBaseUrl = loopbackAgentEndpoint.getMcpBaseUrl();
            agentManager.setMcpBaseUrl(mcpBaseUrl);
            const syncAgentToolsState = () => {
              const currentTools = getCurrentToolsConfig();
              const inject = mcpEnabled && currentTools.enabled;
              agentManager.setPaseoToolsEnabled(inject);
              setAgentProviderToolsEnabled(inject);
            };
            syncAgentToolsState();
            daemonConfigStore.onFieldChange("mcp.enabled", (value) => {
              mcpEnabled = value !== false;
              syncAgentToolsState();
            });
            daemonConfigStore.onFieldChange("tools", () => {
              syncAgentToolsState();
            });
            // COMPAT(legacyToolsConfig): added in v0.18.2, keep older config watchers in sync.
            daemonConfigStore.onFieldChange("mcp.injectIntoAgents", () => {
              syncAgentToolsState();
            });
            daemonConfigStore.onFieldChange("browserTools.enabled", () => {
              syncAgentToolsState();
            });
            daemonConfigStore.onFieldChange("appendSystemPrompt", (value) => {
              agentManager.setAppendSystemPrompt(typeof value === "string" ? value : "");
            });
            const relayEnabled = config.relayEnabled ?? true;
            const relayEndpoint = config.relayEndpoint ?? "relay.paseo.sh:443";
            const relayPublicEndpoint = config.relayPublicEndpoint ?? relayEndpoint;
            const relayUseTls = config.relayUseTls ?? relayEndpoint === "relay.paseo.sh:443";
            const relayPublicUseTls = config.relayPublicUseTls ?? relayUseTls;
            if (boundListenTarget.type === "tcp") {
              logger.info(
                {
                  host: boundListenTarget.host,
                  port: boundListenTarget.port,
                  authRequired: !!config.auth?.password,
                  elapsed: elapsed(),
                },
                `Server listening on http://${boundListenTarget.host}:${boundListenTarget.port}`,
              );
            } else {
              logger.info(
                {
                  path: boundListenTarget.path,
                  authRequired: !!config.auth?.password,
                  elapsed: elapsed(),
                },
                `Server listening on ${boundListenTarget.path}`,
              );
            }
            if (config.auth?.password) {
              logger.info("Daemon password authentication enabled");
            }

            wsServer = new VoiceAssistantWebSocketServer(
              httpServer,
              logger,
              serverId,
              agentManager,
              agentStorage,
              downloadTokenStore,
              config.paseoHome,
              daemonConfigStore,
              mcpBaseUrl,
              {
                getAllowedOrigins: () => allowedOrigins,
                getHostnames: () => configuredHostnames,
                daemonStatusRpc: dependencies.serverFeatureOverrides?.daemonStatusRpc,
                relayConfig: dependencies.serverFeatureOverrides?.relayConfig,
                startPaused: true,
                workspaceFileObserver,
                projectConfigStore,
              },
              workspaceAutoName,
              workspaceRuntimeStore,
              daemonAuth,
              speechService,
              terminalManager,
              {
                finalTimeoutMs: config.dictationFinalTimeoutMs,
              },
              daemonVersion,
              (intent) => {
                try {
                  config.onLifecycleIntent?.(intent);
                } catch (error) {
                  logger.error({ err: error, intent }, "Failed to handle daemon lifecycle intent");
                }
              },
              projectRegistry,
              workspaceRegistry,
              scheduleService,
              checkoutDiffManager,
              scriptRuntimeStore,
              undefined,
              () => (boundListenTarget?.type === "tcp" ? boundListenTarget.port : null),
              () => (boundListenTarget?.type === "tcp" ? boundListenTarget.host : null),
              (workspaceId, scriptName) =>
                scriptHealthMonitor.getHealthForScript(workspaceId, scriptName),
              workspaceGitService,
              github,
              config.pushNotificationSender,
              providerSnapshotManager,
              {
                listen: formatListenTarget(boundListenTarget ?? listenTarget),
                getListenStatus: listeners.refreshStatus,
                isTailscaleEndpoint: listeners.isTailscaleEndpoint,
                setTailscaleEnabled: (enabled, localEndpoint, confirmed) =>
                  daemonConfigStore.setTailscaleEnabled(enabled, localEndpoint, confirmed),
                worktreesRoot: config.worktreesRoot,
                get appBaseUrl() {
                  return appBaseUrl;
                },
                desktopManaged: config.desktopManaged === true,
                getRelayConfig: () => ({
                  ...(relayRuntime?.getConfig() ?? {
                    enabled: daemonConfigStore.get().relay?.enabled ?? relayEnabled,
                    endpoint: relayEndpoint,
                    publicEndpoint: relayPublicEndpoint,
                    useTls: relayUseTls,
                    publicUseTls: relayPublicUseTls,
                  }),
                  requireProtectedSecurity:
                    daemonConfigStore.get().relay?.requireProtectedSecurity !== false,
                }),
              },
              browserToolsBroker,
              hubRelationships,
              workspaceSetupRuntime,
              pluginRuntime,
              orchestrationSkills,
              workspaceLabelService,
              workspaceArchiveOperations,
              config.pushNotifications,
              tunnelManager,
              agentMessageQueueStore,
              mcpServer,
              workspaceArchiveFactory,
              projectIconStore,
            );
            pluginRuntime.bindPaseoSessionHost(wsServer);
            await pluginRuntime.start();
            // OTTO(brain-startup): saved enable+autostart applies once at daemon startup,
            // only for a running built-in. Reads/saves and Remote mode never start a host.
            if (pluginRuntime.catalog().some((plugin) => plugin.id === "otto-brain")) {
              void ottoBrain.applyStartupIntent().catch(() => {
                logger.warn(
                  "Saved Brain startup failed; open Brain settings to start it explicitly",
                );
              });
            }
            // Scheduled runs open agents, so dispatch waits until plugins have started.
            await scheduleService.start();
            providerSnapshotManager.settlePluginProviders();
            connectAgentMessageLifecycle(wsServer.agentMessages, wsServer.agentQueue, (agentId) =>
              wsServer?.evictAgentNotificationState(agentId),
            );
            // Queues are restored before anything can prompt an agent or observe it as finished.
            await wsServer.agentMessages.start({
              waitForResume: (agentId) =>
                restartRecovery.waitForResume(agentId, new AbortController().signal),
            });
            restartRecovery.resumePending();
            // Restore PR watches before subscriptions evaluate whether targets have settled.
            await changeRequestWatches.start();
            await agentSubscriptions.start();
            await mcpServer.start().catch((error) => {
              logger.error({ err: error }, "MCP Server failed to start");
            });
            await listeners.apply(config.listen);
            wsServer.beginAcceptingConnections();
            const relaySecurityLogger = logger.child({ module: "relay-security" });
            relayRuntime = createRelayRuntime({
              config: {
                enabled: relayEnabled,
                endpoint: relayEndpoint,
                publicEndpoint: relayPublicEndpoint,
                useTls: relayUseTls,
                publicUseTls: relayPublicUseTls,
              },
              logger,
              attachSocket: (ws, metadata) =>
                admitSecuredRelaySocket(
                  ws,
                  {
                    daemonKeyPair: daemonKeyPair.keyPair,
                    logger: relaySecurityLogger,
                    requireProtectedMode: () =>
                      daemonConfigStore.get().relay?.requireProtectedSecurity !== false,
                  },
                  async (secured) => {
                    if (!wsServer) throw new Error("WebSocket server is not ready");
                    await wsServer.attachExternalSocket(secured.socket, {
                      ...metadata,
                      transport: "relay",
                      securityMode: secured.securityMode,
                    });
                  },
                ),
              serverId,
            });
            daemonConfigStore.onFieldChange("relay.enabled", (value) => {
              relayRuntime?.setEnabled(value === true);
            });
            await hubRelationships.start();
          };

          logAndResolve().then(resolve, reject);
        };
        if (sharedEndpoint) {
          onListening();
          return;
        }
        httpServer.once("error", onError);
        httpServer.once("listening", onListening);

        if (listenTarget.type === "tcp") {
          httpServer.listen(listenTarget.port, listenTarget.host);
        } else {
          httpServer.listen(listenTarget.path);
        }
      });

      // Start speech service after listening so synchronous Sherpa native
      // model loading doesn't block the server from accepting connections.
      speechService.start();
      scriptHealthMonitor.start();
    } catch (error) {
      await scheduleService.stop().catch(() => undefined);
      agentMcpTokens.clear();
      await ownerListener?.close().catch(() => undefined);
      ownerListener = null;
      unsubscribePluginProviders();
      unsubscribeServiceTunnelStatus();
      await mcpServer.stop().catch(() => undefined);
      await tunnelManager.closeAll().catch(() => undefined);
      unsubscribeObservedUsage();
      unsubscribeRunningAgentInvalidation();
      runningAgentCwdById.clear();
      await pluginRuntime.stopAllPlugins().catch(() => undefined);
      ottoSpeech?.close(); // OTTO(speech)
      await closeOttoServices(true);
      await agentProviderRuntime.shutdown().catch(() => undefined);
      await listeners.stop();
      await loopbackAgentEndpoint?.stop().catch(() => undefined);
      if (mainStarted) {
        httpServer.closeAllConnections();
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
      await wsServer?.agentMessages.close().catch(() => undefined);
      projectConfigStore.dispose();
      workspaceFileObserver.dispose();
      try {
        await timeline.close();
        database.close();
      } finally {
        await releaseProcessLauncher().catch(() => undefined);
      }
      throw error;
    }
  };

  const stop = async (options?: { keepTerminals?: boolean }) => {
    try {
      const keepTerminals = options?.keepTerminals === true;
      let terminalShutdownError: unknown = null;
      agentMcpTokens.clear();
      // Stop tracking plugin provider registrations before anything tears plugins
      // down, so plugin shutdown cannot withdraw a provider from under an agent
      // that is still open. Plugins themselves are stopped once every session
      // they serve has been closed, further down.
      unsubscribePluginProviders();
      unsubscribeObservedUsage();
      unsubscribeRunningAgentInvalidation();
      runningAgentCwdById.clear();
      unsubscribeServiceTunnelStatus();
      // Stop outside apps before agents close, so no tool call starts work mid-shutdown.
      await mcpServer
        .stop()
        .catch((error) => logger.warn({ err: error }, "Failed to stop MCP Server"));
      await hubRelationships.stop();
      stopProjectObservation(); // OTTO(project-recovery)
      workspaceReconciliation.dispose();
      scriptHealthMonitor.stop();
      unsubscribeIdleRuntimeCleanup();
      await idleRuntimeCleanup.close();
      // Freeze both ingress and registration before taking the agent closure snapshot.
      wsServer?.prepareForShutdown();
      await changeRequestWatches.close();
      await agentSubscriptions.close();
      // Queued messages stay saved. Only a dispatch already in flight is given time to commit.
      await withTimeout({
        promise: wsServer?.agentMessages.close() ?? Promise.resolve(),
        timeoutMs: AGENT_CLOSE_TIMEOUT_MS,
        label: "finish agent message dispatches",
      }).catch((error) =>
        logger.warn({ err: error }, "Agent message dispatches did not finish before shutdown"),
      );
      await ottoSchedules?.close(); // OTTO(schedules): no API admission survives shutdown; owning jobs are stopped below.
      await scheduleService
        .stop()
        .catch((error) => logger.warn({ err: error }, "Schedule cleanup failed")); // OTTO(schedules): stop the clock and revoke publication before target/provider teardown.
      await ottoWorkflows?.close(); // OTTO(workflows): close only owned runs before Paseo takes its agent shutdown snapshot.
      agentManager.prepareForShutdown();
      await restartRecovery.captureRunningAgents();
      await closeAllAgents(logger, agentManager);
      await withTimeout({
        promise: pluginRuntime.drainEvents(),
        timeoutMs: AGENT_CLOSE_TIMEOUT_MS,
        label: "drain plugin lifecycle events",
      }).catch((error) => logger.warn({ err: error }, "Plugin lifecycle events did not finish"));
      let shutdownFlushTimedOut = false;
      await withTimeout({
        promise: agentManager.flushForShutdown(),
        timeoutMs: AGENT_CLOSE_TIMEOUT_MS,
        label: "flush agent shutdown tasks",
      }).catch((error) => {
        shutdownFlushTimedOut = true;
        logger.warn({ err: error }, "Agent shutdown tasks did not finish before provider shutdown");
      });
      detachAgentStoragePersistence();
      await agentStorage.flush().catch(() => undefined);
      await agentProviderRuntime.shutdown();
      if (shutdownFlushTimedOut) {
        await withTimeout({
          promise: agentManager.flushForShutdown(),
          timeoutMs: AGENT_CLOSE_TIMEOUT_MS,
          label: "flush agent shutdown tasks after provider shutdown",
        }).catch((error) =>
          logger.warn(
            { err: error },
            "Agent shutdown tasks did not finish after provider shutdown",
          ),
        );
        await agentStorage.flush().catch(() => undefined);
      }
      await withTimeout({
        promise: tunnelManager.closeAll(),
        timeoutMs: AGENT_CLOSE_TIMEOUT_MS,
        label: "close active tunnels",
      }).catch((error) => logger.warn({ err: error }, "Failed to close active tunnels"));
      await ottoActivity.flush().catch(
        (error: unknown) => logger.warn({ err: error }, "Failed to flush Otto activity"), // OTTO(activity)
      );
      await ottoChatSearch.close().catch((error: unknown) => {
        // OTTO(chat-search)
        logger.warn({ err: error }, "Chat search shutdown did not finish");
      });
      await pluginRuntime.stopAllPlugins();
      await closeOttoServices(false);

      try {
        if (keepTerminals) {
          await terminalManager.detach();
          logger.info("Terminals left running for the next daemon");
        } else {
          await terminalManager.closeTerminals();
        }
      } catch (error) {
        // Finish the rest of the shutdown, then report it: the supervisor and `daemon stop`
        // retry the cleanup from the record the reaper kept.
        terminalShutdownError = error;
        logger.error({ err: error }, "Terminal shutdown failed");
      }
      ottoSpeech?.close(); // OTTO(speech)
      await speechService.stop();
      await relayRuntime?.stop().catch(() => undefined);
      await listeners.stop();
      if (wsServer) {
        await wsServer.close();
      }
      forgeResolver.dispose();
      await loopbackAgentEndpoint?.stop();
      // Force-drop remaining sockets so httpServer.close() resolves promptly.
      // We've already closed wsServer (which sent ws-layer close frames) and
      // stopped every other service, so anything still attached is a TCP
      // socket whose higher-level shutdown hasn't fully released it (e.g.
      // upgraded WS sockets in the closing handshake, or HTTP keep-alive
      // sockets in CLOSE_WAIT). closeIdleConnections() does not catch
      // upgraded sockets, so we use closeAllConnections() here.
      httpServer.closeAllConnections();
      await new Promise<void>((resolve) => {
        httpServer.close(() => resolve());
      });
      await ownerListener?.close();
      ownerListener = null;
      if (terminalShutdownError) {
        throw terminalShutdownError;
      }
    } finally {
      await ownerListener?.close().catch(() => undefined);
      ownerListener = null;
      projectConfigStore.dispose();
      workspaceFileObserver.dispose();
      // A failed shutdown step must not leave paseo.db open or leak the launcher lease.
      try {
        await timeline.close();
        database.close();
      } finally {
        await releaseProcessLauncher().catch(() => undefined);
      }
    }
  };

  return {
    config,
    agentManager,
    agentStorage,
    terminalManager,
    tunnelManager,
    scriptRuntimeStore,
    browserToolsBroker,
    start,
    stop,
    getListenTarget: () => boundListenTarget,
    getOwnerEndpoint: () => ownerListener?.endpoint,
    getServerId: () => serverId,
  };
}

/**
 * Closing an agent asks its provider to close the session and waits for the
 * answer. A provider that never answers must not hold the daemon open, so a
 * close that outlives this deadline is abandoned; `agentProviderRuntime`
 * shutdown runs next and rejects the request that was still pending.
 */
const AGENT_CLOSE_TIMEOUT_MS = 5_000;

async function closeAllAgents(logger: Logger, agentManager: AgentManager): Promise<void> {
  const agents = agentManager.listAgents({ includeInternal: true });
  await Promise.all(
    agents.map(async (agent) => {
      try {
        await withTimeout({
          promise: agentManager.closeAgent(agent.id),
          timeoutMs: AGENT_CLOSE_TIMEOUT_MS,
          label: `close agent ${agent.id}`,
        });
      } catch (err) {
        logger.error({ err, agentId: agent.id }, "Failed to close agent");
      }
    }),
  );
}

export function connectIdleRuntimeCleanupConfig(
  store: DaemonConfigStore,
  cleanup: Pick<ReturnType<typeof createIdleRuntimeCleanup>, "setEnabled">,
): () => void {
  cleanup.setEnabled(store.get().idleRuntimeCleanup !== false);
  return store.onFieldChange("idleRuntimeCleanup", (value) => cleanup.setEnabled(value !== false));
}
