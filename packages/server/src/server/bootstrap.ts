import { initialRoster } from "@getpaseo/protocol/otto/starter-roster"; // OTTO(agent-teams)
import { activityPluginId } from "@getpaseo/protocol/otto/activity"; // OTTO(activity)
import { ActivityStore } from "./otto/activity/store.js"; // OTTO(activity)
import { metadataRoster } from "./otto/agent-profiles/author.js"; // OTTO(agent-teams)
import {
  OTTO_APP_BASE_URL,
  OTTO_PASEO_BASE_VERSION,
  OTTO_URL_SCHEME,
} from "@getpaseo/protocol/otto/identity";
import type { PluginRegistries } from "@getpaseo/protocol/plugin-registry";
import { describeHookWorkspace } from "./plugins/lifecycle/index.js";
import express from "express";
import { createServer as createHTTPServer, type IncomingMessage, type ServerResponse } from "http";
import { constants, existsSync, unlinkSync } from "fs";
import { open, stat } from "fs/promises"; // OTTO(history): retain existing timeline files at startup.
import { randomUUID } from "node:crypto";
import { createNativeHostBrowser } from "./otto/browser/host/native.js"; // OTTO(browser-host): lazy page/runtime ownership.
import { OTTO_BROWSER_HOST_ID } from "./otto/browser/host/service.js"; // OTTO(browser-host)
import { getHostName } from "./host-name.js";
import path from "node:path";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { Logger } from "pino";
import { z } from "zod";
import { createBranchChangeRouteHandler } from "./script-route-branch-handler.js";

export type ListenTarget =
  | { type: "tcp"; host: string; port: number }
  | { type: "socket"; path: string }
  | { type: "pipe"; path: string };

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

// Matches a Windows drive-letter path like C:\ or D:\
const WINDOWS_DRIVE_RE = /^[A-Za-z]:\\/;

export function parseListenString(listen: string): ListenTarget {
  // 1. Windows named pipes: \\.\pipe\... or pipe://...
  if (listen.startsWith("\\\\.\\pipe\\") || listen.startsWith("pipe://")) {
    return {
      type: "pipe",
      path: listen.startsWith("pipe://") ? listen.slice("pipe://".length) : listen,
    };
  }
  // 2. Explicit unix:// prefix
  if (listen.startsWith("unix://")) {
    return { type: "socket", path: listen.slice(7) };
  }
  // 3. Reject Windows absolute drive paths — they are not Unix sockets
  if (WINDOWS_DRIVE_RE.test(listen)) {
    throw new Error(`Invalid listen string (Windows path is not a valid listen target): ${listen}`);
  }
  // 4. POSIX absolute path (/ or ~) — Unix socket
  if (listen.startsWith("/") || listen.startsWith("~")) {
    return { type: "socket", path: listen };
  }
  // 5. Pure numeric — TCP port on 127.0.0.1
  const trimmed = listen.trim();
  if (/^\d+$/.test(trimmed)) {
    const port = parseInt(trimmed, 10);
    return { type: "tcp", host: "127.0.0.1", port };
  }
  // 6. host:port — TCP
  if (listen.includes(":")) {
    const lastColonIdx = listen.lastIndexOf(":");
    const host = listen.slice(0, lastColonIdx);
    const portStr = listen.slice(lastColonIdx + 1);
    const parsedPort = parseInt(portStr, 10);
    if (!Number.isFinite(parsedPort)) {
      throw new Error(`Invalid port in listen string: ${listen}`);
    }
    const cleanHost = host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
    return { type: "tcp", host: cleanHost || "127.0.0.1", port: parsedPort };
  }
  throw new Error(`Invalid listen string: ${listen}`);
}

export function formatListenTarget(listenTarget: ListenTarget | null): string | null {
  if (!listenTarget) {
    return null;
  }
  if (listenTarget.type === "tcp") {
    return `${formatHostForHttpUrl(listenTarget.host)}:${listenTarget.port}`;
  }
  return listenTarget.path;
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

import { VoiceAssistantWebSocketServer } from "./websocket-server.js";
import { WorkspaceSetupRuntime } from "./workspace-setup-runtime.js";
import { createWorkspaceLabelService } from "./workspace-labels/index.js";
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
import { AgentManager } from "./agent/agent-manager.js";
import { AgentStorage } from "./agent/agent-storage.js";
import { ChatSearchService } from "./otto/history/search/service.js"; // OTTO(chat-search)
import { createOfflineHistoryReader } from "./otto/history/search/offline-history.js"; // OTTO(chat-search)
import { stopObservedSubagent } from "./otto/observed-subagents/host.js"; // OTTO(observed-subagents)
import { dispatchSuggestion } from "./otto/suggested-tasks/host.js"; // OTTO(suggested-tasks)
import { listSearchChats } from "./otto/history/search/host.js"; // OTTO(chat-search)
import { attachAgentStoragePersistence } from "./persistence-hooks.js";
import { createAgentMcpServer } from "./agent/mcp-server.js";
import {
  createPaseoToolCatalog,
  type PaseoToolHostDependencies,
} from "./agent/tools/paseo-tools.js";
import type { PaseoToolRuntimeContext } from "./agent/tools/types.js";
import { createAgentProviderRuntime } from "./agent/provider-runtime.js";
import { bootstrapWorkspaceRegistries } from "./workspace-registry-bootstrap.js";
import { WorkspaceReconciliationService } from "./workspace-reconciliation-service.js";
import {
  FileBackedProjectRegistry,
  FileBackedWorkspaceRegistry,
  type WorkspaceArchiveContext,
} from "./workspace-registry.js";
import { CheckoutDiffManager } from "./checkout-diff-manager.js";
import { ScheduleService } from "./schedule/service.js";
import { DaemonConfigStore, type MutableDaemonConfig } from "./daemon-config-store.js";
import { createOrchestrationSkills } from "./orchestration-skills/index.js";
import { resolveConfigFromPersisted, type CliConfigOverrides } from "./config.js";
import { resolvePaseoToolPolicy } from "./agent/paseo-tool-policy.js";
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
  archiveByScope,
  archivePersistedWorkspaceRecord,
  killTerminalsForWorkspace,
  type ActiveWorkspaceRef,
} from "./workspace-archive-service.js";
import { setupAutoArchiveOnMerge } from "./auto-archive-on-merge/index.js";
import { wrapSessionMessage, type SessionOutboundMessage } from "./messages.js";
import type { TerminalManager } from "../terminal/terminal-manager.js";
import { createConfiguredTerminalManager } from "../terminal/terminal-manager-factory.js";
import { applyTerminalAgentHookSetting } from "../terminal/agent-hooks/terminal-agent-hook-setting.js";
import { loadOrCreateDaemonKeyPair } from "./daemon-keypair.js";
import { createRelayRuntime, type RelayRuntime } from "./relay-runtime.js";
import type { PushNotificationSender } from "./push/index.js";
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
import { loadPersistedConfig, type PersistedConfig } from "./persisted-config.js";
import { createServiceProxySubsystem, type ServiceProxySubsystem } from "./service-proxy.js";
import { releaseWorkspaceServicePortPlan } from "./workspace-service-port-registry.js";
import { ScriptHealthMonitor } from "./script-health-monitor.js";
import { createScriptStatusEmitter } from "./script-status-projection.js";
import { WorkspaceScriptRuntimeStore } from "./workspace-script-runtime-store.js";
import { createWorkspaceScriptsService } from "./session/workspace-scripts/workspace-scripts-service.js";
import { assertWorkspaceAutomationAllowedForWorkspace } from "./workspace-automation-gate.js";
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
  isAgentMcpRequestAuthorized,
  type DaemonAuthConfig,
} from "./auth.js";
import { deleteLocalCredential, writeLocalCredential } from "./local-credential.js";
import { createWebUiMiddleware } from "./web-ui.js";
import { WorkspaceAutoName } from "./workspace-auto-name.js";
import { createGitMutationService } from "./session/git-mutation/git-mutation-service.js";
import { workspaceIdsOnCheckout } from "./workspace-directory.js";
import { configureGitProcessPolicy } from "../utils/run-git-command.js";
import { resolveGitProcessPolicy } from "../utils/git-process-scheduler.js";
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
import { BuiltinPluginLoader } from "./plugins/builtin/index.js";
import { ManagedPluginSources } from "./plugins/managed-source.js";

