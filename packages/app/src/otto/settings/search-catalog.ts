import type { ShortcutSection } from "@/core-actions";
import { builtinSidebarNavLabelKey, type SidebarNavItem } from "@/sidebar-nav/model";
import type { Href } from "expo-router";
import type { TFunction } from "i18next";
import { isNative } from "@/constants/platform";
import type { SettingsView } from "@/navigation/settings-navigation";
import { buildPluginSettingsRoute } from "@/plugins/settings/routes";
import type { HostFeatureName } from "@/runtime/host-features";
import {
  buildClientHostSettingsRoute,
  buildSettingsHostSectionRoute,
  buildSettingsSectionRoute,
  isSettingsSectionSlug,
  type HostSectionSlug,
  type SettingsSectionSlug,
} from "@/utils/host-routes";
import {
  hostScreen,
  registeredHostScreens,
  screenForSection,
  sectionAvailable,
} from "./host-screens";

type Section = SettingsSectionSlug | HostSectionSlug;
export const ZOOM_RECORDER_SETTING = "desktop-zoom-recorder";
export interface SearchSection {
  id: Section;
  labelKey: string;
  desktopOnly?: boolean;
}
interface Plugin {
  serverId: string;
  id: string;
  settingsScreens: readonly { id: string; title: string }[];
}
export interface SettingResult {
  id: string;
  section: Section;
  scope: "App" | "Desktop" | "Host";
  category: string;
  title: string;
  description: string;
  keywords: string;
  label?: string;
  searchKey?: string;
  reveal?: string;
  plugin?: { serverId: string; pluginId: string; screenId: string };
  unavailable?: string;
}
interface Options {
  t: TFunction;
  sections: readonly SearchSection[];
  desktop: boolean;
  serverId: string | null;
  plugins: readonly Plugin[];
  features: ReadonlySet<HostFeatureName>;
  visualizer: boolean;
  suggestions: boolean;
  vim: boolean;
  sidebar?: readonly SidebarNavItem[];
  shortcuts?: readonly ShortcutSection[];
}

