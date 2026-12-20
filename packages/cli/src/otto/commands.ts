// Keep Otto commands lazy so command discovery and --help do not load providers or runtimes.
export const ottoCommands = [
  {
    name: "brain",
    args: [],
    description: "Manage Brain through the selected Otto daemon (including its Remote Brain)",
    load: async () => (await import("./brain/commands.js")).createOttoBrainCommand(),
  },
  {
    name: "artifact",
    args: [],
    description: "Create and manage durable project Artifacts through their owning Otto daemon",
    load: async () => (await import("./artifacts/commands.js")).createArtifactsCommand(),
  },
  {
    name: "architectural-view",
    args: [],
    description:
      "Author, review and publish project Architectural Views through their owning Otto daemon",
    load: async () =>
      (await import("./architectural-views/commands.js")).createArchitecturalViewsCommand(),
  },
  {
    name: "workflow",
    args: [],
    description: "Durable AI/Graph Workflows over the selected Otto daemon",
    load: async () => (await import("./workflows/commands.js")).createWorkflowCommand(),
  },
] as const;