const MCP_DEBUG_BATCH_LIMIT = 10;
const MCP_DEBUG_SECRET = "[redacted]";
const DOWNLOAD_OPEN_FLAGS =
  process.platform === "win32" ? constants.O_RDONLY : constants.O_RDONLY | constants.O_NOFOLLOW;

function formatHostForHttpUrl(host: string): string {
  return host.includes(":") && !host.startsWith("[") ? `[${host}]` : host;
}

function resolveAgentMcpClientHost(host: string): string {
  if (host === "0.0.0.0") {
    return "127.0.0.1";
  }
  if (host === "::" || host === "[::]") {
    return "::1";
  }
  return host;
}

function createAgentMcpBaseUrl(listenTarget: ListenTarget | null): string | null {
  if (!listenTarget || listenTarget.type !== "tcp") {
    return null;
  }
  const host = resolveAgentMcpClientHost(listenTarget.host);
  return new URL(
    "/mcp/agents",
    `http://${formatHostForHttpUrl(host)}:${listenTarget.port}`,
  ).toString();
}

function createTerminalActivityUrl(listenTarget: ListenTarget | null): string | null {
  if (!listenTarget || listenTarget.type !== "tcp") {
    return null;
  }
  const host = resolveAgentMcpClientHost(listenTarget.host);
  return new URL(
    "/api/terminal-activity",
    `http://${formatHostForHttpUrl(host)}:${listenTarget.port}`,
  ).toString();
}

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

const LOOPBACK_REMOTE_ADDRESSES = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

function isLoopbackRemoteAddress(remoteAddress: string | undefined): boolean {
  return remoteAddress !== undefined && LOOPBACK_REMOTE_ADDRESSES.has(remoteAddress);
}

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
  dictation: string;
  voice: string;
}

export interface PaseoSpeechConfig {
  providers: RequestedSpeechProviders;
  sttLanguages?: PaseoSpeechSttLanguages;
  local?: PaseoLocalSpeechConfig;
}

export type DaemonLifecycleIntent =
  | {
      type: "shutdown";
      clientId: string;
      requestId: string;
      reason: string;
    }
  | {
      type: "restart";
      clientId: string;
      requestId: string;
      reason: string;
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
  mcpEnabled?: boolean;
  mcpInjectIntoAgents?: boolean;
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
  staticDir: string;
  mcpDebug: boolean;
  isDev?: boolean;
  agentClients: Partial<Record<AgentProvider, AgentClient>>;
  agentStoragePath: string;
  relayEnabled?: boolean;
  relayEnabledMutable?: boolean;
  relayEndpoint?: string;
  relayPublicEndpoint?: string;
  relayUseTls?: boolean;
  relayPublicUseTls?: boolean;
  serviceProxy?: {
    publicBaseUrl: string | null;
    standaloneListen: string | null;
  };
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
  providerCatalogRefreshTimeoutMs?: number;
  metadataGeneration?: {
    providers?: Array<{
      provider: string;
      model?: string;
      thinkingOptionId?: string;
    }>;
  };
  providerOverrides?: Record<string, ProviderOverride>;
  log?: PersistedConfig["log"];
  onLifecycleIntent?: (intent: DaemonLifecycleIntent) => void;
  pushNotificationSender?: PushNotificationSender;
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
  serviceProxy: ServiceProxySubsystem;
  scriptRuntimeStore: WorkspaceScriptRuntimeStore;
  browserToolsBroker: BrowserToolsBroker;
  start(): Promise<void>;
  stop(): Promise<void>;
  getListenTarget(): ListenTarget | null;
  getServerId(): string;
}