// Index display metadata only. Never inspect form values, host config, credentials or
// rendered children. A category comes from the same platform-filtered menu as Settings.
export function settingsCatalog({
  t,
  sections,
  desktop,
  serverId,
  plugins,
  features,
  visualizer,
  suggestions,
  vim,
  sidebar = [],
  shortcuts = [],
}: Options) {
  const visible = registeredHostScreens(serverId, plugins, features);
  const rows: SettingResult[] = [];
  const categories = new Map<Section, SettingResult>();
  for (const { id: section, labelKey, desktopOnly } of sections) {
    if (!sectionAvailable(section, visible, features)) continue;
    const title = t(labelKey);
    let scope: SettingResult["scope"] = "Host";
    if (isSettingsSectionSlug(section)) scope = desktopOnly ? "Desktop" : "App";
    const category: SettingResult = {
      id: "section-" + section,
      section,
      scope,
      title,
      category: title,
      description: "",
      keywords: section === "teams" ? "agent teams team builder members roster" : section,
    };
    categories.set(section, category);
    rows.push(category);
  }
  function row(
    section: Section,
    id: string,
    title: string,
    description: string,
    keywords = "",
    extra: Partial<Pick<SettingResult, "scope" | "unavailable" | "reveal" | "searchKey">> = {},
  ) {
    const group = categories.get(section);
    if (group) rows.push({ ...group, id, title, label: title, description, keywords, ...extra });
  }
  row(
    "general",
    "app-general-general-language",
    t("settings.general.language.label"),
    t("settings.general.language.description"),
    "language locale translation",
  );
  row(
    "chat",
    "app-chat-agent-behavior-default-send",
    t("settings.general.defaultSend.label"),
    t("settings.general.sending"),
    "send behavior chat interrupt queue steer",
  );
  if (desktop) {
    for (const source of [
      "explorerFiles",
      "diffs",
      "chatFiles",
      "diffFiles",
      "subagents",
      "pullRequests",
      "serviceUrls",
    ]) {
      row(
        "chat",
        "open-" + source,
        t(`settings.layout.openInSidePane.sources.${source}.label`),
        t("settings.layout.openInSidePane.title"),
        "layout side pane main panel explorer " + source,
        { scope: "Desktop" },
      );
    }
  }
  row(
    "appearance",
    "app-appearance-theme-theme",
    t("settings.appearance.theme.title"),
    "Choose a built-in or installed theme.",
    "theme light dark system colors",
  );
  for (const [name, slug] of [
    ["interfaceFont", "interface-font"],
    ["interfaceSize", "interface-size"],
    ["contentSize", "content-size"],
    ["codeFont", "code-font"],
    ["codeSize", "code-size"],
  ]) {
    if (name === "interfaceFont" && isNative) continue;
    row(
      "appearance",
      "app-appearance-fonts-" + slug,
      t("settings.appearance.fonts." + name),
      t("settings.appearance.fonts." + name + "Hint"),
      "fonts " + slug.replace("-", " "),
    );
  }
  row(
    "appearance",
    "app-appearance-layout-chat-width",
    t("settings.appearance.layout.contentWidth"),
    t("settings.appearance.layout.contentWidthHint"),
    "layout chat width",
  );
  row(
    "appearance",
    "app-appearance-layout-default-tab-orientation",
    t("settings.appearance.layout.tabOrientation.label"),
    t("settings.appearance.layout.tabOrientation.hint"),
    [
      "workspace tabs tab strip rail alignment orientation layout horizontal vertical defaultTabOrientation",
      t("settings.appearance.layout.tabOrientation.horizontal"),
      t("settings.appearance.layout.tabOrientation.vertical"),
    ].join(" "),
  );
  if (!isNative) {
    row(
      "appearance",
      "app-appearance-layout-workspace-tools",
      t("settings.appearance.layout.sidebar.tools"),
      t("settings.appearance.layout.sidebar.toolsHint"),
      "toolbar scripts editor git header left sidebar workspaceToolsPlacement",
    );
  }
  if (desktop) {
    row(
      "appearance",
      "app-appearance-layout-sidebar-edge-reveal",
      t("settings.appearance.layout.sidebar.edges"),
      t("settings.appearance.layout.sidebar.edgesHint"),
      "swoop hover peek left right explorer sidebarEdgeReveal",
      { scope: "Desktop" },
    );
  }
  row(
    "appearance",
    "app-editor-syntax-highlighting-highlight-theme",
    t("settings.appearance.syntax.highlightTheme"),
    t("settings.appearance.syntax.highlightThemeHint"),
    "editor syntax highlighting",
  );
  function addChatRows() {
    row(
      "chat",
      "app-chat-presentation-always-expand-reasoning",
      t("settings.general.autoExpandReasoning.label"),
      t("settings.general.autoExpandReasoning.description"),
      "thinking reasoning",
    );
    row(
      "chat",
      "app-chat-presentation-tool-call-display",
      t("settings.general.chatDisplay.label"),
      t("settings.general.chatDisplay.description"),
      "tool call display tools detailed overview collapse turns",
    );
    row(
      "chat",
      "app-chat-presentation-group-consecutive-actions-together",
      t("otto.actionGroups.setting", { defaultValue: "Group consecutive actions" }),
      "Group completed tool calls in detailed chat.",
      "action groups",
    );
    row(
      "chat",
      "app-chat-agent-behavior-ai-prompt-suggestions",
      "AI prompt suggestions",
      "Show next-prompt predictions from supported providers.",
    );
    const needsSuggestions = suggestions
      ? undefined
      : "Enable AI prompt suggestions to edit this setting.";
    row(
      "chat",
      "app-chat-agent-behavior-follow-prompt-suggestions",
      "Follow prompt suggestions",
      "Default Autonomous mode for new chats.",
      "automatic",
      { unavailable: needsSuggestions },
    );
    row(
      "chat",
      "app-chat-agent-behavior-suggestions-in-a-row",
      "Suggestions in a row",
      "Limit automatic follow-ups in Autonomous mode.",
      "limit",
      { unavailable: needsSuggestions },
    );
    if (!isNative)
      row(
        "chat",
        "chat-outline",
        t("settings.appearance.chatOutline.title"),
        t("settings.appearance.chatOutline.description"),
      );
  }
  addChatRows();
  row(
    "terminal",
    "app-general-general-terminal-scrollback",
    t("settings.general.terminalScrollback.label"),
    t("settings.general.terminalScrollback.description"),
    "terminal buffer lines",
  );
  row(
    "editor",
    "app-editor-editing-vim-keybindings",
    t("settings.editor.vimKeybindings"),
    t("settings.editor.vimHint"),
    "vim neovim",
  );
  row(
    "editor",
    "app-editor-editing-file-editor",
    "File editor",
    "Choose how new file tabs open.",
    "external editor command vim neovim",
  );
  row(
    "editor",
    "app-editor-editing-always-use-otto-editor-for-markdown-files",
    "Always edit Markdown in Otto",
    "Keep Markdown in the built-in editor.",
  );
  row(
    "editor",
    "app-editor-reading-layout-line-length-ruler",
    "Column ruler",
    "Show a line length guide in the editor.",
    "ruler column",
  );
  row(
    "editor",
    "app-editor-vim-shortcuts-leader",
    "Default leader mappings",
    "Vim leader shortcuts.",
    "keybindings",
    {
      reveal: "Vim leader mappings",
      unavailable: vim ? undefined : "Enable Vim keybindings to edit this setting.",
    },
  );
  row(
    "editor",
    "default-diff",
    "Default diff presentation",
    "Choose the layout for reviewing changes.",
    "structural unified split",
  );
  row(
    "editor",
    "preview-diff",
    "Diff preview",
    "Choose a sample for the selected presentation.",
    "renderer example",
  );
  function addNavigationRows() {
    row(
      "sidebar",
      "sidebar-history",
      "History",
      "Show or hide History in the sidebar.",
      "navigation",
      {
        searchKey: "history",
      },
    );
    for (const item of sidebar) {
      const title =
        item.kind === "builtin" ? t(builtinSidebarNavLabelKey(item.id)) : item.group.title;
      row(
        "sidebar",
        "sidebar-" + item.key,
        title,
        "Show, hide or reorder this sidebar item.",
        "navigation",
        { searchKey: item.key },
      );
    }
    for (const group of shortcuts) {
      for (const action of group.rows) {
        row(
          "shortcuts",
          "shortcut-" + group.id + "-" + action.id,
          action.label,
          group.title,
          "keyboard " + action.label,
          { searchKey: action.id },
        );
      }
    }
    if (!desktop) return;
    row(
      "integrations",
      ZOOM_RECORDER_SETTING,
      "Record Zoom meetings",
      "Records and transcribes Zoom audio on this computer when enabled.",
      "recorder status transcription meeting notes",
    );
    row(
      "integrations",
      "desktop-cli",
      t("settings.integrations.commandLine.title"),
      t("settings.integrations.commandLine.description"),
      "cli",
    );
    row(
      "notifications",
      "notification-permission",
      t("settings.notifications.permission"),
      t("settings.notifications.title"),
      "permission",
    );
    row(
      "permissions",
      "microphone",
      t("settings.permissions.microphone"),
      t("settings.permissions.title"),
      "permission audio input",
    );
  }
  addNavigationRows();
  function addVisualizerRows() {
    row(
      "visualizer",
      "app-visualizer-availability-enable-visualizer",
      "Enable Visualizer",
      "Show the session graph on this device.",
    );
    for (const [group, labels] of [
      [
        "Rendering",
        [
          "Sharpness",
          "Node shape",
          "Context readout",
          "FPS meter",
          "Node glow",
          "Bloom",
          "Background stars",
          "Backdrop",
          "Hide graph controls",
        ],
      ],
      [
        "Panels",
        [
          "Picture-in-picture size",
          "Timeline",
          "File activity",
          "Reported cost",
          "Tool failures",
          "Node statistics",
        ],
      ],
      ["Sound", ["Mute graph effects", "Graph effects volume"]],
    ] as const) {
      for (const title of labels) {
        const id =
          "app-visualizer-" + group.toLowerCase() + "-" + title.toLowerCase().replaceAll(" ", "-");
        row("visualizer", id, title, "Session graph · " + group, "visualizer " + group, {
          unavailable: visualizer ? undefined : "Enable Visualizer to edit this setting.",
        });
      }
    }
  }
  addVisualizerRows();
  row(
    "browser",
    "browser-site-data",
    t("settings.general.browserData.siteData"),
    t("settings.general.browserData.description"),
    "clear browsing history cookies",
  );
  row(
    "notifications",
    "notification-sound",
    t("settings.notifications.playSound"),
    "Play a sound for desktop notifications.",
  );
  row(
    "notifications",
    "notification-test",
    t("settings.notifications.test"),
    "Test desktop notifications.",
  );
  row(
    "diagnostics",
    "app-diagnostics-diagnostics-app-diagnostic",
    t("settings.diagnostics.app.rowTitle"),
    t("settings.diagnostics.app.rowHint"),
  );
  row(
    "diagnostics",
    "app-diagnostics-diagnostics-test-audio",
    t("settings.diagnostics.testAudio"),
    "Check audio playback.",
  );
  row(
    "about",
    "app-about-about-app-version",
    t("settings.about.appVersion"),
    t("settings.about.thisDevice"),
  );
  row(
    "about",
    "app-about-about-what-s-new",
    t("changelog.title"),
    t("settings.about.whatsNewHint"),
    "changelog release notes",
  );
  if (desktop) {
    row(
      "about",
      "app-about-updates-release-channel",
      t("settings.about.releaseChannel.label"),
      t("settings.about.releaseChannel.description"),
      "stable beta",
      { scope: "Desktop" },
    );
    row(
      "about",
      "app-about-updates-app-updates",
      t("settings.about.updates.label"),
      "Check for desktop updates.",
      "install",
      { scope: "Desktop" },
    );
  }
  function addHostRows() {
    for (const key of ["name", "color", "badge"])
      row(
        "hosts",
        "host-" + key,
        t("settings.host.appearance." + key + ".label"),
        t("settings.host.appearance.title"),
        "host " + key,
      );
    for (const key of ["enableTools", "systemPrompt"])
      row(
        key === "systemPrompt" ? "agents" : "tools",
        "agents-" + key,
        t("settings.host.orchestration." + key + ".title"),
        t("settings.host.orchestration." + key + ".hint"),
        "agent mcp orchestration",
      );
    row(
      "workspaces",
      "archive-merged",
      "Archive merged PR workspaces",
      "Automatically archive workspaces for merged pull requests.",
    );
    row(
      "terminals",
      "terminal-hooks",
      "Enable terminal agent hooks",
      "Track agent activity in host terminals.",
    );
    row(
      "metadata",
      "metadata-selection",
      t("settings.metadataGeneration.selection"),
      t("settings.metadataGeneration.description"),
      "model provider automatic preferred",
    );
    if (features.has("ottoGitFetch")) {
      row(
        "workspaces",
        "git-fetch",
        "Automatic Git fetch",
        "Background fetch for Git repositories.",
      );
      row("workspaces", "git-interval", "Fetch interval", "How often to fetch Git updates.");
    }
    if (features.has("ottoTerminal")) {
      row(
        "terminals",
        "terminal-auto-title",
        "Automatic titles",
        "Automatically name host terminals.",
      );
      row(
        "terminals",
        "terminal-paths",
        "Include paths in titles",
        "Show paths in terminal titles.",
      );
      row("terminals", "terminal-check", "Compatibility check", "Inspect terminal compatibility.");
    }
  }
  addHostRows();
  addRegisteredScreens();
  return rows;

  function addRegisteredScreens() {
    const pluginGroup = categories.get("plugins");
    if (!serverId || !features.has("pluginSettings")) return;
    for (const installation of plugins) {
      if (installation.serverId !== serverId) continue;
      for (const screen of installation.settingsScreens) {
        const pluginId = installation.id,
          screenId = screen.id;
        const plugin = { serverId, pluginId, screenId };
        const owner = hostScreen(pluginId, screenId);
        if (owner && !visible.includes(owner)) continue;
        const group = owner ? categories.get(owner.section) : pluginGroup;
        if (!group) continue;
        addPluginSettings(rows, group, plugin, screen.title, features);
      }
    }
  }
}

function addPluginSettings(
  rows: SettingResult[],
  pluginGroup: SettingResult,
  plugin: NonNullable<SettingResult["plugin"]>,
  screenTitle: string,
  features: ReadonlySet<HostFeatureName>,
) {
  const { serverId, pluginId, screenId } = plugin;
  const owner = hostScreen(pluginId, screenId);
  const id = "plugin-settings:" + JSON.stringify([serverId, pluginId, screenId]);
  const title = owner?.title ?? screenTitle;
  const entry = {
    ...pluginGroup,
    plugin,
    id,
    title,
    description: owner?.hint ?? pluginId,
    keywords: owner ? screenTitle : pluginId + " " + screenTitle,
  };
  if (owner && Object.hasOwn(storageLabels, screenId)) {
    rows.push({ ...entry, label: storageLabels[screenId as keyof typeof storageLabels] });
  } else if (pluginId === "otto-speech" && screenId === "speech") {
    rows.push({
      ...entry,
      description: "Speech recognition, text to speech, voices and playback.",
      keywords: entry.keywords + " voice dictation",
    });
    if (features.has("speechSettings")) {
      rows.push({
        ...entry,
        id: id + ":providers",
        title: "Provider setup and local models",
        label: "Provider setup and local models",
        description: "Manage downloads and provider options for dictation, listening and speaking.",
        keywords: entry.keywords + " voice advanced",
      });
    }
    rows.push({
      ...entry,
      id: id + ":turn",
      title: "Turn detection",
      label: "Turn detection",
      description: "Detect the end of a spoken turn.",
      keywords: entry.keywords + " advanced",
      reveal: "Live voice recognition",
    });
    for (const label of [
      "Playback volume",
      "Thinking tone",
      "Spoken activity cues",
      "Mute activity cues",
      "Cue volume",
    ]) {
      const reveal = label.toLowerCase().includes("cue") ? "Agent voice cues" : undefined;
      rows.push({
        ...entry,
        id: id + ":" + label,
        label,
        title: label,
        reveal,
        scope: "App",
        description: "Device speech and playback preferences.",
      });
    }
  } else if (pluginId === "otto-brain" && screenId === "brain") {
    // The section is the Brain screen. Only index its individual controls here.
    for (const [label, reveal] of [
      ["Use HTTPS", "Advanced saved Remote Brain connection"],
      ["Remote Brain hostname", "Advanced saved Remote Brain connection"],
      ["Remote Brain port", "Advanced saved Remote Brain connection"],
      ["HTTPS", "Advanced HTTPS and certificates"],
      ["Listen port", "Advanced network access"],
    ]) {
      rows.push({
        ...entry,
        id: label === "Use HTTPS" ? "host-brain-server-use-https" : id + ":" + label,
        title: label,
        label,
        reveal,
        description: "Available on supported Brain owners.",
      });
    }
  } else if (!owner?.root) rows.push(entry);
}