export interface PaseoDaemonDependencies {
  // OTTO(paseo-version): versioned compatibility hosts inject the plugin API separately.
  pluginApiVersion?: string;
  builtinPlugins?: BuiltinPluginLoader;
  hubRelationshipRemote?: HubRelationshipRemote;
  hubRelationshipClock?: HubRelationshipClock;
  hubRelationshipRetryPolicy?: HubRelationshipRetryPolicy;
  createHubDaemonId?: () => string;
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

function createInitialMutableDaemonConfig(config: PaseoDaemonConfig): MutableDaemonConfig {
  const providers = config.providerOverrides ?? {};

  const initialConfig: MutableDaemonConfig = {
    relay: { enabled: config.relayEnabled ?? true },
    mcp: {
      enabled: config.mcpEnabled ?? true,
      injectIntoAgents: config.mcpInjectIntoAgents ?? true,
    },
    ...(config.hostnames !== undefined ? { hostnames: config.hostnames } : {}),
    cors: { allowedOrigins: config.corsAllowedOrigins },
    trustedProxies: config.trustedProxies ?? ["loopback"],
    git: config.git ?? resolveGitProcessPolicy({ env: process.env }),
    app: { baseUrl: config.appBaseUrl ?? OTTO_APP_BASE_URL /* OTTO(identity) */ },
    ...(config.providerCatalogRefreshTimeoutMs !== undefined
      ? { catalogRefreshTimeoutMs: config.providerCatalogRefreshTimeoutMs }
      : {}),
    browserTools: { enabled: config.browserToolsEnabled ?? false },
    providers,
    metadataGeneration: {
      ...config.metadataGeneration,
      providers: config.metadataGeneration?.providers ?? [],
    },
    autoArchiveAfterMerge: config.autoArchiveAfterMerge ?? false,
    enableTerminalAgentHooks: config.enableTerminalAgentHooks ?? false,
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
  configureGitProcessPolicy(config.git ?? resolveGitProcessPolicy({ env: process.env }));
  const logger = rootLogger.child({ module: "bootstrap" });
  // OTTO(history): keep historical Otto timeline files on upgrade, even when this daemon does not use them.
  const bootstrapStart = performance.now();
  const elapsed = () => `${(performance.now() - bootstrapStart).toFixed(0)}ms`;
  const daemonVersion = config.daemonVersion ?? resolveDaemonVersion(import.meta.url);
  const initialMutableConfig = createInitialMutableDaemonConfig(config);
  const daemonConfigStore = new DaemonConfigStore(config.paseoHome, initialMutableConfig, logger, {
    relayEnabledMutable: config.relayEnabledMutable ?? true,
    startupPersisted: config.configReload?.startupPersisted,
    reloadSource: {
      resolve: (persisted) => {
        const reloaded = resolveConfigFromPersisted(config.paseoHome, persisted, {
          env: config.configReload?.env ?? process.env,
          cli: config.configReload?.cli,
          relayEnabledFallback: config.configReload?.relayEnabledFallback,
        });
        return {
          mutable: createInitialMutableDaemonConfig(reloaded),
          overrideControlledPaths: reloaded.configReload?.overrideControlledPaths ?? [],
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
  const pluginRuntime: PluginService = new PluginService(
    logger,
    daemonConfigStore,
    dependencies.pluginApiVersion ?? OTTO_PASEO_BASE_VERSION,
    {
      usageAgents: {
        hasAgent: (id) => agentManager.getAgent(id) !== null,
        usageSession: (id) => agentManager.usageSession(id),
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
          await workspaceRegistry.list(),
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

  const staticDir = config.staticDir;
  const downloadTokenTtlMs = config.downloadTokenTtlMs ?? 60000;

  const downloadTokenStore = new DownloadTokenStore({
    ttlMs: downloadTokenTtlMs,
  });

  // Capability token authenticating the daemon's own agents to the loopback
  // Agent MCP endpoint (/mcp/agents). Random per daemon run, injected only into
  // local agent configs and the daemon's own MCP client — never sent to remote
  // clients — so it cannot be replayed off-box. This lets the injected MCP
  // authenticate even when the daemon password is set via the app (hash only,
  // no plaintext available). Mirrors the /api/files/download capability-token
  // pattern.
  const agentMcpAuthToken = randomUUID();

  const listenTarget = parseListenString(config.listen);

  const app = express();
  app.set("trust proxy", resolveExpressTrustProxySetting(config));
  daemonConfigStore.onFieldChange("trustedProxies", (value) => {
    app.set("trust proxy", value ?? ["loopback"]);
  });
  let boundListenTarget: ListenTarget | null = null;
  let workspaceRegistry: FileBackedWorkspaceRegistry | null = null;
  const terminalManager = createConfiguredTerminalManager({
    getTerminalActivityUrl: () => createTerminalActivityUrl(boundListenTarget),
    getOttoPreferences: () => ottoTerminal.store.read().preferences, // OTTO(terminal): snapshot only when creating a new PTY.
  });
  applyTerminalAgentHookSetting({ store: daemonConfigStore, logger });

  const serviceProxyPublicBaseUrl = config.serviceProxy?.publicBaseUrl
    ? config.serviceProxy.publicBaseUrl
    : null;
  const serviceProxy = createServiceProxySubsystem({
    logger,
    publicBaseUrl: serviceProxyPublicBaseUrl,
  });
  const scriptRuntimeStore = new WorkspaceScriptRuntimeStore();
  const workspaceSetupRuntime = new WorkspaceSetupRuntime();
  let configuredHostnames = config.hostnames ?? config.allowedHosts;
  let appBaseUrl = config.appBaseUrl ?? OTTO_APP_BASE_URL /* OTTO(identity) */;
  daemonConfigStore.onFieldChange("hostnames", (value) => {
    configuredHostnames = value as HostnamesConfig | undefined;
  });
  daemonConfigStore.onFieldChange("app.baseUrl", (value) => {
    appBaseUrl = typeof value === "string" ? value : OTTO_APP_BASE_URL /* OTTO(identity) */;
  });
  let wsServer: VoiceAssistantWebSocketServer | null = null;
  let serviceProxyListenTarget: ListenTarget | null = null;
  const scriptHealthMonitor = new ScriptHealthMonitor({
    serviceProxy,
    onChange: createScriptStatusEmitter({
      sessions: () =>
        wsServer?.listSessions().map((session) => ({
          emit: (message) => session.emitServerMessage(message),
        })) ?? [],
      serviceProxy,
      runtimeStore: scriptRuntimeStore,
      daemonPort: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.port : null),
      resolveWorkspaceDirectory: async (workspaceId) =>
        (await workspaceRegistry?.get(workspaceId))?.cwd ?? null,
      logger,
      serviceProxyPublicBaseUrl,
    }),
  });
  const handleBranchChange = createBranchChangeRouteHandler({
    serviceProxy,
    onRoutesChanged: (workspaceId) => {
      scriptHealthMonitor.invalidateWorkspace(workspaceId);
    },
    logger,
  });

  // Service proxy classifies service hosts before daemon auth/route fallthrough.
  // Registered service hosts proxy directly; known service namespaces without a
  // route return 404 and never reach daemon APIs.
  app.use(serviceProxy.middleware());

  // Host allowlist / DNS rebinding protection (vite-like semantics).
  // For non-TCP (unix sockets), skip host validation.
  if (listenTarget.type === "tcp") {
    app.use((req, res, next) => {
      const hostHeader = typeof req.headers.host === "string" ? req.headers.host : undefined;
      if (!isHostnameAllowed(hostHeader, configuredHostnames)) {
        res.status(403).json({ error: "Invalid Host header" });
        return;
      }
      next();
    });
  }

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
    if (origin && (allowedOrigins.has("*") || allowedOrigins.has(origin))) {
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

  // Local, harmless, and token-gated; deliberately skips daemon auth.
  app.post(
    "/api/terminal-activity",
    express.json(),
    createTerminalActivityRouteHandler(terminalManager),
  );

  // Serve the bundled browser web UI when enabled. Mounted after service-proxy
  // classification and host/CORS handling, but before daemon bearer auth, so
  // static app files load without the daemon password while API/WebSocket calls
  // remain protected.
  mountWebUi(app, config, logger);

  let localCredential: string | null = null;
  const daemonAuth = { ...config.auth, localCredential: () => localCredential };
  app.use(
    createRequireBearerMiddleware(daemonAuth, (context) => {
      logger.warn(context, "Rejected HTTP request with invalid daemon password");
    }),
  );

  app.use(express.json());

  // Serve static files from public directory
  app.use("/public", express.static(staticDir));

  // Health check endpoint
  app.get("/api/health", (_req, res) => {
    res.json({ status: "ok", timestamp: new Date().toISOString() });
  });

  app.get("/api/status", (_req, res) => {
    res.json({
      status: "server_info",
      serverId,
      hostname: getHostName(),
      version: daemonVersion,
      listen: formatListenTarget(boundListenTarget ?? listenTarget),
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

  // Script proxy WebSocket upgrade handler — must be registered before the
  // VoiceAssistantWebSocketServer attaches its own "upgrade" listener so that
  // script-bound upgrades are forwarded first. The handler is a no-op for
  // requests that don't match a registered script route.
  httpServer.on("upgrade", serviceProxy.upgradeHandler({ passthroughUnknown: true }));

  if (config.serviceProxy?.standaloneListen) {
    serviceProxyListenTarget = parseListenString(config.serviceProxy.standaloneListen);
  }

  const agentStorage = new AgentStorage(config.agentStoragePath, logger);
  const projectRegistry = new FileBackedProjectRegistry(
    path.join(config.paseoHome, "projects", "projects.json"),
    logger,
  );
  workspaceRegistry = new FileBackedWorkspaceRegistry(
    path.join(config.paseoHome, "projects", "workspaces.json"),
    logger,
  );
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
      forgeOverrides: {
        github,
        "bitbucket-cloud": ottoIntegrations.bitbucket,
      }, // OTTO(bitbucket): reuse private owning-host credentials; registration performs no reads or requests.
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
  workspaceRegistry.subscribeToMutations((mutation) => {
    if (mutation.kind === "archive" && mutation.workspace) {
      pluginRuntime.emit("workspace.archived", {
        workspace: describeHookWorkspace(mutation.workspace),
      });
    }
  });
  const workspaceProvisioning = createWorkspaceProvisioningService({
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
    snapshot: (id): import("./otto/history/search/service.js").SearchTimeline | null =>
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
    clients: initialAgentManagerState.clients,
    providerDefinitions: initialAgentManagerState.providerDefinitions,
    registry: agentStorage,
    ottoChatSearch, // OTTO(chat-search)
    ottoActivity, // OTTO(activity)
    readProfileCatalog: (provider, cwd) =>
      providerSnapshotManager.getProvider({ provider, cwd, wait: true }), // OTTO(agent-teams)
    profileMemory, // OTTO(profile-memory)
    readProfileRoster: () => daemonConfigStore.get(), // OTTO(agent-teams)
    appendSystemPrompt: config.appendSystemPrompt,
    ottoKnowledgePrompt: ottoKnowledge.sessionPrompt.bind(ottoKnowledge), // OTTO(knowledge): registry-bound, inert until an interactive session opens.
    onWorkspaceStateMayHaveChanged: ({ cwd }) => {
      workspaceGitService.onWorkspaceStateMayHaveChanged(cwd);
    },
    mcpAuthToken: agentMcpAuthToken,
    resolvePaseoToolPolicy: (provider) =>
      resolvePaseoToolPolicy(provider, daemonConfigStore.get().providers),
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
    agentManager,
    providerSnapshotManager,
    readDaemonConfig: () => metadataRoster(daemonConfigStore.get()),
  }); // OTTO(knowledge): wire only after both sides of the host/agent dependency exist.
  const syncPluginProviders = () => {
    agentManager.updateProviderRegistry(
      providerSnapshotManager.replacePluginProviders(pluginRuntime.getProviderRegistrations()),
    );
  };
  const unsubscribePluginProviders =
    pluginRuntime.subscribeProviderRegistrations(syncPluginProviders);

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
    scriptRuntimeStore.removeForWorkspace(workspaceId);
    releaseWorkspaceServicePortPlan(workspaceId);
  };
  const workspaceReconciliation = new WorkspaceReconciliationService({
    serverId,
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
  });
  const archiveWorkspaceRecordExternal = async (
    workspaceId: string,
    context?: WorkspaceArchiveContext,
  ) => {
    const existingWorkspace = await archivePersistedWorkspaceRecord({
      workspaceId,
      workspaceRegistry,
      context,
    });
    if (!existingWorkspace || existingWorkspace.archivedAt) return;
    teardownArchivedWorkspaceRuntime(workspaceId);
  };
  // external path→workspace adapter, not ownership: archive-by-path requests that
  // arrive with a worktree path and no workspaceId (old clients / CLI).
  const findWorkspaceIdForCwdExternal = async (cwd: string): Promise<string | null> => {
    return resolveWorkspaceIdForPath(cwd, await workspaceRegistry.list());
  };
  const ensureWorkspaceForCreateExternal = async (
    cwd: string,
    firstAgentContext?: FirstAgentContext,
    context?: { callerWorkspaceId?: string },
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
    const workspaces = await workspaceRegistry.list();
    return workspaces
      .filter((workspace) => !workspace.archivedAt)
      .map((workspace) => ({
        workspaceId: workspace.workspaceId,
        cwd: workspace.cwd,
        kind: workspace.kind,
        worktreeRoot: workspace.worktreeRoot,
        isPaseoOwnedWorktree: workspace.isPaseoOwnedWorktree,
        mainRepoRoot: workspace.mainRepoRoot,
      }));
  };
  const markWorkspaceArchivingExternal = (workspaceIds: Iterable<string>, archivingAt: string) => {
    const workspaceIdList = Array.from(workspaceIds);
    for (const session of wsServer?.listSessions() ?? []) {
      session.markWorkspaceArchivingForExternalMutation(workspaceIdList, archivingAt);
    }
  };
  const clearWorkspaceArchivingExternal = (workspaceIds: Iterable<string>) => {
    const workspaceIdList = Array.from(workspaceIds);
    for (const session of wsServer?.listSessions() ?? []) {
      session.clearWorkspaceArchivingForExternalMutation(workspaceIdList);
    }
  };
  const emitWorkspaceUpdatesExternal = async (workspaceIds: Iterable<string>) => {
    const workspaceIdList = Array.from(workspaceIds);
    await Promise.all(
      (wsServer?.listSessions() ?? []).map((session) =>
        session.emitWorkspaceUpdatesForExternalWorkspaceIds(workspaceIdList),
      ),
    );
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
    context?: { callerWorkspaceId?: string },
  ): Promise<string> => {
    const workspaceId = await ensureWorkspaceForCreateExternal(cwd, firstAgentContext, context);
    await emitWorkspaceUpdatesExternal([workspaceId]);
    return workspaceId;
  };
  const emitWorkspaceUpdateForCwdExternal = async (cwd: string) => {
    const workspaceIds = workspaceIdsOnCheckout(await workspaceRegistry.list(), cwd);
    await emitWorkspaceUpdatesExternal(workspaceIds);
  };
  const emitExternalSessionMessage = (message: SessionOutboundMessage) => {
    wsServer?.broadcast(wrapSessionMessage(message));
  };
  const workspaceAutoName = new WorkspaceAutoName({
    agentManager,
    workspaceRegistry,
    workspaceGitService,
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

  setupAutoArchiveOnMerge({
    paseoHome: config.paseoHome,
    paseoWorktreesBaseRoot: config.worktreesRoot,
    daemonConfigStore,
    workspaceGitService,
    github,
    agentManager,
    agentStorage,
    terminalManager,
    logger,
    findWorkspaceIdForCwd: findWorkspaceIdForCwdExternal,
    listActiveWorkspaces: listActiveWorkspacesExternal,
    getAutoArchivedChangeRequestUrl: async (workspaceId) =>
      (await workspaceRegistry.get(workspaceId))?.autoArchivedChangeRequestUrl ?? null,
    archiveWorkspaceRecord: archiveWorkspaceRecordExternal,
    markWorkspaceArchiving: markWorkspaceArchivingExternal,
    clearWorkspaceArchiving: clearWorkspaceArchivingExternal,
    emitWorkspaceUpdatesForWorkspaceIds: emitWorkspaceUpdatesExternal,
  });

  const createPaseoWorktreeForTools = async (
    input: Parameters<typeof createPaseoWorktreeWorkflow>[1],
    serviceOptions?: Parameters<typeof createPaseoWorktreeWorkflow>[2],
  ) => {
    return createPaseoWorktreeWorkflow(
      {
        paseoHome: config.paseoHome,
        worktreesRoot: config.worktreesRoot,
        createPaseoWorktree: async (workflowInput, workflowOptions) => {
          return createRegisteredPaseoWorktree(workflowInput, {
            github,
            ...(workflowOptions?.resolveDefaultBranch
              ? {
                  resolveDefaultBranch: workflowOptions.resolveDefaultBranch,
                }
              : {}),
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
        serviceProxy,
        scriptRuntimeStore,
        getDaemonTcpPort: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.port : null),
        getDaemonTcpHost: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.host : null),
        serviceProxyPublicBaseUrl,
        onScriptsChanged: null,
      },
      input,
      serviceOptions,
    );
  };

  const createAgentCommandDependencies: CreateAgentCommandDependencies = {
    agentManager,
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
  const archiveWorkspaceByIdExternal = (workspaceId: string, requestId: string) =>
    archiveByScope(
      {
        paseoHome: config.paseoHome,
        paseoWorktreesBaseRoot: config.worktreesRoot,
        github,
        workspaceGitService,
        agentManager,
        agentStorage,
        findWorkspaceIdForCwd: findWorkspaceIdForCwdExternal,
        listActiveWorkspaces: listActiveWorkspacesExternal,
        getWorkspace: (workspaceIdToGet) => workspaceRegistry.get(workspaceIdToGet),
        archiveWorkspaceRecord: archiveWorkspaceRecordExternal,
        emitWorkspaceUpdatesForWorkspaceIds: emitWorkspaceUpdatesExternal,
        markWorkspaceArchiving: markWorkspaceArchivingExternal,
        clearWorkspaceArchiving: clearWorkspaceArchivingExternal,
        killTerminalsForWorkspace: (workspaceIdToKill) =>
          killTerminalsForWorkspace({ terminalManager, sessionLogger: logger }, workspaceIdToKill),
        stopWorkspaceSetup: (workspaceIdToStop) => workspaceSetupRuntime.stop(workspaceIdToStop),
        assertWorkspaceAutomationAllowed: (guardedWorkspaceId) =>
          assertWorkspaceAutomationAllowedForWorkspace(workspaceRegistry, guardedWorkspaceId),
        sessionLogger: logger,
      },
      { scope: { kind: "workspace", workspaceId }, requestId },
    );
  const hubAgentLifecycle = new CreateAgentLifecycleDispatch({
    paseoHome: config.paseoHome,
    worktreesRoot: config.worktreesRoot,
    agentManager,
    agentStorage,
    github,
    workspaceGitService,
    createPaseoWorktreeWorkflow: createPaseoWorktreeForTools,
    archiveAgentForClose: (agentId) =>
      archiveAgentCommand({ agentManager, agentStorage, logger }, agentId),
    findWorkspaceIdForCwd: findWorkspaceIdForCwdExternal,
    listActiveWorkspaces: listActiveWorkspacesExternal,
    archiveWorkspaceRecord: archiveWorkspaceRecordExternal,
    emit: emitExternalSessionMessage,
    emitAgentRemove: async () => undefined,
    emitWorkspaceUpdatesForWorkspaceIds: emitWorkspaceUpdatesExternal,
    markWorkspaceArchiving: markWorkspaceArchivingExternal,
    clearWorkspaceArchiving: clearWorkspaceArchivingExternal,
    killTerminalsForWorkspace: (workspaceId) =>
      killTerminalsForWorkspace({ terminalManager, sessionLogger: logger }, workspaceId),
    logger,
  });
  const hubRelationships = new HubRelationshipController({
    paseoHome: config.paseoHome,
    hostname: getHostName(),
    serverId,
    daemonPublicKey: daemonKeyPair.publicKeyB64,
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
    await archiveByScope(
      {
        paseoHome: config.paseoHome,
        paseoWorktreesBaseRoot: config.worktreesRoot,
        github,
        workspaceGitService,
        agentManager,
        agentStorage,
        findWorkspaceIdForCwd: findWorkspaceIdForCwdExternal,
        listActiveWorkspaces: listActiveWorkspacesExternal,
        getWorkspace: (workspaceIdToGet) => workspaceRegistry.get(workspaceIdToGet),
        archiveWorkspaceRecord: archiveWorkspaceRecordExternal,
        emitWorkspaceUpdatesForWorkspaceIds: emitWorkspaceUpdatesExternal,
        markWorkspaceArchiving: markWorkspaceArchivingExternal,
        clearWorkspaceArchiving: clearWorkspaceArchivingExternal,
        killTerminalsForWorkspace: (workspaceIdToKill) =>
          killTerminalsForWorkspace(
            {
              terminalManager,
              sessionLogger: logger,
            },
            workspaceIdToKill,
          ),
        stopWorkspaceSetup: (workspaceIdToStop) => workspaceSetupRuntime.stop(workspaceIdToStop),
        assertWorkspaceAutomationAllowed: (guardedWorkspaceId) =>
          assertWorkspaceAutomationAllowedForWorkspace(workspaceRegistry, guardedWorkspaceId),
        sessionLogger: logger,
      },
      {
        scope: { kind: "workspace", workspaceId },
        requestId: "schedule-run-finish",
      },
    );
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
  await scheduleService.start();
  agentManager.setAgentArchivedCallback(async (agentId) => {
    try {
      await scheduleService.completeForAgent(agentId);
    } catch (error) {
      logger.warn({ err: error, agentId }, "Failed to complete schedules for archived agent");
    }
  });
  logger.info({ elapsed: elapsed() }, "Schedule service initialized");
  logger.info({ elapsed: elapsed() }, "Loading persisted agent registry");
  const persistedRecords = await agentStorage.list();
  logger.info(
    { elapsed: elapsed() },
    `Agent registry loaded (${persistedRecords.length} record${persistedRecords.length === 1 ? "" : "s"}); agents will initialize on demand`,
  );
  logger.info(
    "Voice mode configured for agent-scoped resume flow (no dedicated voice assistant provider)",
  );
  logger.info({ elapsed: elapsed() }, "Preparing voice and MCP runtime");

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
    agentManager,
    agentStorage,
    terminalManager,
    getDaemonTcpPort: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.port : null),
    scheduleService,
    providerSnapshotManager,
    daemonConfigStore,
    github,
    workspaceGitService,
    findWorkspaceIdForCwd: findWorkspaceIdForCwdExternal,
    listActiveWorkspaces: listActiveWorkspacesExternal,
    archiveWorkspaceRecord: archiveWorkspaceRecordExternal,
    emitWorkspaceUpdatesForWorkspaceIds: emitWorkspaceUpdatesExternal,
    workspaceRegistry,
    projectRegistry,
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
    workspaceScripts: createWorkspaceScriptsService({
      serviceProxy,
      scriptRuntimeStore,
      terminalManager,
      workspaceRegistry,
      projectRegistry,
      workspaceGitService,
      getDaemonTcpPort: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.port : null),
      getDaemonTcpHost: () => (boundListenTarget?.type === "tcp" ? boundListenTarget.host : null),
      serviceProxyPublicBaseUrl,
      resolveScriptHealth: (hostname) => scriptHealthMonitor.getHealthForHostname(hostname),
      logger,
      emit: (message) => wsServer?.broadcast(wrapSessionMessage(message)),
      publishStatusUpdate: (message) => wsServer?.publishScriptStatusUpdate(message),
      spawnWorkspaceScript,
      assertAutomationAllowed: (workspaceId) =>
        assertWorkspaceAutomationAllowedForWorkspace(workspaceRegistry, workspaceId),
      globalServicePorts: loadPersistedConfig(config.paseoHome).worktrees?.servicePorts,
    }),
    markWorkspaceArchiving: markWorkspaceArchivingExternal,
    clearWorkspaceArchiving: clearWorkspaceArchivingExternal,
    ensureWorkspaceForCreate: createAgentCommandDependencies.ensureWorkspaceForCreate,
    createPaseoWorktree: createAgentCommandDependencies.createPaseoWorktree,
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
  const setAgentProviderToolsEnabled = (enabled: boolean) => {
    agentProviderRuntime.setPaseoToolCatalog(
      enabled ? createPaseoToolCatalog(createAgentToolHostDependencies({})) : null,
    );
  };
  agentManager.setPaseoToolCatalogFactory(createAgentToolCatalog);
  agentManager.setPaseoToolsEnabled(config.mcpInjectIntoAgents !== false);
  setAgentProviderToolsEnabled(config.mcpEnabled !== false && config.mcpInjectIntoAgents !== false);

  let mcpEnabled = config.mcpEnabled ?? true;
  let agentMcpBaseUrl: string | null = null;
  {
    const agentMcpRoute = "/mcp/agents";

    const createAgentMcpSession = async (callerAgentId?: string) => {
      const agentMcpServer = await createAgentMcpServer(
        await prepareAgentToolDependencies({
          callerAgentId,
          paseoToolPolicy: callerAgentId
            ? agentManager.getPaseoToolPolicy(callerAgentId)
            : undefined,
        }),
      );

      // Stateless mode: each HTTP request builds a fresh server + transport that is
      // torn down when the response closes, so no per-session state is retained between
      // requests. The agent control plane only lists and calls tools, neither of which
      // needs cross-request state, so sessions would only pin memory for the life of the
      // daemon (agents that exit without a clean DELETE never get reaped).
      const transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: undefined,
        // NOTE: We enforce a Vite-like host allowlist at the app/websocket layer.
        // StreamableHTTPServerTransport's built-in check requires exact Host header matches.
        enableDnsRebindingProtection: false,
      });
      Object.assign(transport, {
        onerror: (err: Error) => {
          logger.error({ err }, "Agent MCP transport error");
        },
      });

      await agentMcpServer.connect(transport);
      return { server: agentMcpServer, transport };
    };

    const runAgentMcpRequest = async (
      req: express.Request,
      res: express.Response,
    ): Promise<void> => {
      if (!mcpEnabled) {
        res.status(404).json({ error: "Agent MCP endpoint disabled" });
        return;
      }
      // This route is exempt from the global daemon-password middleware, so it
      // authenticates here using the injected capability token (or a valid
      // daemon password). Without this, a password-protected daemon would be
      // wide open on its agent control plane.
      if (
        !(await isAgentMcpRequestAuthorized({
          password: config.auth?.password,
          capabilityToken: agentMcpAuthToken,
          authorizationHeader: req.header("authorization"),
        }))
      ) {
        res.status(401).json({ error: "Unauthorized" });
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
        const callerAgentIdRaw = req.query.callerAgentId;
        let callerAgentId: string | undefined;
        if (typeof callerAgentIdRaw === "string") {
          callerAgentId = callerAgentIdRaw;
        } else if (Array.isArray(callerAgentIdRaw) && typeof callerAgentIdRaw[0] === "string") {
          callerAgentId = callerAgentIdRaw[0];
        }
        const { server, transport } = await createAgentMcpSession(callerAgentId);
        res.on("close", () => {
          void transport.close();
          void server.close();
        });

        await transport.handleRequest(
          req as unknown as IncomingMessage,
          res as unknown as ServerResponse,
          req.body,
        );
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
  }

  // OTTO(speech): the wrapper composes Paseo's service, never a parallel engine.
  const speechService = new ManagedSpeechRuntime(
    { openai: config.openai, speech: config.speech },
    logger,
  );
  ottoSpeech = SpeechHost.forDaemon(config, serverId, speechService, logger);
  logger.info({ elapsed: elapsed() }, "Speech service created");

  logger.info({ elapsed: elapsed() }, "Bootstrap complete, ready to start listening");

  const start = async () => {
    let mainStarted = false;
    try {
      localCredential = await writeLocalCredential(config.paseoHome);
      if (serviceProxyListenTarget) {
        const boundServiceProxyTarget = await serviceProxy.startStandalone({
          listenTarget: serviceProxyListenTarget,
        });
        serviceProxyListenTarget = boundServiceProxyTarget;
        logger.info(
          {
            listen: formatListenTarget(serviceProxyListenTarget),
            publicBaseUrl: serviceProxyPublicBaseUrl,
            elapsed: elapsed(),
          },
          "Service proxy listening",
        );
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
            const mcpBaseUrl = createAgentMcpBaseUrl(boundListenTarget);
            agentMcpBaseUrl =
              !mcpEnabled || config.mcpInjectIntoAgents === false ? null : mcpBaseUrl;
            agentManager.setMcpBaseUrl(agentMcpBaseUrl);
            agentManager.setPaseoToolsEnabled(mcpEnabled && config.mcpInjectIntoAgents !== false);
            daemonConfigStore.onFieldChange("mcp.enabled", (value) => {
              mcpEnabled = value !== false;
              const inject = daemonConfigStore.get().mcp.injectIntoAgents !== false;
              agentManager.setMcpBaseUrl(mcpEnabled && inject ? mcpBaseUrl : null);
              agentManager.setPaseoToolsEnabled(mcpEnabled && inject);
              setAgentProviderToolsEnabled(mcpEnabled && inject);
            });
            daemonConfigStore.onFieldChange("mcp.injectIntoAgents", (value) => {
              agentManager.setMcpBaseUrl(mcpEnabled && value ? mcpBaseUrl : null);
              agentManager.setPaseoToolsEnabled(mcpEnabled && value !== false);
              setAgentProviderToolsEnabled(mcpEnabled && value !== false);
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
              },
              workspaceAutoName,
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
              serviceProxy,
              scriptRuntimeStore,
              handleBranchChange,
              () => (boundListenTarget?.type === "tcp" ? boundListenTarget.port : null),
              () => (boundListenTarget?.type === "tcp" ? boundListenTarget.host : null),
              (hostname) => scriptHealthMonitor.getHealthForHostname(hostname),
              workspaceGitService,
              github,
              config.pushNotificationSender,
              providerSnapshotManager,
              {
                listen: formatListenTarget(boundListenTarget ?? listenTarget),
                worktreesRoot: config.worktreesRoot,
                get appBaseUrl() {
                  return appBaseUrl;
                },
                desktopManaged: config.desktopManaged === true,
                getRelayConfig: () =>
                  relayRuntime?.getConfig() ?? {
                    enabled: daemonConfigStore.get().relay?.enabled ?? relayEnabled,
                    endpoint: relayEndpoint,
                    publicEndpoint: relayPublicEndpoint,
                    useTls: relayUseTls,
                    publicUseTls: relayPublicUseTls,
                  },
              },
              serviceProxyPublicBaseUrl,
              browserToolsBroker,
              hubRelationships,
              workspaceSetupRuntime,
              pluginRuntime,
              orchestrationSkills,
              workspaceLabelService,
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
            providerSnapshotManager.settlePluginProviders();
            wsServer.beginAcceptingConnections();
            relayRuntime = createRelayRuntime({
              config: {
                enabled: relayEnabled,
                endpoint: relayEndpoint,
                publicEndpoint: relayPublicEndpoint,
                useTls: relayUseTls,
                publicUseTls: relayPublicUseTls,
              },
              logger,
              attachSocket: async (ws, metadata) => {
                if (!wsServer) throw new Error("WebSocket server is not ready");
                await wsServer.attachExternalSocket(ws, metadata);
              },
              serverId,
              daemonKeyPair: daemonKeyPair.keyPair,
            });
            daemonConfigStore.onFieldChange("relay.enabled", (value) => {
              relayRuntime?.setEnabled(value === true);
            });
            await hubRelationships.start();
          };

          logAndResolve().then(resolve, reject);
        };
        httpServer.once("error", onError);
        httpServer.once("listening", onListening);

        if (listenTarget.type === "tcp") {
          httpServer.listen(listenTarget.port, listenTarget.host);
        } else {
          if (listenTarget.type === "socket" && existsSync(listenTarget.path)) {
            unlinkSync(listenTarget.path);
          }
          httpServer.listen(listenTarget.path);
        }
      });

      // Start speech service after listening so synchronous Sherpa native
      // model loading doesn't block the server from accepting connections.
      speechService.start();
      scriptHealthMonitor.start();
    } catch (error) {
      localCredential = null;
      await deleteLocalCredential(config.paseoHome);
      unsubscribePluginProviders();
      await pluginRuntime.stopAllPlugins().catch(() => undefined);
      ottoSpeech?.close(); // OTTO(speech)
      await ottoBrain.close(); // OTTO(brain-host): release waits/feed; never stop independent host jobs.
      await ottoEditor.close(); // OTTO(editor): bounded language-server teardown on startup failure.
      await ottoKnowledge?.close(); // OTTO(knowledge): awaited observer teardown.
      await ottoSchedules?.close(); // OTTO(schedules): reject pending API admissions before scheduler/target teardown.
      await scheduleService
        .stop()
        .catch((cleanupError) => logger.warn({ err: cleanupError }, "Schedule cleanup failed")); // OTTO(schedules): revoke target waits before their owning services stop.
      await ottoArtifacts?.close(); // OTTO(artifacts): revoke late generation publication.
      await ottoViews?.close(); // OTTO(architectural-views): release feeds/cache and bounded renderer children.
      await ottoWorkflows?.close(); // OTTO(workflows): settle owned sessions before provider teardown.
      await ottoKanban?.close(); // OTTO(kanban): no polling survives daemon startup failure.
      await ottoIntegrations?.close(); // OTTO(bitbucket,connectors): release polls, clients and callback listeners.
      await ottoHostBrowser
        ?.close()
        .catch((cleanupError) =>
          logger.error({ err: cleanupError }, "Host Browser cleanup failed"),
        ); // OTTO(browser-host)
      await previewManager
        ?.close()
        .catch((cleanupError) =>
          logger.error({ err: cleanupError }, "Preview process cleanup failed"),
        ); // OTTO(preview): preserve the original startup error.
      await serviceProxy.stopStandalone().catch(() => undefined);
      await agentProviderRuntime.shutdown().catch(() => undefined);
      if (mainStarted) {
        httpServer.closeAllConnections();
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
      throw error;
    }
  };

  const stop = async () => {
    localCredential = null;
    await deleteLocalCredential(config.paseoHome);
    // Stop tracking plugin provider registrations before anything tears plugins
    // down, so plugin shutdown cannot withdraw a provider from under an agent
    // that is still open. Plugins themselves are stopped once every session
    // they serve has been closed, further down.
    unsubscribePluginProviders();
    await hubRelationships.stop();
    stopProjectObservation(); // OTTO(project-recovery)
    workspaceReconciliation.dispose();
    scriptHealthMonitor.stop();
    // Freeze both ingress and registration before taking the agent closure snapshot.
    wsServer?.prepareForShutdown();
    await ottoSchedules?.close(); // OTTO(schedules): no API admission survives shutdown; owning jobs are stopped below.
    await scheduleService
      .stop()
      .catch((error) => logger.warn({ err: error }, "Schedule cleanup failed")); // OTTO(schedules): stop the clock and revoke publication before target/provider teardown.
    await ottoWorkflows?.close(); // OTTO(workflows): close only owned runs before Paseo takes its agent shutdown snapshot.
    agentManager.prepareForShutdown();
    await closeAllAgents(logger, agentManager);
    await withTimeout({
      promise: pluginRuntime.drainEvents(),
      timeoutMs: AGENT_CLOSE_TIMEOUT_MS,
      label: "drain plugin lifecycle events",
    }).catch((error) => logger.warn({ err: error }, "Plugin lifecycle events did not finish"));
    await agentManager.flushForShutdown().catch(() => undefined);
    await ottoActivity.flush().catch(
      (error: unknown) => logger.warn({ err: error }, "Failed to flush Otto activity"), // OTTO(activity)
    );
    await ottoChatSearch.close().catch((error: unknown) => {
      // OTTO(chat-search)
      logger.warn({ err: error }, "Chat search shutdown did not finish");
    });
    detachAgentStoragePersistence();
    await agentStorage.flush().catch(() => undefined);
    await agentProviderRuntime.shutdown();
    await pluginRuntime.stopAllPlugins();
    await ottoBrain.close(); // OTTO(brain-host)
    await ottoEditor.close(); // OTTO(editor): language servers and observation waits share the daemon lifetime.
    await ottoKnowledge?.close(); // OTTO(knowledge)
    await ottoArtifacts?.close(); // OTTO(artifacts)
    await ottoViews?.close(); // OTTO(architectural-views)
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
    terminalManager.killAll();
    ottoSpeech?.close(); // OTTO(speech): abort owned playback before releasing the shared engine.
    await speechService.stop();
    await relayRuntime?.stop().catch(() => undefined);
    if (wsServer) {
      await wsServer.close();
    }
    await serviceProxy.stopStandalone();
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
    // Clean up socket files
    if (listenTarget.type === "socket" && existsSync(listenTarget.path)) {
      unlinkSync(listenTarget.path);
    }
  };

  return {
    config,
    agentManager,
    agentStorage,
    terminalManager,
    serviceProxy,
    scriptRuntimeStore,
    browserToolsBroker,
    start,
    stop,
    getListenTarget: () => boundListenTarget,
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