const storageLabels = {
  artifacts: "New artifacts",
  workflows: "New Workflow documents",
  schedules: "Default location",
};

export function matchingSettings(rows: readonly SettingResult[], query: string) {
  const terms = Array.from(query.toLowerCase().matchAll(/"([^"]*)"|(\S+)/g), (m) =>
    (m[1] ?? m[2]).trim(),
  ).filter(Boolean);
  if (!terms.length) return [];
  return rows.filter((row) => {
    const text = [
      row.title,
      row.description,
      row.scope,
      row.category,
      row.keywords,
      row.label === row.title ? undefined : row.label,
      row.reveal,
    ]
      .join(" ")
      .toLowerCase();
    return terms.every((term) => text.includes(term));
  });
}

export function settingDestination(item: SettingResult, serverId: string | null): Href | null {
  if (item.unavailable) return null;
  if (item.plugin) {
    const { serverId: owner, pluginId, screenId } = item.plugin;
    if (owner !== serverId) return null;
    return buildPluginSettingsRoute(owner, pluginId, screenId, item.id);
  }
  if (item.section === "hosts" && item.id.startsWith("host-")) {
    if (!serverId) return null;
    return (buildClientHostSettingsRoute(serverId) +
      "?setting=" +
      encodeURIComponent(item.id)) as Href;
  }
  const path = isSettingsSectionSlug(item.section)
    ? buildSettingsSectionRoute(item.section)
    : serverId && buildSettingsHostSectionRoute(serverId, item.section);
  if (!path) return null;
  return item.label ? (`${path}?setting=${encodeURIComponent(item.id)}` as Href) : path;
}

export function settingTarget(
  rows: readonly SettingResult[],
  view: SettingsView,
  setting: unknown,
) {
  if (typeof setting !== "string") return;
  return rows.find((row) => {
    if (!row.label || row.id !== setting || row.unavailable) return false;
    if (view.kind === "clientHost") return row.section === "hosts" && row.id.startsWith("host-");
    if (row.plugin && view.kind === "host") {
      const owner = screenForSection(view.section, view.feature);
      return (
        row.plugin.serverId === view.serverId &&
        owner?.pluginId === row.plugin.pluginId &&
        owner.screenId === row.plugin.screenId
      );
    }
    if (row.plugin)
      return (
        view.kind === "plugin" &&
        row.plugin.serverId === view.serverId &&
        row.plugin.pluginId === view.pluginId &&
        row.plugin.screenId === view.screenId
      );
    return (view.kind === "section" || view.kind === "host") && view.section === row.section;
  });
}
